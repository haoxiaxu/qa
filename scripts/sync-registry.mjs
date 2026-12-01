/**
 * 登记表回填：把一次批次的真实结果写进 docs/case-registry.json。
 *
 * 为什么需要它（M-02）：
 *   `case-registry.json` 原先每条用例都带 `actual` / `result` / `execution` 三个字段，
 *   由人手工填写。实测登记表记 74 PASS，而批次实际已通过 96 条，另有 51 条仍标
 *   「已实现待执行」——手工快照与批次结果必然漂移，且漂移方向无人知道。
 *   现在这三个字段的唯一写入者是本脚本，`result` 只允许四个值：
 *     PASS / FAIL / SKIP / NOT_RUN
 *   人改 spec、跑批次、脚本回填，形成单向链路。
 *
 * 用法：
 *   node scripts/sync-registry.mjs                    # 取 reports/runs 下最新批次，回填
 *   node scripts/sync-registry.mjs --run 20261201-101500
 *   node scripts/sync-registry.mjs --file reports/local/x/results.json
 *   node scripts/sync-registry.mjs --dry-run           # 只打印将发生的变更，不写文件
 *   node scripts/sync-registry.mjs --check             # 只校验 result 取值是否合法（给 qa:check 用）
 *
 * 回填范围：
 *   只更新**本次批次里出现过的编号**。没跑的用例保持原值——一个只跑了 @P1 的批次
 *   不应该把 @P0 的结果改成 NOT_RUN，那等于用不完整的批次抹掉已有结论。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { caseIdOfTitle } from './lib/case-id.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REGISTRY_PATH = path.join(ROOT, 'docs', 'case-registry.json')
const RUNS_DIR = path.join(ROOT, 'reports', 'runs')

/** 登记表 result 字段的唯一取值域 */
const RESULT_DOMAIN = new Set(['PASS', 'FAIL', 'SKIP', 'NOT_RUN', 'N/A'])

function parseArgs(argv) {
  const out = { dryRun: false, check: false, run: '', file: '' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') out.dryRun = true
    else if (a === '--check') out.check = true
    else if (a === '--run') out.run = argv[++i]
    else if (a.startsWith('--run=')) out.run = a.slice(6)
    else if (a === '--file') out.file = argv[++i]
    else if (a.startsWith('--file=')) out.file = a.slice(7)
  }
  return out
}

/** 最新一次正式批次（批次号形如 20261201-101500 为 run-batch 产出） */
function latestRun() {
  if (!fs.existsSync(RUNS_DIR)) return ''
  const ids = fs
    .readdirSync(RUNS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{8}-\d{6}$/.test(d.name))
    .map((d) => d.name)
    .sort()
    .reverse()
  return ids[0] || ''
}

function resolveResultsPath(args) {
  if (args.file) return path.resolve(ROOT, args.file)
  const runId = args.run || latestRun()
  if (!runId) return ''
  return path.join(RUNS_DIR, runId, 'results.json')
}

/**
 * 遍历 Playwright JSON 报告，把每个 spec 归到「用例编号 → 结果」。
 *
 * 用 spec.ok 而不是逐 test 的 status：参数化用例（同一编号 ×N 个实例）在报告里是
 * 一个 spec + 多个 tests，spec.ok 已经代表「所有实例是否符合预期」；若自己逐条累加，
 * 还要再处理 test.fail（期望失败）的语义，等于把 Playwright 的判定再实现一遍。
 */
function collectResults(report) {
  const byId = new Map()

  const visit = (suite) => {
    for (const spec of suite.specs || []) {
      const id = caseIdOfTitle(spec.title)
      if (!id) continue
      const tests = spec.tests || []
      const allSkipped = tests.length > 0 && tests.every((t) => t.status === 'skipped')
      const status = !spec.ok ? 'FAIL' : allSkipped ? 'SKIP' : 'PASS'
      const prev = byId.get(id)
      // 同一编号多个 spec：任一 FAIL 即 FAIL，避免「后一次覆盖前一次」把红抹成绿
      if (prev) {
        prev.status = prev.status === 'FAIL' || status === 'FAIL' ? 'FAIL' : prev.status === 'SKIP' ? status : prev.status
        prev.specs.push(spec.title)
      } else {
        byId.set(id, { status, specs: [spec.title], instances: tests.length })
      }
    }
    for (const child of suite.suites || []) visit(child)
  }

  for (const suite of report.suites || []) visit(suite)
  return byId
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'))
  const cases = registry.cases || []

  if (args.check) {
    const bad = cases.filter((c) => !RESULT_DOMAIN.has(String(c.result || '').trim()))
    if (bad.length) {
      console.error(
        `✗ 登记表 result 存在非法取值（只允许 ${[...RESULT_DOMAIN].join(' / ')}），` +
          `这些条目需由 npm run registry:sync 回填：\n  ${bad
            .slice(0, 10)
            .map((c) => `${c.id}=${c.result}`)
            .join('\n  ')}` +
          (bad.length > 10 ? `\n  …共 ${bad.length} 条` : '')
      )
      return 1
    }
    console.log(`✓ 登记表 result 取值全部合法（${cases.length} 条）`)
    return 0
  }

  const resultsPath = resolveResultsPath(args)
  if (!resultsPath || !fs.existsSync(resultsPath)) {
    console.error(`找不到批次结果文件：${resultsPath || '(未指定且 reports/runs 为空)'}`)
    return 1
  }
  const runId = path.basename(path.dirname(resultsPath))
  const collected = collectResults(JSON.parse(fs.readFileSync(resultsPath, 'utf8')))

  const indexById = new Map(cases.map((c, i) => [c.id, i]))
  const changes = []
  let untouched = 0

  for (const [id, r] of collected) {
    const idx = indexById.get(id)
    if (idx === undefined) {
      untouched++
      continue
    }
    const c = cases[idx]
    if (c.result === r.status && c.execution === runId) continue
    changes.push({ id, from: c.result, to: r.status, execution: runId })
    c.result = r.status
    c.actual = `${r.status}｜批次 ${runId}｜${r.instances} 个实例`
    c.execution = runId
  }

  const summary = [...byIdSummary(changes)]
  console.log(`批次 ${runId}：命中登记表 ${collected.size - untouched} 条，登记表外 ${untouched} 条`)
  if (!changes.length) {
    console.log('✓ 登记表已是最新，无需回填')
    return 0
  }
  for (const [k, v] of summary) console.log(`  ${k}: ${v} 条`)
  for (const c of changes.slice(0, 8)) console.log(`  ${c.id}  ${c.from || '(空)'} → ${c.to}`)
  if (changes.length > 8) console.log(`  …共 ${changes.length} 条变更`)

  if (args.dryRun) {
    console.log('（--dry-run：未写入文件）')
    return 0
  }
  fs.writeFileSync(REGISTRY_PATH, JSON.stringify(registry, null, 2) + '\n', 'utf8')
  console.log(`✓ 已写入 ${path.relative(ROOT, REGISTRY_PATH)}`)
  return 0
}

/** 变更按 目标状态 汇总计数 */
function* byIdSummary(changes) {
  const counts = new Map()
  for (const c of changes) counts.set(c.to, (counts.get(c.to) || 0) + 1)
  yield* [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))
}

process.exit(main())
