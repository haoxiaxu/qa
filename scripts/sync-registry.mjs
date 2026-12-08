/**
 * 批次结果回填：把一次批次的真实结果写进用例清单的「执行结果」旁路文件。
 *
 * ## 为什么不写回 case-catalog.mjs
 * 清单 `config/case-catalog.mjs` 是**人写的意图**（这条要测什么、覆盖哪条需求），
 * 执行结果是**机器的观测**。把观测写回意图文件，会出现「清单里既有断言又有一周前的
 * PASS」，两个东西一起过时且没人知道哪个还准——历史事故就是这么来的：
 * 登记表记 74 PASS，同批次实际通过 96 条，另外 51 条还写着「已实现待执行」。
 *
 * 因此结果落在 `docs/results-<版本>.json`，清单永远只有意图，本脚本是结果文件
 * 的**唯一写入者**，result 只允许 PASS / FAIL / SKIP / NOT_RUN。
 *
 * ## 回填范围
 * 只更新**本批次出现过的编号**。没跑的用例保持原值——一个只跑了 @P1 的批次
 * 不应该把 @P0 的结果改成 NOT_RUN，那等于用不完整的批次抹掉已有结论。
 *
 * 用法：
 *   node scripts/sync-registry.mjs                    # 取 reports/runs 下最新批次
 *   node scripts/sync-registry.mjs --run 20261201-101500
 *   node scripts/sync-registry.mjs --file reports/local/x/results.json
 *   node scripts/sync-registry.mjs --dry-run          # 只打印将发生的变更
 *   node scripts/sync-registry.mjs --check            # 只校验取值域（给 qa:check 用）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { caseIdOfTitle } from './lib/case-id.mjs'
import { expandCatalog } from './lib/catalog.mjs'
import { DEFAULT_VERSION, versionProfile } from '../config/project.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RUNS_DIR = path.join(ROOT, 'reports', 'runs')

/** 结果字段的唯一取值域 */
const RESULT_DOMAIN = new Set(['PASS', 'FAIL', 'SKIP', 'NOT_RUN'])

function parseArgs(argv) {
  const out = { dryRun: false, check: false, run: '', file: '', version: '' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') out.dryRun = true
    else if (a === '--check') out.check = true
    else if (a === '--run') out.run = argv[++i]
    else if (a.startsWith('--run=')) out.run = a.slice(6)
    else if (a === '--file') out.file = argv[++i]
    else if (a.startsWith('--file=')) out.file = a.slice(7)
    else if (a === '--version') out.version = argv[++i]
    else if (a.startsWith('--version=')) out.version = a.slice('--version='.length)
  }
  return out
}

function resultsPathOf(version) {
  return path.join(ROOT, 'docs', `results-${version}.json`)
}

/** 读结果文件；不存在时按清单生成一份全 NOT_RUN 的空壳（不写盘） */
function loadResults(version, cases) {
  const file = resultsPathOf(version)
  if (fs.existsSync(file)) {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
    doc.cases = doc.cases || {}
    return doc
  }
  return {
    version,
    updatedAt: '',
    $comment: '批次执行结果。唯一写入者是 scripts/sync-registry.mjs，不要手改 result。',
    cases: Object.fromEntries(cases.map((c) => [c.id, { result: 'NOT_RUN' }]))
  }
}

/** 最新一次正式批次（批次号形如 20261201-101500，由 run-batch 产出） */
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
      // 回填要用的旁证：耗时、附件（trace/screenshot）、失败首行。
      // 这些只做展示，不参与 PASS/FAIL 判定，判定仍然只看 spec.ok。
      const runs = tests.flatMap((t) => t.results || [])
      const durationMs = runs.reduce((n, r) => n + (r.duration || 0), 0)
      const evidence = runs
        .flatMap((r) => r.attachments || [])
        .map((a) => (a && a.path ? path.relative(ROOT, a.path) : ''))
        .filter(Boolean)
      const error = runs
        .map((r) => (r.error && r.error.message ? String(r.error.message).split('\n')[0] : ''))
        .filter(Boolean)[0] || ''
      // Playwright 的 retry 语义：同一个 test 有多次 result，说明首跑没通过（flaky 的官方定义）
      const flaky = tests.some((t) => (t.results || []).length > 1)
      const prev = byId.get(id)
      // 同一编号多个 spec：任一 FAIL 即 FAIL，避免「后一次覆盖前一次」把红抹成绿
      if (prev) {
        prev.status = prev.status === 'FAIL' || status === 'FAIL' ? 'FAIL' : prev.status === 'SKIP' ? status : prev.status
        prev.specs.push(spec.title)
        prev.durationMs += durationMs
        prev.evidence.push(...evidence)
        prev.flaky = prev.flaky || flaky
        if (!prev.error && error) prev.error = error
      } else {
        byId.set(id, { status, specs: [spec.title], instances: tests.length, durationMs, evidence, error, flaky })
      }
    }
    for (const child of suite.suites || []) visit(child)
  }

  for (const suite of report.suites || []) visit(suite)
  return byId
}

/** 变更按 目标状态 汇总计数 */
function* byStatusSummary(changes) {
  const counts = new Map()
  for (const c of changes) counts.set(c.to, (counts.get(c.to) || 0) + 1)
  yield* [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const version = args.version || DEFAULT_VERSION
  const profile = versionProfile(version)
  if (!profile) {
    console.error(`版本 ${version} 未在 config/project.mjs 登记`)
    return 1
  }

  const cases = expandCatalog()
  const doc = loadResults(version, cases)

  // ---- 只校验取值域 ----
  if (args.check) {
    const bad = Object.entries(doc.cases)
      .filter(([, v]) => !RESULT_DOMAIN.has(String((v && v.result) || '').trim()))
      .map(([id, v]) => `${id}=${v && v.result}`)
    const unknown = Object.keys(doc.cases).filter((id) => !cases.some((c) => c.id === id))
    let bad0 = false
    if (bad.length) {
      bad0 = true
      console.error(
        `✗ 结果文件 result 存在非法取值（只允许 ${[...RESULT_DOMAIN].join(' / ')}）：\n  ${bad.slice(0, 10).join('\n  ')}`
      )
    }
    if (unknown.length) {
      bad0 = true
      console.error(`✗ 结果文件里有清单中不存在的编号（幽灵编号）：${unknown.slice(0, 10).join('、')}`)
    }
    if (bad0) return 1
    console.log(`✓ 结果文件取值全部合法（${Object.keys(doc.cases).length} 条，版本 ${version}）`)
    return 0
  }

  // ---- 回填 ----
  const resultsPath = resolveResultsPath(args)

  // 新增用例补登 NOT_RUN：结果文件里没有编号时，用例表会显示「结果缺失」，
  // 与「本轮未跑」不是一回事，容易被读成回填失败。只补缺失，不改已有结论。
  let seeded = 0
  for (const c of cases) {
    if (!doc.cases[c.id]) {
      doc.cases[c.id] = { result: 'NOT_RUN' }
      seeded += 1
    }
  }
  if (seeded) console.log(`新增编号补登 NOT_RUN：${seeded} 条`)

  if (!resultsPath || !fs.existsSync(resultsPath)) {
    console.error(`找不到批次结果文件：${resultsPath || '(未指定且 reports/runs 为空)'}`)
    return 1
  }
  const runId = path.basename(path.dirname(resultsPath))
  const collected = collectResults(JSON.parse(fs.readFileSync(resultsPath, 'utf8')))

  const known = new Set(cases.map((c) => c.id))
  const changes = []
  const outside = []

  for (const [id, r] of collected) {
    if (!known.has(id)) {
      outside.push(id)
      continue
    }
    const prev = doc.cases[id] || { result: 'NOT_RUN' }
    if (prev.result === r.status && prev.runId === runId) continue
    changes.push({ id, from: prev.result, to: r.status })
    doc.cases[id] = {
      result: r.status,
      runId,
      instances: r.instances,
      durationMs: r.durationMs || 0,
      evidence: (r.evidence || []).slice(0, 3),
      ...(r.flaky ? { flaky: true } : {}),
      ...(r.error ? { error: r.error.slice(0, 200) } : {}),
      at: new Date().toISOString()
    }
  }

  console.log(`批次 ${runId}（版本 ${version}）：命中清单 ${collected.size - outside.length} 条，清单外 ${outside.length} 条`)
  if (!args.dryRun) {
    const runCases = Object.fromEntries([...collected.keys()].filter((id) => known.has(id)).map((id) => [id, doc.cases[id]]))
    const out = path.join(path.dirname(resultsPath), 'normalized-results.json')
    const tmp = `${out}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version, runId, cases: runCases }, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, out)
  }
  if (outside.length) console.log(`  清单外编号（多半是遗留数据，请核对）：${outside.slice(0, 10).join('、')}`)

  if (!changes.length && !seeded) {
    console.log('✓ 结果文件已是最新，无需回填')
    return 0
  }
  for (const [k, v] of byStatusSummary(changes)) console.log(`  ${k}: ${v} 条`)
  for (const c of changes.slice(0, 8)) console.log(`  ${c.id}  ${c.from || '(空)'} → ${c.to}`)
  if (changes.length > 8) console.log(`  …共 ${changes.length} 条变更`)

  if (args.dryRun) {
    console.log('（--dry-run：未写入文件）')
    return 0
  }

  doc.updatedAt = new Date().toISOString()
  fs.writeFileSync(resultsPathOf(version), JSON.stringify(doc, null, 2) + '\n', 'utf8')
  console.log(`✓ 已写入 ${path.relative(ROOT, resultsPathOf(version))}`)
  return 0
}

process.exit(main())
