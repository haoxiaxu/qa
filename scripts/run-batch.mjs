/**
 * 按批次执行并归档：每次运行一个独立 RUN_ID，结果、HTML 报告、trace/视频/截图都落在同一目录。
 *
 * 用法：
 *   node scripts/run-batch.mjs                    # 全量执行并归档
 *   node scripts/run-batch.mjs --project=smoke    # 透传 Playwright 参数
 *   node scripts/run-batch.mjs --grep @181        # 只跑 1.8.1 全集
 *   node scripts/run-batch.mjs --grep "@181 and @P0"   # 只跑 1.8.1 的 P0
 *   node scripts/run-batch.mjs --version 1.8.1 --grep @181
 *                                                 # 只把版本写进 manifest；门禁不在这里跑
 *   node scripts/run-batch.mjs --registry-sync    # 显式回填结果文件；默认不回填
 *
 * 边界：run-batch 只负责「执行 + 落产物」。门禁、审批、归档由 release-gate / qa-run 负责，
 * 避免一次跑批同时决定执行、判定和发布结论。
 *
 * 归档结构：
 *   reports/runs/<RUN_ID>/results.json
 *   reports/runs/<RUN_ID>/html/
 *   reports/runs/<RUN_ID>/manifest.json
 *   reports/runs/<RUN_ID>/cost.json     # 成本看板：条数/耗时/层级分布
 *   reports/cost-trend.csv              # 累积趋势
 *   test-results/<RUN_ID>/...
 */
import fs from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DEFAULT_VERSION } from '../config/project.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
dotenv.config({ path: path.join(ROOT, '.env') })
/**
 * 批次号可由上层编排器（qa-run）注入，保证 plan/run.json/workspace 用同一个 RUN_ID。
 * 只接受 `YYYYMMDD-HHMMSS`，既防路径穿越，也保证 release-gate 的 latestRunId 能找到该批次。
 * 未注入时保持原有行为，直接 `node scripts/run-batch.mjs` 不受影响。
 */
const INJECTED_RUN_ID = String(process.env.PW_RUN_ID || '').trim()
if (INJECTED_RUN_ID && !/^\d{8}-\d{6}$/.test(INJECTED_RUN_ID)) {
  console.error(`[batch] PW_RUN_ID 非法：${INJECTED_RUN_ID}（只接受 YYYYMMDD-HHMMSS）`)
  process.exit(2)
}
const RUN_ID =
  INJECTED_RUN_ID ||
  new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\..+/, '')
    .replace('T', '-')
const REPORT_DIR = path.join(ROOT, 'reports', 'runs', RUN_ID)
const RESULTS = path.join(REPORT_DIR, 'results.json')

function walk(suites, onResult, onSpec) {
  for (const suite of suites || []) {
    for (const spec of suite.specs || []) {
      if (onSpec) onSpec(spec)
      for (const test of spec.tests || []) {
        for (const result of test.results || []) onResult(result)
      }
    }
    walk(suite.suites, onResult, onSpec)
  }
}

function readResults(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  const attachments = []
  let discovered = 0
  walk(
    data.suites,
    (result) => {
      for (const a of result.attachments || []) if (a.path) attachments.push(a.path)
    },
    (spec) => {
      discovered += (spec.tests || []).length
    }
  )
  const missing = attachments.filter((p) => !fs.existsSync(path.isAbsolute(p) ? p : path.join(ROOT, p)))
  const stats = data.stats || {}
  const accounted =
    Number(stats.expected || 0) + Number(stats.unexpected || 0) + Number(stats.skipped || 0) + Number(stats.flaky || 0)
  return { data, attachments, missing, discovered, accounted, stats }
}

/**
 * 取当前 git commit，用于把结果钉在代码版本上。
 *
 * 原实现把 `'D:\\Git\\cmd\\git.exe'` 写死成候选路径——那是某台机器的安装位置，
 * 换设备/换系统必然失效，而且失效时是**静默返回空串**，manifest 里 gitCommit 空着
 * 也没人发现。现在只认标准位置：GIT_BIN 显式覆盖 → PATH 上的 git。
 */
function gitCommit() {
  for (const bin of [process.env.GIT_BIN, 'git'].filter(Boolean)) {
    try {
      return execFileSync(bin, ['-C', ROOT, 'rev-parse', 'HEAD'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim()
    } catch {
      /* try next */
    }
  }
  return ''
}

const startedAt = new Date().toISOString()
const rawArgs = process.argv.slice(2)

/** --version / --allow-blocking / --gate / --registry-sync 是批处理自己的参数，不传给 Playwright */
function takeVersion(argv) {
  const out = []
  let version = ''
  let allowBlocking = ''
  let gateRequested = false
  let registrySync = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--version') {
      version = String(argv[++i] || '')
    } else if (a.startsWith('--version=')) {
      version = a.slice('--version='.length)
    } else if (a === '--allow-blocking') {
      allowBlocking = String(argv[++i] || '')
    } else if (a.startsWith('--allow-blocking=')) {
      allowBlocking = a.slice('--allow-blocking='.length)
    } else if (a === '--gate') {
      gateRequested = true
    } else if (a === '--registry-sync') {
      registrySync = true
    } else if (a === '--no-registry-sync') {
      registrySync = false
    } else {
      out.push(a)
    }
  }
  return { version, allowBlocking, gateRequested, registrySync, args: out }
}

const { version, allowBlocking, gateRequested, registrySync, args: playwrightArgs } = takeVersion(rawArgs)

if (gateRequested) {
  console.warn(
    '[batch] --gate 已废弃：run-batch 只负责执行和落产物，不再在这里做门禁。\n' +
      '        发布裁决请用：node scripts/release-gate.mjs --run <RUN_ID> --version <版本>\n' +
      '        端到端链路请用：npm run qa:run -- start --text "..."'
  )
}
if (allowBlocking) {
  console.warn('[batch] --allow-blocking 已废弃：豁免属于门禁参数，请传给 release-gate.mjs。')
}

const args = ['playwright', 'test', ...playwrightArgs]

/**
 * 过程可见性：默认叠加「边走边打」的进度报告器。
 *
 * 默认的 `list` reporter 是**批量**输出，要等一批跑完才一起打印，中途终端完全不动，
 * 看不出是在跑、还是卡住了、还是环境挂了。这里用 `--add-reporter`（叠加而非替换）
 * 挂上 scripts/lib/reporter-progress.mjs，配置里的 list/html/json 三个 reporter 全都保留。
 *
 *   PW_QUIET=1        关掉过程输出，只留原始 reporter
 *   --reporter=xxx    用户显式指定 reporter 时不叠加，尊重用户的显式选择
 *
 * --list / --collect-only 这类只列表模式也不叠加：它们不执行用例，没有过程可看。
 */
const LIST_ONLY = playwrightArgs.some((a) => a === '--list' || a === '--collect-only')
const userPickedReporter = playwrightArgs.some((a) => a === '--reporter' || a.startsWith('--reporter='))
if (!LIST_ONLY && !userPickedReporter && !process.env.PW_QUIET) {
  args.push('--add-reporter', path.join(ROOT, 'scripts', 'lib', 'reporter-progress.mjs'))
}

/**
 * 跨平台启动 Playwright：**不走 shell**。
 *
 * 原实现是 `spawnSync(npx + 参数拼串, { shell: true })`，有两个后果：
 *   1) Windows 上能跑，但 Linux/macOS 下 `npx.cmd` 不存在、参数拼串的引号规则也不同，
 *      换系统即失效；`--grep` 里的正则还会经过一层 shell 解析。
 *   2) 参数合法性与 shell 注入面绑在一起，只能靠 JSON.stringify 逐个加引号（脆）。
 *
 * 现在改为直接执行 `@playwright/test` 的 CLI 入口 JS（与 qa-check.mjs 启动 tsc 同一思路）：
 * process.execPath + 真实脚本路径，参数以数组传递，不经过任何 shell，两端行为一致。
 * 找不到时回退到 npx（仍走 shell）并给出告警，保证既有环境不受影响。
 */
function resolvePlaywrightCli() {
  const candidates = [
    'node_modules/@playwright/test/cli.js',
    'node_modules/@playwright/test/cli.mjs'
  ]
  return candidates.map((p) => path.join(ROOT, p)).find((p) => fs.existsSync(p)) || ''
}

const playwrightCli = resolvePlaywrightCli()
let child
if (playwrightCli) {
  child = spawnSync(process.execPath, [playwrightCli, ...args.slice(1)], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, PW_RUN_ID: RUN_ID }
  })
} else {
  console.warn('[batch] ! 未找到 node_modules/@playwright/test/cli.js，回退到 npx（该路径依赖 shell，非 Windows 可能失败）')
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
  child = spawnSync([npx, ...args.map((a) => JSON.stringify(a))].join(' '), {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, PW_RUN_ID: RUN_ID },
    shell: true
  })
}
const finishedAt = new Date().toISOString()

/**
 * 发现 0 条执行结果 = 没跑用例，必须判失败。
 *
 * 反例（20261201-064414）：`run-batch.mjs --list` 是 Playwright 的「只列出用例」模式，
 * 它把 169 条全部记为 skipped、stats.duration≈0，却以 exit 0 结束。归档层照单全收，
 * 写出一个 skippedRatio=100% / exitCode=0 的批次，cost-trend.csv 也跟着记一行。
 * 一个「什么都没跑」的批次在归档层看起来完全正常，这比直接报错危险得多。
 */
function assertRanTests(evidence) {
  // 只列表模式本来就一条都不会跑：它自己已经在 stderr 提示过「不应归档」，
  // 不该再因为「跑出 0 条」判定失败——那会把一次成功的 --list 变成红色退出码。
  if (LIST_ONLY) return null
  const executed = Number(evidence.stats.expected || 0) + Number(evidence.stats.unexpected || 0)
  if (executed > 0) return null
  const allSkipped = Number(evidence.stats.skipped || 0) > 0
  return allSkipped
    ? '本批次没有任何用例实际执行（全部为 skipped）。若是 --list/--dry-run 等只列表模式，本不应归档为批次。'
    : '本批次没有产生任何用例结果，无法作为发布依据。'
}

/**
 * 只列表模式（--list / --collect-only）：Playwright 不产出 results.json，
 * 因此整段归档逻辑都要跳过，只把 Playwright 自己的退出码透传出去。
 */
if (LIST_ONLY) process.exit(child.status === null ? 1 : child.status)

let evidence = null
if (fs.existsSync(RESULTS)) {
  evidence = readResults(RESULTS)
  const notRan = assertRanTests(evidence)
  if (notRan) {
    console.error(`[archive] ${notRan}`)
    fs.mkdirSync(REPORT_DIR, { recursive: true })
    fs.writeFileSync(
      path.join(REPORT_DIR, 'manifest.json'),
      JSON.stringify(
        {
          runId: RUN_ID,
          startedAt,
          finishedAt,
          command: `npx ${args.join(' ')}`,
          stats: evidence.stats,
          discovered: evidence.discovered,
          exitCode: child.status,
          invalid: true,
          invalidReason: notRan
        },
        null,
        2
      ),
      'utf8'
    )
    // 不写 cost-trend：无效批次进入趋势会把「跳过率/耗时」均值算歪
    process.exit(child.status || 1)
  }
  const manifest = {
    runId: RUN_ID,
    startedAt,
    finishedAt,
    command: `npx ${args.join(' ')}`,
    baseUrl: process.env.BASE_URL || '',
    gitCommit: gitCommit(),
    stats: evidence.stats,
    discovered: evidence.discovered,
    accounted: evidence.accounted,
    attachments: {
      total: evidence.attachments.length,
      missing: evidence.missing.length,
      // 记录每个附件的仓库相对路径，门禁据此逐条实检；只记数量的话，
      // 目录被清理后 manifest 仍写着「缺失 0」，证据早就没了却照样放行。
      paths: evidence.attachments
        .map((p) => path.relative(ROOT, path.isAbsolute(p) ? p : path.join(ROOT, p)))
        .map((p) => p.split(path.sep).join('/'))
    },
    missingAttachments: evidence.missing,
    exitCode: child.status,
    gateRequested,
    version: version || DEFAULT_VERSION
  }
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(path.join(REPORT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  writeCost(evidence, manifest)
  console.log(`\n[archive] ${path.relative(ROOT, REPORT_DIR)}`)
  console.log(
    `[archive] discovered=${evidence.discovered} expected=${evidence.stats.expected || 0} ` +
      `unexpected=${evidence.stats.unexpected || 0} skipped=${evidence.stats.skipped || 0} ` +
      `flaky=${evidence.stats.flaky || 0}`
  )
  if (evidence.missing.length) {
    console.error(`[archive] ${evidence.missing.length}/${evidence.attachments.length} 个附件不存在：`)
    for (const p of evidence.missing.slice(0, 10)) console.error(`  - ${p}`)
    process.exit(1)
  }
  if (evidence.accounted !== evidence.discovered) {
    console.error(`[archive] 统计口径不一致：discovered=${evidence.discovered} accounted=${evidence.accounted}`)
    process.exit(1)
  }
} else {
  console.error(`[archive] 未找到结果文件：${RESULTS}`)
  process.exit(child.status || 1)
}

/**
 * 成本看板：每次 run 落一份 cost.json，并追加到 reports/cost-trend.csv。
 * 评估方案 §4.4 要求「没有趋势线的成本数字都是拍脑袋」，这里把单次与趋势都固化下来。
 */
function writeCost(evidence, manifest) {
  const specs = []
  walk(
    evidence.data.suites,
    () => {},
    (spec) => specs.push(spec)
  )

  const caseCount = specs.length
  const machineSeconds = Number((Number(evidence.stats.duration || 0) / 1000).toFixed(1))
  const skippedRatio = caseCount ? Number((Number(evidence.stats.skipped || 0) / caseCount).toFixed(3)) : 0
  const redRatio = caseCount ? Number((Number(evidence.stats.unexpected || 0) / caseCount).toFixed(3)) : 0

  let totalMs = 0
  let counted = 0
  walk(
    evidence.data.suites,
    (result) => {
      if (result.status && result.status !== 'skipped') {
        totalMs += Number(result.duration || 0)
        counted++
      }
    }
  )

  const cost = {
    runId: manifest.runId,
    version: version || DEFAULT_VERSION,
    caseCount,
    machineSeconds,
    machineMinutes: Number((machineSeconds / 60).toFixed(2)),
    perCaseSeconds: counted ? Number((totalMs / counted / 1000).toFixed(2)) : 0,
    executedCount: counted,
    skippedRatio,
    redRatio,
    tagMix: {
      p0: specs.filter((s) => (s.tags || []).includes('P0')).length,
      p1: specs.filter((s) => (s.tags || []).includes('P1')).length,
      p2: specs.filter((s) => (s.tags || []).includes('P2')).length,
      tier: specs.filter((s) => (s.tags || []).some((t) => t.startsWith('tier'))).length,
      v180: specs.filter((s) => (s.tags || []).includes('180')).length
    },
    producedAt: new Date().toISOString()
  }

  fs.writeFileSync(path.join(REPORT_DIR, 'cost.json'), JSON.stringify(cost, null, 2), 'utf8')

  const trend = path.join(ROOT, 'reports', 'cost-trend.csv')
  const header = 'runId,version,caseCount,machineSeconds,machineMinutes,perCaseSeconds,executedCount,skippedRatio,redRatio,p0,p1,tier,v180\n'
  const row = [
    cost.runId, cost.version, cost.caseCount, cost.machineSeconds, cost.machineMinutes,
    cost.perCaseSeconds, cost.executedCount, cost.skippedRatio, cost.redRatio,
    cost.tagMix.p0, cost.tagMix.p1, cost.tagMix.tier, cost.tagMix.v180
  ].join(',')
  if (!fs.existsSync(trend)) fs.writeFileSync(trend, header, 'utf8')
  fs.appendFileSync(trend, row + '\n', 'utf8')

  console.log(
    `[cost] ${cost.caseCount} 条 / ${cost.machineSeconds}s / 单条均 ${cost.perCaseSeconds}s / ` +
      `跳过率 ${(skippedRatio * 100).toFixed(1)}% / 红率 ${(redRatio * 100).toFixed(1)}%`
  )
}

// 登记表回填（M-02）：只有显式 --registry-sync 才执行。
// 默认不回填，原因不是「登记表不重要」，而是批处理只负责执行；
// 需要回填时应由 qa-run 的 ARCHIVED 阶段或人工显式触发，避免每次摸底都改文档。
if (registrySync && fs.existsSync(RESULTS)) {
  console.log('\n[registry] 回填登记表...')
  const sync = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'sync-registry.mjs'), '--run', RUN_ID], {
    cwd: ROOT,
    stdio: 'inherit'
  })
  if (sync.status !== 0) console.warn('[registry] 回填失败，登记表保持原状（不影响本次判定）')
}

// 批次退出码只反映「测试本身」；发布结论由 release-gate / qa-run 另行给出。
process.exit(child.status || 0)
