/**
 * 按批次执行并归档：每次运行一个独立 RUN_ID，结果、HTML 报告、trace/视频/截图都落在同一目录。
 *
 * 用法：
 *   node scripts/run-batch.mjs                 # 全量
 *   node scripts/run-batch.mjs --project=smoke # 透传 Playwright 参数
 *
 * 归档结构：
 *   reports/runs/<RUN_ID>/results.json
 *   reports/runs/<RUN_ID>/html/
 *   reports/runs/<RUN_ID>/manifest.json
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
const gateEnabled = rawArgs.includes('--gate')
const playwrightArgs = rawArgs.filter((a) => a !== '--gate')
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

let evidence = null
if (fs.existsSync(RESULTS)) {
  evidence = readResults(RESULTS)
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
    attachments: { total: evidence.attachments.length, missing: evidence.missing.length },
    missingAttachments: evidence.missing,
    exitCode: child.status,
    gateEnabled
  }
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(path.join(REPORT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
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

let gateStatus = 0
if (gateEnabled) {
  console.log('\n[gate] 执行发布门禁...')
  const gate = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-gate.mjs'), '--run', RUN_ID], {
    cwd: ROOT,
    stdio: 'inherit'
  })
  gateStatus = gate.status ?? 1
}

// 开闸时以门禁结论为准：允许清单内的已知失败，但不能放过新增红。
process.exit(gateEnabled ? gateStatus : (child.status || 0))
