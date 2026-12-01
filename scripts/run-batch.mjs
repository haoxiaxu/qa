/**
 * 按批次执行并归档：每次运行一个独立 RUN_ID，结果、HTML 报告、trace/视频/截图都落在同一目录。
 *
 * 用法：
 *   node scripts/run-batch.mjs                    # 全量
 *   node scripts/run-batch.mjs --project=smoke    # 透传 Playwright 参数
 *   node scripts/run-batch.mjs --grep @180        # 只跑 1.8.0 回归集（标签已可用）
 *   node scripts/run-batch.mjs --version 1.8.0 --grep @180 --gate
 *                                                 # 按版本选门禁清单：docs/known-{failures,skips}-1.8.0.json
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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
dotenv.config({ path: path.join(ROOT, '.env') })
const RUN_ID = new Date()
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

function gitCommit() {
  const candidates = [process.env.GIT_BIN, 'D:\\Git\\cmd\\git.exe', 'git'].filter(Boolean)
  for (const bin of candidates) {
    try {
      return execFileSync(bin, ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    } catch {
      /* try next */
    }
  }
  return ''
}

const startedAt = new Date().toISOString()
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const rawArgs = process.argv.slice(2)

/** --version / --allow-blocking 是 run-batch 自己的参数（用于选门禁清单和豁免阻断项），不传给 Playwright */
function takeVersion(argv) {
  const out = []
  let version = ''
  let allowBlocking = ''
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
    } else {
      out.push(a)
    }
  }
  return { version, allowBlocking, args: out }
}

const { version, allowBlocking, args: afterVersion } = takeVersion(rawArgs)
const gateEnabled = afterVersion.includes('--gate')

/**
 * --gate 必须显式给 --version。
 *
 * 门禁用「版本」同时定位两样东西：读哪份台账（known-failures-<v>.json）、
 * 核哪组必测集合（@<v 末三位> 标签）。缺了版本，release-gate 会退回无后缀的
 * 1.8.0 遗留台账、并算出一个空的必测集合，于是必然产出
 * 「必测集合 0 条 / 未登记版本」「指纹未登记」「新增失败 N 条」这类假阻断。
 *
 * 20261201-054514 批次就是这样白跑了 39.7 分钟：132 条通过、产品侧无回归，
 * 裁决却因口径错位判 BLOCK。宁可开跑前 1 秒退出，也不要把错误口径的结论
 * 当成发布结论。
 */
if (gateEnabled && !version) {
  console.error(
    '[gate] 缺少 --version：门禁要版本号才能同时决定「读哪份台账」和「核哪组必测集合」。\n' +
      '       发版裁决：node scripts/run-batch.mjs --version 1.8.1 --grep "@181" --gate --workers=1\n' +
      '       回归摸底：node scripts/run-batch.mjs --workers=1                （全量，不带 --gate）'
  )
  process.exit(2)
}

const playwrightArgs = afterVersion.filter((a) => a !== '--gate')
const args = ['playwright', 'test', ...playwrightArgs]
// Windows 下必须走 shell 才能找到 npx.cmd；参数逐个加引号，避免 --grep 里的 | 被当成管道。
const command = [npx, ...args.map((a) => JSON.stringify(a))].join(' ')
const child = spawnSync(command, {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, PW_RUN_ID: RUN_ID },
  shell: true
})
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
  const executed = Number(evidence.stats.expected || 0) + Number(evidence.stats.unexpected || 0)
  if (executed > 0) return null
  const allSkipped = Number(evidence.stats.skipped || 0) > 0
  return allSkipped
    ? '本批次没有任何用例实际执行（全部为 skipped）。若是 --list/--dry-run 等只列表模式，本不应归档为批次。'
    : '本批次没有产生任何用例结果，无法作为发布依据。'
}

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
    gateEnabled,
    version: version || '1.8.1'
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
    version: version || '1.8.1',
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

// 登记表回填（M-02）：跑完立即把**本批次真实结果**写回 docs/case-registry.json。
// 这是 result / actual / execution 三个字段的唯一写入路径——只要有人手工编辑，
// 登记表与批次结果就会立刻漂移（上一轮 74 PASS vs 实际 96 PASS 就是这么来的）。
// 回填失败不改变本次判定：登记表是文档，不是门禁的输入。
if (!rawArgs.includes('--no-registry-sync') && fs.existsSync(RESULTS)) {
  console.log('\n[registry] 回填登记表...')
  const sync = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'sync-registry.mjs'), '--run', RUN_ID], {
    cwd: ROOT,
    stdio: 'inherit'
  })
  if (sync.status !== 0) console.warn('[registry] 回填失败，登记表保持原状（不影响本次判定）')
}

let gateStatus = 0
if (gateEnabled) {
  console.log('\n[gate] 执行发布门禁...')
  const gateArgs = [path.join(ROOT, 'scripts', 'release-gate.mjs'), '--run', RUN_ID]
  if (version) {
    gateArgs.push('--version', version)
  }
  if (allowBlocking) {
    gateArgs.push('--allow-blocking', allowBlocking)
  }
  const gate = spawnSync(process.execPath, gateArgs, {
    cwd: ROOT,
    stdio: 'inherit'
  })
  gateStatus = gate.status ?? 1
}

// 开闸时以门禁结论为准：允许清单内的已知失败，但不能放过新增红。
process.exit(gateEnabled ? gateStatus : (child.status || 0))
