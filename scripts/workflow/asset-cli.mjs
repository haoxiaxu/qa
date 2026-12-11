/**
 * 资产生命周期治理命令行（PR 5B）。
 *
 *   npm run asset:report  -- --change CHG-... [--task <新版本任务>] [--previous-task <旧版本任务>]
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
import { assetsRoot } from './requirement-versions.mjs'
import { loadChange, loadTaskAssets, snapshotOf, PROJECT_ROOT } from './governance-load.mjs'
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
  if (!options.change) throw new Error('请传 --change <变更编号>')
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
  print({ versionId: store.versionId, counts: store.counts, summary: payload.summary,
    dir: written.dir, workbook: written.workbook, suggestions: suggestions.length })
  return { store, payload, suggestions, written }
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
  if (!options.change) throw new Error('请传 --change <变更编号>')
  loadChange(options.change)
  const dir = assetsRoot()
  const storeFile = path.join(dir, 'asset-status.json')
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
    'asset:review  -- [--workbook <测试资产健康度.xlsx>]',
    'asset:metrics -- --change <变更编号>'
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
