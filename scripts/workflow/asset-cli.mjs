/**
 * 资产生命周期治理命令行（PR 5B）。
 *
 *   npm run asset:report  -- --change CHG-... [--task <新版本任务>] [--previous-task <旧版本任务>]
 *   npm run asset:report  -- --baseline 1.8.1 --task <任务号>   # 首次基线，无旧版本
 *   npm run asset:review  -- [--workbook docs/.../测试资产健康度.xlsx]
 *   npm run asset:metrics -- --change CHG-...
 *
 * 与需求变更分析一样：这里只治理资产，不执行用例、不改正式断言。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read } from './model.mjs'
import { actionCatalog } from './model.mjs'
import { assetsRoot, baselineCompleteness } from './requirement-versions.mjs'
import { loadChange, loadTaskAssets, casesSourceNote, snapshotOf, PROJECT_ROOT } from './governance-load.mjs'
import { buildImpactGraph } from './impact-graph.mjs'
import { evaluateAssets, reuseSuggestions, assetMetrics, dataChecksFromRuns } from './asset-governance.mjs'
import { buildAssetReport, writeAssetArtifacts, signAssetReview } from './asset-report.mjs'

function parse(argv) {
  const [command = 'help', ...rest] = argv
  const out = { command }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    if (!flag.startsWith('--')) throw new Error(`多余参数 ${flag}`)
    const key = flag.slice(2)
    const value = rest[++i]
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} 缺少值`)
    out[key] = value
  }
  return out
}

const print = (value) => console.log(JSON.stringify(value, null, 2))

function report(options) {
  const baseline = String(options.baseline || '').trim()
  if (!baseline && !options.change) {
    throw new Error('请传 --change <变更编号>；首次建立基线（没有旧版本）用 --baseline <需求版本> --task <任务号>')
  }
  if (baseline && options.change) {
    throw new Error('--baseline 与 --change 不能同时使用：首次基线没有旧版本，不允许伪造变更编号')
  }
  if (baseline) return baselineReport(options, baseline)

  const change = loadChange(options.change)
  const snapshot = snapshotOf(change.manifest.to.versionId)
  const assets = options.task
    ? loadTaskAssets(options.task)
    : (snapshot.manifest.taskId ? tryTask(snapshot.manifest.taskId) : emptyAssets())
  const previous = options['previous-task'] ? loadTaskAssets(options['previous-task']) : emptyAssets()
  const dir = assetsRoot()
  const storeFile = options['previous-store'] || path.join(dir, 'asset-status.json')
  const previousStore = fs.existsSync(storeFile) ? read(storeFile) : null
  const suggestionsFile = path.join(dir, 'reuse-suggestions.json')
  const priorSuggestions = fs.existsSync(suggestionsFile) ? read(suggestionsFile).suggestions || [] : []
  const store = evaluateAssets({ snapshot, graph: change.graph, cases: assets.cases,
    scenarios: assets.scenarios, catalog: actionCatalog(PROJECT_ROOT), changeManifest: change.manifest,
    gaps: assets.gaps, previousStore, previousCases: previous.cases,
    dataChecks: dataChecksOf(assets, options['data-checks']) })
  const added = (change.manifest.changes || []).filter((item) => item.type === 'ADDED')
    .map((item) => snapshot.index.requirements.find((req) => req.id === item.newRequirementId))
    .filter(Boolean)
  // 新需求重新检索历史资产；已有人工结论的旧建议保留。
  const reviewed = new Set(priorSuggestions.filter((item) => item.approval !== 'pending').map((item) => item.newRequirementId))
  const suggestions = [
    ...priorSuggestions.filter((item) => reviewed.has(item.newRequirementId)),
    ...reuseSuggestions({ newRequirements: added.filter((req) => !reviewed.has(req.id)), store, snapshot,
      graph: change.graph, cases: assets.cases })
  ]
  const payload = buildAssetReport({ store, graph: change.graph, suggestions })
  const written = writeAssetArtifacts({ store, report: payload, suggestions, graph: change.graph })
  const casesNote = casesSourceNote(assets)
  print({ mode: 'change', versionId: store.versionId, counts: store.counts, summary: payload.summary,
    // 与 baseline 模式同一口径：结论基于哪份用例清单、设计稿差集有多少，必须可查。
    casesSource: assets.casesSource || '',
    casesNote,
    designCases: (assets.designCases || []).length,
    executableCases: (assets.executableCases || []).length,
    nonExecutableCaseIds: assets.nonExecutableCaseIds || [],
    casesDiverged: Boolean(assets.casesDiverged),
    dir: written.dir, workbook: written.workbook, suggestions: suggestions.length })
  if (casesNote) console.error(`\n[cases] ${casesNote}`)
  return { store, payload, suggestions, written }
}

/**
 * 首次基线的资产状态：没有旧版本、没有 change-manifest，直接按当前快照 + 任务产物评估。
 *
 * 为什么必须单独一条路：`report()` 原本强制 `--change`，而首次建立正式基线时
 * 既没有旧版本也没有真实变更；为了套用旧代码去伪造 CHG 编号，会把不存在的需求变化
 * 写进正式需求历史。这里显式区分 mode，changeManifest 传 null，不做任何推断。
 *
 * 复用建议同样留空：基线之前没有任何历史资产可复用，硬造建议只会误导人工审核。
 */
function baselineReport(options, baseline) {
  if (!options.task) throw new Error('首次基线需要 --task <任务号>：资产状态必须绑定一份真实的任务产物')
  const snapshot = snapshotOf(baseline)
  const completeness = baselineCompleteness(baseline)
  const assets = loadTaskAssets(options.task)
  if (!assets.cases.length) throw new Error(`任务 ${options.task} 没有可用用例，无法建立基线资产状态`)
  const graph = buildImpactGraph({ snapshot, plan: assets.plan, cases: assets.cases,
    coverageMap: assets.coverageMap, gaps: assets.gaps, catalog: actionCatalog(PROJECT_ROOT) })
  const dir = assetsRoot()
  const storeFile = options['previous-store'] || path.join(dir, 'asset-status.json')
  const previousStore = fs.existsSync(storeFile) ? read(storeFile) : null
  const store = evaluateAssets({ snapshot, graph, cases: assets.cases, scenarios: assets.scenarios,
    catalog: actionCatalog(PROJECT_ROOT), changeManifest: null, gaps: assets.gaps,
    previousStore, previousCases: [], dataChecks: dataChecksOf(assets, options['data-checks']) })
  const suggestionsFile = path.join(dir, 'reuse-suggestions.json')
  const priorSuggestions = fs.existsSync(suggestionsFile) ? read(suggestionsFile).suggestions || [] : []
  const suggestions = priorSuggestions.filter((item) => item.approval !== 'pending')
  const payload = buildAssetReport({ store, graph, suggestions })
  const written = writeAssetArtifacts({ store, report: payload, suggestions, graph })
  const casesNote = casesSourceNote(assets)
  print({
    mode: 'baseline',
    versionId: store.versionId,
    taskId: options.task,
    baselineComplete: completeness.baselineComplete,
    baselineGaps: completeness.gaps,
    graphBroken: graph.counts.broken,
    graphDegraded: graph.degraded?.reasons || [],
    counts: store.counts,
    summary: payload.summary,
    // 结论建立在哪一份用例清单上必须可查：设计稿全集与可执行清单差出来的部分
    // 会直接改变 staleAssertions 等指标，不写出来就等于让人误读。
    casesSource: assets.casesSource,
    casesNote,
    designCases: assets.designCases.length,
    executableCases: assets.executableCases.length,
    nonExecutableCaseIds: assets.nonExecutableCaseIds,
    casesDiverged: assets.casesDiverged,
    dir: written.dir,
    workbook: written.workbook,
    suggestions: suggestions.length
  })
  if (casesNote) console.error(`\n[cases] ${casesNote}`)
  if (!completeness.baselineComplete) {
    console.error(`\n[baseline] 需求版本 ${baseline} 尚不是完整的正式基线，缺口 ${completeness.gaps.length} 项：`)
    for (const gap of completeness.gaps) console.error(`  - ${gap.code}：${gap.message}`)
    console.error('  资产状态已按现状生成，但基线回归计划会拒绝在此之上建立 FULL 回归。')
  }
  return { store, payload, suggestions, written, graph, completeness }
}

function tryTask(taskId) {
  try { return loadTaskAssets(taskId) } catch { return emptyAssets() }
}
function emptyAssets() {
  return { cases: [], scenarios: [], gaps: [], coverageMap: null, plan: null, task: {} }
}

/**
 * 测试数据有效性：默认从任务各批次的执行结果推导，不再要求调用方另写一份。
 * 需要人工口径时仍可用 --data-checks <json> 覆盖（格式 { <caseId>: { valid, reason } }）。
 */
function dataChecksOf(assets, file) {
  if (file) return read(file)
  const runs = []
  for (const run of assets.task?.runs || []) {
    if (!run?.runDir) continue
    const normalized = path.join(assets.dir, run.runDir, 'normalized-results.json')
    if (!fs.existsSync(normalized)) continue
    runs.push({ runId: run.runId, cases: read(normalized).cases || {} })
  }
  return dataChecksFromRuns(runs)
}

function review(options) {
  const result = signAssetReview({ workbook: options.workbook })
  print(result)
  return result
}

function metrics(options) {
  const dir = assetsRoot()
  const storeFile = path.join(dir, 'asset-status.json')
  if (options.change) loadChange(options.change)
  else if (!options.baseline) {
    // 没有变更编号时也允许看指标：首次基线本来就没有变更。
    // 但必须已经有资产状态，否则指标全是空的，不如直接报错让人先跑 report。
    if (!fs.existsSync(storeFile)) throw new Error('请传 --change <变更编号>，或首次基线用 --baseline <需求版本>（需先运行 asset:report）')
  }
  if (!fs.existsSync(storeFile)) throw new Error('没有资产状态，请先运行 asset:report')
  const store = read(storeFile)
  const suggestions = fs.existsSync(path.join(dir, 'reuse-suggestions.json'))
    ? read(path.join(dir, 'reuse-suggestions.json')).suggestions || [] : []
  const graphFile = path.join(dir, 'asset-graph.json')
  const graph = fs.existsSync(graphFile) ? read(graphFile) : null
  print({ metrics: assetMetrics({ store, graph, suggestions }) })
}

function help() {
  console.log([
    'asset:report  -- --change <变更编号> [--task <新版本任务>] [--previous-task <旧版本任务>]',
    'asset:report  -- --baseline <需求版本> --task <任务号>   # 首次基线：无旧版本、无变更编号',
    'asset:review  -- [--workbook <测试资产健康度.xlsx>]',
    'asset:metrics -- --change <变更编号> | --baseline <需求版本>'
  ].join('\n'))
}

export function main(argv = process.argv.slice(2)) {
  const options = parse(argv)
  if (options.command === 'report') return report(options)
  if (options.command === 'review') return review(options)
  if (options.command === 'metrics') return metrics(options)
  return help()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
