import fs from 'node:fs'
import path from 'node:path'
import { test as base, expect, type Page, type TestInfo } from '@playwright/test'

/**
 * 失败自动取证。
 *
 * 问题：原来只有人工在断言旁写 `await shot(...)` 的用例才有截图，
 * 一旦失败发生在 goto/等待/点击这些前置步骤，事故现场什么都没有，
 * 只能靠 trace 回放——但 trace 是二进制，评审会上没人看，报告正文也就「无附件」。
 *
 * 本模块导出 `test`，是「带失败自动取证」的 test 实例：
 *   - 失败（含超时、断言失败、已知缺陷意外通过）时自动落
 *       evidence/<caseId>/99-failure.png        整屏截图
 *       evidence/<caseId>/99-failure-body.txt   页面可见文本（比截图更适合贴缺陷单）
 *       evidence/<caseId>/99-failure.json       URL/标题/项目/状态/错误摘要
 *     并把截图与文本挂到 report 附件。
 *   - 与人工 shot() 共用同一批次目录，人工证据序号从 1 起、自动证据用 99 前缀，互不覆盖。
 *   - 取证过程整体 try/catch：取证失败绝不改变用例判定（这是取证工具，不是断言）。
 *
 * 用法：spec 把 `import { test } from '@playwright/test'` 换成
 *   `import { test, expect } from '<相对路径>/src/fixtures/evidence-auto'`
 * 语义与 @playwright/test 的 test 完全一致（同源扩展），不需要改任何用例代码。
 *
 * 注意：本文件必须在 playwright.config.ts 的 `testMatch` 之外（不在 specs/ 下），
 * 否则会被当成用例文件收集。也不要在 playwright.config.ts 里 import 本文件——
 * config 的加载上下文里扩写 base test 会污染 CLI 自身的 test 注册。
 */

const RUN_ID = process.env.PW_RUN_ID?.trim() || 'local-unattributed'
const OFFICIAL = process.env.PW_RUN_ID_OFFICIAL === '1'
const ROOT = path.resolve(
  OFFICIAL ? `reports/runs/${RUN_ID}/evidence` : `reports/local/${RUN_ID}/evidence`
)

function caseDir(caseId: string) {
  const dir = path.join(ROOT, caseId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * 从用例标题里取用例编号（框架主键：<PREFIX>-<2位>[小写后缀]），取不到就按标题哈希兜底。
 *
 * 与 scripts/lib/case-id.mjs 的 CASE_ID_AT_START 保持同一规则；这里不能用 `\b` 收尾：
 * AIA-A02 的标题是 `AIA-A02 ${code} 可查询…`，在模板字符串层面已是 `AIA-A02 <值>…`，
 * `A` 后面跟空格时 `\b` 能匹配，但源码里紧跟的是 `$`，故统一改为「后面不能再接编号字符」。
 */
export function caseIdOf(title: string): string {
  const m = String(title || '').match(/(?:^|\s)([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[A-Z]?\d{2}[a-z]?)(?![A-Za-z0-9])/)
  return m ? m[1] : `unattributed-${Buffer.from(String(title || '')).toString('hex').slice(0, 8)}`
}

/** 用例是否「失败」——含 test.fail 的已知缺陷意外通过（errors 非空但 status=passed） */
function isFailed(info: TestInfo): boolean {
  const failed = info.status === 'failed' || info.status === 'timedOut' || info.status === 'interrupted'
  const unexpectedPass = info.status === 'passed' && info.errors.length > 0
  return failed || unexpectedPass
}

/** 错误对象 → 可读摘要；只取前 6 行栈，避免把整份 trace 塞进 json */
function summarizeErrors(info: TestInfo): string {
  return info.errors
    .map((e) => `${e.message || ''}${e.stack ? `\n${e.stack.split('\n').slice(0, 6).join('\n')}` : ''}`)
    .join('\n\n---\n\n')
}

async function capture(page: Page, info: TestInfo) {
  if (!isFailed(info)) return
  if (page.isClosed()) return

  const caseId = caseIdOf(info.title)
  let dir: string
  try {
    dir = caseDir(caseId)
  } catch {
    return
  }

  try {
    await page.screenshot({
      path: path.join(dir, '99-failure.png'),
      animations: 'disabled',
      fullPage: false,
      timeout: 10_000
    })
  } catch {
    /* 页面可能已崩溃，截图失败不影响后续文本取证 */
  }

  try {
    const body = await page.locator('body').innerText({ timeout: 5_000 })
    fs.writeFileSync(path.join(dir, '99-failure-body.txt'), body, 'utf8')
  } catch {
    /* ignore */
  }

  const record = {
    caseId,
    title: info.title,
    project: info.project.name,
    status: info.status,
    expectedStatus: info.expectedStatus,
    retry: info.retry,
    durationMs: info.duration,
    url: page.url(),
    errorSummary: summarizeErrors(info).slice(0, 4_000),
    capturedAt: new Date().toISOString()
  }
  try {
    fs.writeFileSync(path.join(dir, '99-failure.json'), JSON.stringify(record, null, 2), 'utf8')
  } catch {
    /* ignore */
  }

  // 附件让 HTML 报告点得开；失败也不影响判定
  for (const [name, file, contentType] of [
    ['自动取证（失败截图）', '99-failure.png', 'image/png'],
    ['自动取证（页面文本）', '99-failure-body.txt', 'text/plain']
  ] as const) {
    const full = path.join(dir, file)
    if (!fs.existsSync(full)) continue
    try {
      await info.attach(name, { path: full, contentType })
    } catch {
      /* ignore */
    }
  }
}

/** 带失败自动取证的 test：与 @playwright/test 的 test 同源，仅多一个 auto fixture */
export const test = base.extend<{ _autoEvidence: void }>({
  _autoEvidence: [
    async ({ page }, use, info) => {
      await use()
      await capture(page, info)
    },
    { auto: true }
  ]
})

export { expect }

