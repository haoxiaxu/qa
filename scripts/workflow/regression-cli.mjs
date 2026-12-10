/**
 * 回归计划命令行（PR 5C）。
 *
 *   npm run regression:plan    -- --change CHG-... --task <任务> [--history <json>] [--shared <json>]
 *   npm run regression:review  -- --plan REG-... --role QA-值班 --note "..."
 *   npm run regression:metrics -- --plan REG-... [--ground-truth <json>]
 *
 * 本文件不执行测试。执行只走 qa:continue --task <任务> --regression <计划编号>。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, digest } from './model.mjs'
import { loadChange, loadTaskAssets } from './governance-load.mjs'
import { snapshotOf } from './governance-load.mjs'
import { assetsRoot, regressionsRoot } from './requirement-versions.mjs'
import {
  buildRegressionPlan, buildPlanReport, writeRegressionArtifacts, reviewRegressionPlan,
  loadRegressionPlan, regressionMetrics, regressionDirOf
} from './regression-planner.mjs'

function parse(argv) {
  const [command = 'help', ...rest] = argv
  const out = { command }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    if (!flag.startsWith('--')) throw new Error(`多余参数 ${flag}`)
    out[flag.slice(2)] = rest[++i]
    if (out[flag.slice(2)] === undefined) throw new Error(`${flag} 缺少值`)
  }
  return out
}

const print = (value) => console.log(JSON.stringify(value, null, 2))

function loadHistory(file) {
  if (!file) return {}
  const value = read(file)
  if (Array.isArray(value)) {
    return Object.fromEntries(value.map((item) => [item.caseId || item.id,
      { failCount: item.result === 'FAIL' ? 1 : 0, lastResult: item.result || '' }]))
  }
  if (value.cases) {
    return Object.fromEntries(Object.entries(value.cases).map(([id, item]) => [id,
      { failCount: item.result === 'FAIL' ? 1 : 0, lastResult: item.result || '' }]))
  }
  return value
}

function plan(options) {
  if (!options.change) throw new Error('请传 --change <变更编号>')
  if (!options.task) throw new Error('请传 --task <新版本任务号>')
  const change = loadChange(options.change)
  const taskAssets = loadTaskAssets(options.task)
  const storeFile = path.join(assetsRoot(), 'asset-status.json')
  if (!fs.existsSync(storeFile)) throw new Error('没有资产状态：请先运行 asset:report')
  const store = read(storeFile)
  if (store.versionId !== change.manifest.to.versionId) {
    throw new Error(`资产状态版本 ${store.versionId} 与变更目标版本 ${change.manifest.to.versionId} 不一致，请重新运行 asset:report`)
  }
  const approved = path.join(taskAssets.dir, 'approved.xlsx')
  const tableFile = fs.existsSync(approved) ? approved : path.join(taskAssets.dir, 'review.xlsx')
  const task = { id: taskAssets.task.id || path.basename(taskAssets.dir), tableHash: digest(fs.readFileSync(tableFile)),
    version: taskAssets.task.version || '' }
  const shared = options.shared ? read(options.shared) : {}
  const history = loadHistory(options.history)
  const previousCases = options['previous-task'] ? loadTaskAssets(options['previous-task']).cases : []
  const result = buildRegressionPlan({ changeManifest: change.manifest, graph: change.graph,
    assetStore: store, cases: taskAssets.cases, previousCases, history, sharedChanges: shared, task })
  const report = buildPlanReport(result)
  const written = writeRegressionArtifacts({ plan: result, report })
  print({ planId: result.planId, scope: result.scope, risk: result.risk.level,
    selected: result.selectedCaseIds.length, excluded: result.excludedCaseIds.length,
    pendingReview: result.pendingReviewCaseIds.length, incomplete: result.incomplete,
    workbook: written.workbook, dir: written.dir })
  return result
}

function review(options) {
  if (!options.plan) throw new Error('请传 --plan <计划编号>')
  if (!options.role) throw new Error('请传 --role <角色码>，例如 QA-值班')
  const result = reviewRegressionPlan({ planId: options.plan, workbook: options.workbook,
    role: options.role, note: options.note || '' })
  print({ planId: result.plan.planId, status: result.status,
    revision: result.plan.approval.revision, approvedCases: result.plan.selectedCaseIds.length })
  return result
}

function metrics(options) {
  if (!options.plan) throw new Error('请传 --plan <计划编号>')
  const planValue = loadRegressionPlan(options.plan)
  const historyFile = path.join(regressionDirOf(options.plan), 'regression-history.json')
  const history = fs.existsSync(historyFile) ? read(historyFile) : null
  const truth = options['ground-truth'] ? (read(options['ground-truth']).cases || read(options['ground-truth'])) : null
  print({ planId: planValue.planId, metrics: regressionMetrics({ plan: planValue, history, groundTruth: truth }) })
}

function status(options) {
  if (!options.plan) throw new Error('请传 --plan <计划编号>')
  const planValue = loadRegressionPlan(options.plan)
  print({ planId: planValue.planId, changeId: planValue.changeId, scope: planValue.scope,
    risk: planValue.risk.level, selected: planValue.selectedCaseIds.length,
    excluded: planValue.excludedCaseIds.length, approval: planValue.approval,
    incomplete: planValue.incomplete })
}

function list() {
  const base = regressionsRoot()
  if (!fs.existsSync(base)) return print([])
  print(fs.readdirSync(base, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .map((entry) => {
      const file = path.join(base, entry.name, 'regression-plan.json')
      if (!fs.existsSync(file)) return null
      const value = read(file)
      return { planId: value.planId, changeId: value.changeId, scope: value.scope,
        risk: value.risk?.level, selected: value.selectedCaseIds?.length,
        approval: value.approval?.status }
    }).filter(Boolean).sort((a, b) => a.planId.localeCompare(b.planId)))
}

function help() {
  console.log([
    'regression:plan    -- --change <变更编号> --task <任务号> [--previous-task <任务号>] [--history <json>] [--shared <json>]',
    'regression:review  -- --plan <计划编号> --role <角色码> [--note "..."] [--workbook <xlsx>]',
    'regression:metrics -- --plan <计划编号> [--ground-truth <json>]',
    'regression:status  -- --plan <计划编号>',
    'regression:list'
  ].join('\n'))
}

export function main(argv = process.argv.slice(2)) {
  const options = parse(argv)
  if (options.command === 'plan') return plan(options)
  if (options.command === 'review') return review(options)
  if (options.command === 'metrics') return metrics(options)
  if (options.command === 'status') return status(options)
  if (options.command === 'list') return list()
  return help()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
