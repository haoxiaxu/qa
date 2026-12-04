/**
 * 过程可见报告器（run reporter）：把 Playwright 的执行过程**边走边打**到终端。
 *
 * ══ 为什么要单独写一个 ══
 *
 * 默认的 `list` reporter 是**批量输出**：它要等一批用例跑完才一起打印，
 * 而且不显示正在跑哪一条。结果就是「按回车之后终端不动几十秒」——
 * 既看不出进程是不是卡住了，也不知道现在跑到哪，更没法中途判断
 * 「这个环境的登录又挂了」。加了 `html`/`json` 之后这个问题更明显。
 *
 * ══ 打印什么 ══
 *
 *   ✔ AI-001 推荐型提问返回成果卡片流  (1.2s)
 *   ✘ AI-004 检索支持五个字段  (8.4s)
 *       Error: expect(received).toStrictEqual()
 *       at specs/ai/3.1.1-智能数据分析.spec.ts:28:5
 *   ○ TRACK-007 埋点上报  (skipped)
 *   ↻ OUTCOME-011 首次失败，重试中 (1/1)
 *
 * 只打**摘要行 + 失败首行 + 定位**，不打完整堆栈：完整内容在 HTML 报告与
 * results.json 里，终端里刷全部堆栈会把「跑到哪了」这个信息淹掉。
 *
 * ══ 为什么用 onTestEnd 而不是 onStepBegin ══
 * 逐步（onStepBegin/onStepEnd）会产生「每点一个元素打一行」的噪声，
 * 一次全量 168 条会打出上万行，终端反而不可读。用例级的即时输出已经能回答
 * 「现在跑到哪、有没有卡住、哪条红了」，这是实际需要的粒度。
 * 需要更细的过程时用 `PW_TRACE_VIEW=1`（见 playwright.config.ts 的 trace 设置）。
 *
 * 用法（自动生效，无需手动指定）：
 *   scripts/run-batch.mjs / qa-run.mjs 会追加 `--add-reporter=<本文件>`
 * 手动：
 *   npx playwright test --add-reporter=./scripts/lib/reporter-progress.mjs
 *
 * 无第三方依赖；`PW_QUIET=1` 可关闭（CI 里想要纯日志时用）。
 */

const GREEN = '\u001b[32m'
const RED = '\u001b[31m'
const YELLOW = '\u001b[33m'
const DIM = '\u001b[2m'
const RESET = '\u001b[0m'

/** Windows 某些终端不支持 ANSI，用环境变量兜一层；非 TTY 时也不上色 */
const useColor = () => process.stdout.isTTY !== false && !process.env.NO_COLOR
const paint = (color, text) => (useColor() ? `${color}${text}${RESET}` : String(text))

/** 秒数：始终保留 1 位，避免全是 0.0s / 1s 混排 */
const secs = (ms) => `${(Number(ms || 0) / 1000).toFixed(1)}s`

/**
 * 从标题里取出用例编号，对齐打印时的列。
 * 编号规则与 scripts/lib/case-id.mjs 一致：`<大写前缀>-<三位序号>`。
 */
function splitTitle(title) {
  const m = /^([A-Z]{2,10}-\d{3})\s+([\s\S]*)$/.exec(String(title || ''))
  return m ? { id: m[1], rest: m[2] } : { id: '', rest: String(title || '') }
}

/**
 * 失败摘要：只取第一行错误 + 第一个调用栈位置。
 * Playwright 的 error.message 往往有 20+ 行，终端里只需要「哪句断言、哪一行」。
 */
function failureSummary(error) {
  if (!error) return []
  const lines = []
  const message = String(error.message || '')
    .replace(/\u001b\[[0-9;]*m/g, '') // 去掉 Playwright 自带的颜色码，避免嵌套
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (message.length) lines.push(message[0].slice(0, 200))

  // error.stack 的第一条 `at ... (file:line:col)` 就是真实断点位置
  const stack = String(error.stack || '')
  const at = /\(?((?:[A-Za-z]:)?[^()\s]*?spec\.ts:\d+:\d+)\)?/.exec(stack)
  if (at) lines.push(`${DIM}at ${at[1]}${RESET}`)
  return lines
}

/** @type {import('@playwright/test/reporter').Reporter} */
export default class ProgressReporter {
  constructor() {
    this.quiet = Boolean(process.env.PW_QUIET)
    this.startedAt = 0
    this.total = 0
    this.passed = 0
    this.failed = 0
    this.skipped = 0
    this.flaky = 0
    /** 用例开始时间，用于算单条耗时（onTestBegin -> onTestEnd） */
    this.begun = new Map()
  }

  onBegin(_config, suite) {
    this.startedAt = Date.now()
    // allTests() 包含全部用例（含被 grep 掉的？不含——它反映本次实际选中的集合）
    this.total = suite.allTests().length
    if (this.quiet) return
    const width = process.stdout.columns || 100
    process.stdout.write(
      `\n${paint(DIM, '─'.repeat(Math.min(width, 100)))}\n` +
        `${paint(DIM, `▶ 开始执行：共 ${this.total} 条用例`)}\n`
    )
  }

  onTestBegin(test) {
    this.begun.set(test.id, Date.now())
  }

  onTestEnd(test, result) {
    const elapsed = Date.now() - (this.begun.get(test.id) || Date.now())
    const { id, rest } = splitTitle(test.title)
    const prefix = id ? paint(DIM, id.padEnd(14)) : ''.padEnd(14)

    // Playwright 的 status：passed / failed / timedOut / skipped / interrupted
    const status = result.status
    const retry = result.retry > 0 ? paint(YELLOW, ` ↻ 重试 ${result.retry}`) : ''
    const title = rest.length > 64 ? `${rest.slice(0, 63)}…` : rest

    if (status === 'skipped') {
      this.skipped += 1
      if (!this.quiet) process.stdout.write(`${paint(YELLOW, '○')} ${prefix}${title} ${paint(DIM, '(skipped)')}\n`)
      return
    }

    if (status === 'passed') {
      this.passed += 1
      // 重试后通过 = flaky，必须显式标出来，否则「重试掩盖了不稳定」
      const flaky = result.retry > 0
      if (flaky) this.flaky += 1
      if (this.quiet) return
      const mark = flaky ? paint(YELLOW, '↻') : paint(GREEN, '✔')
      process.stdout.write(`${mark} ${prefix}${title} ${paint(DIM, `(${secs(elapsed)})`)}${retry}\n`)
      return
    }

    // failed / timedOut / interrupted
    this.failed += 1
    if (this.quiet) return
    process.stdout.write(`${paint(RED, '✘')} ${prefix}${title} ${paint(DIM, `(${secs(elapsed)})`)}${retry}\n`)
    // 取最后一次 attempt 的 error（重试时前面几次不算最终结论）
    for (const line of failureSummary(result.error)) {
      process.stdout.write(`    ${paint(RED, line)}\n`)
    }
  }

  onStepBegin() {
    /* 故意留空：逐步输出会产生上万行噪声，见文件头说明 */
  }

  onEnd(result) {
    if (this.quiet) return
    const elapsed = secs(Date.now() - this.startedAt)
    const parts = [
      paint(GREEN, `通过 ${this.passed}`),
      this.failed ? paint(RED, `失败 ${this.failed}`) : `失败 0`,
      this.skipped ? paint(YELLOW, `跳过 ${this.skipped}`) : `跳过 0`,
      this.flaky ? paint(YELLOW, `不稳定 ${this.flaky}`) : `不稳定 0`
    ]
    process.stdout.write(
      `${paint(DIM, '─'.repeat(Math.min(process.stdout.columns || 100, 100)))}\n` +
        `■ 执行结束（${result.status}）：${parts.join(' ／ ')}，总耗时 ${elapsed}\n` +
        `${paint(DIM, '  完整报告：npm run report（HTML）；逐条明细：results.json')}\n\n`
    )
  }

  onError(error) {
    process.stdout.write(`${paint(RED, `!! 运行器错误：${error?.message || error}`)}\n`)
  }
}
