/**
 * 回归计划命令行（PR 5C）。
 *
 *   npm run regression:plan    -- --change CHG-... --task <任务> [--history <json>] [--shared <json>]
 *   npm run regression:plan    -- --baseline 1.8.1 --task <任务>   # 首次全量基线（WP5）
 *   npm run regression:review  -- --plan REG-... --role QA-值班 --note "..."
 *   npm run regression:metrics -- --plan REG-... [--ground-truth <json>]
 *
 * 本文件不执行测试。执行只走 qa:continue --task <任务> --regression <计划编号>。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, digest, actionCatalog } from './model.mjs'
import { loadChange, loadTaskAssets, casesSourceNote, assertFormalExecutableCases, assertPlanCasesExecutable, PROJECT_ROOT } from './governance-load.mjs'
import { snapshotOf } from './governance-load.mjs'
import { buildImpactGraph } from './impact-graph.mjs'
import { assetsRoot, regressionsRoot, baselineCompleteness } from './requirement-versions.mjs'
import { runPythonJson } from '../lib/python.mjs'
import {
  buildRegressionPlan, buildBaselinePlan, buildPlanReport, writeRegressionArtifacts, reviewRegressionPlan,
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
const ARTIFACTS = path.join(PROJECT_ROOT, 'scripts/workflow/artifacts.py')

/**
 * 正式回归只接受冻结后的 approved.xlsx 审批清单，不再回退 review.xlsx：
 * 计划里的每条用例都必须能在执行任务的审批清单里找到，否则批准后也跑不了。
 */
function approvedCaseInfo(taskDir, task) {
  const approvedFile = path.join(taskDir, 'approved.xlsx')
  if (!fs.existsSync(approvedFile)) {
    throw new Error(`任务 ${task.id || path.basename(taskDir)} 尚未冻结人工审批（缺少 approved.xlsx）：`
      + `请先运行 qa:continue -- --task ${task.id || path.basename(taskDir)} --approved --approve-only`)
  }
  if (!task.approval || !task.approval.tableHash) {
    throw new Error(`任务 ${task.id || path.basename(taskDir)} 缺少冻结的审批凭据（task.approval.tableHash）：`
      + '请先完成人工审批冻结（--approved --approve-only），不能基于未冻结的审核表生成正式回归计划')
  }
  const tableHash = digest(fs.readFileSync(approvedFile))
  if (tableHash !== task.approval.tableHash) {
    throw new Error(`approved.xlsx 实际哈希与 task.approval.tableHash 不一致：任务 ${task.id || path.basename(taskDir)} 的审批凭据已失效，请重新审核并冻结审批`)
  }
  const review = runPythonJson(ARTIFACTS, ['review', '--source', approvedFile])
  const ids = new Set((review.rows || [])
    .filter((row) => row.用例编号 && String(row.审核结论 || '').trim() !== '不执行')
    .map((row) => String(row.用例编号)))
  if (!ids.size) throw new Error('approved.xlsx 审批清单为空，不能生成正式回归计划')
  return { ids, tableHash }
}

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
  const baseline = String(options.baseline || '').trim()
  if (!baseline && !options.change) {
    throw new Error('请传 --change <变更编号> --task <任务号>；首次建立基线（没有旧版本）用 --baseline <需求版本> --task <任务号>')
  }
  if (baseline && options.change) {
    throw new Error('--baseline 与 --change 不能同时使用：首次基线没有旧版本，不允许伪造变更编号')
  }
  if (!options.task) throw new Error('请传 --task <任务号>')
  const taskAssets = loadTaskAssets(options.task)
  // 正式回归计划必须先过可执行清单门禁：设计稿或空的可执行清单都不能生成计划。
  const formalLabel = baseline ? '正式基线回归计划' : '正式回归计划'
  assertFormalExecutableCases(taskAssets, { label: formalLabel })
  const storeFile = path.join(assetsRoot(), 'asset-status.json')
  if (!fs.existsSync(storeFile)) {
    throw new Error(`没有资产状态：请先运行 asset:report${baseline ? ` --baseline ${baseline}` : ` --change ${options.change}`}`)
  }
  const store = read(storeFile)
  const approval = approvedCaseInfo(taskAssets.dir, taskAssets.task)
  // 计划用例与 approved.xlsx 审批清单的成员校验在计划生成后逐条执行（assertPlanCasesExecutable）。
  const task = {
    id: taskAssets.task.id || path.basename(taskAssets.dir),
    tableHash: approval.tableHash,
    version: taskAssets.task.version || '',
    approval: taskAssets.task.approval,
    sourceHash: taskAssets.task.sourceHash || ''
  }

  if (baseline) return baselinePlan(options, baseline, taskAssets, store, task, approval)

  const change = loadChange(options.change)
  if (store.versionId !== change.manifest.to.versionId) {
    throw new Error(`资产状态版本 ${store.versionId} 与变更目标版本 ${change.manifest.to.versionId} 不一致，请重新运行 asset:report`)
  }
  const shared = options.shared ? read(options.shared) : {}
  const history = loadHistory(options.history)
  const previousCases = options['previous-task'] ? loadTaskAssets(options['previous-task']).cases : []
  const result = buildRegressionPlan({ changeManifest: change.manifest, graph: change.graph,
    assetStore: store, cases: taskAssets.cases, previousCases, history, sharedChanges: shared, task })
  assertPlanCasesExecutable(result, taskAssets, { approvedCaseIds: approval.ids, label: formalLabel })
  const report = buildPlanReport(result)
  const written = writeRegressionArtifacts({ plan: result, report })
  print({ mode: 'change', planId: result.planId, scope: result.scope, risk: result.risk.level,
    selected: result.selectedCaseIds.length, excluded: result.excludedCaseIds.length,
    pendingReview: result.pendingReviewCaseIds.length, coverageGaps: (result.coverageGaps || []).length,
    incomplete: result.incomplete, casesSource: taskAssets.casesSource, workbook: written.workbook, dir: written.dir })
  // 计划选中多少条，取决于用的是哪一份用例清单，必须一起说清楚。
  const changeCasesNote = casesSourceNote(taskAssets)
  if (changeCasesNote) console.error(`\n[cases] ${changeCasesNote}`)
  return result
}

/**
 * 首次全量基线回归：没有旧版本、没有 change-manifest，范围固定 FULL。
 * 基线不完整（缺规则/缺证据/未人工批准）时 buildBaselinePlan 会直接拒绝，
 * 不允许在半成品基线上出一份看起来正式的全量计划。
 */
function baselinePlan(options, baseline, taskAssets, store, task, approval) {
  const snapshot = snapshotOf(baseline)
  const versionId = String(snapshot.manifest?.versionId || baseline)
  // 正式基线要求同一任务走完「审批冻结 → 快照 → 资产报告 → 回归计划」：
  // 快照来源任务必须就是本次用例任务；跨任务复用需要显式授权与内容指纹，本次不放开。
  const snapshotTask = String(snapshot.manifest?.taskId || '')
  if (!snapshotTask) {
    throw new Error(`需求快照 ${versionId} 未记录来源任务 taskId，无法证明与任务 ${task.id} 一致，不能生成正式基线计划`)
  }
  if (snapshotTask !== task.id) {
    throw new Error(`需求快照 ${versionId} 来源任务 ${snapshotTask} 与用例任务 ${task.id} 不一致：`
      + '正式基线计划必须由同一任务完成（需求审核 → approve-only → snapshot → asset report → regression plan），'
      + '跨任务复用需另行设计显式授权与内容指纹校验，本次不放开')
  }
  const snapshotVersion = String(snapshot.manifest?.version || '')
  if (snapshotVersion && task.version && snapshotVersion !== task.version) {
    throw new Error(`需求快照版本 ${snapshotVersion} 与任务版本 ${task.version} 不一致，不能生成正式基线计划`)
  }
  if (task.sourceHash && snapshot.manifest?.sourceDocumentHash && task.sourceHash !== snapshot.manifest.sourceDocumentHash) {
    throw new Error(`任务 ${task.id} 的源文档哈希 ${task.sourceHash} 与需求快照 ${versionId} 记录的 ${snapshot.manifest.sourceDocumentHash} 不一致：`
      + '版本号相同不等于需求内容相同，不能生成正式基线计划')
  }
  if (store.versionId !== versionId) {
    throw new Error(`资产状态版本 ${store.versionId} 与基线版本 ${versionId} 不一致，请先运行 asset:report --baseline ${baseline} --task ${options.task}`)
  }
  if (task.approval?.tableHash !== approval.tableHash) {
    throw new Error('任务审批哈希与 approved.xlsx 不一致，不能生成正式基线计划')
  }
  const completeness = baselineCompleteness(baseline)
  const graph = buildImpactGraph({ snapshot, plan: taskAssets.plan, cases: taskAssets.cases,
    coverageMap: taskAssets.coverageMap, gaps: taskAssets.gaps, catalog: actionCatalog(PROJECT_ROOT) })
  const result = buildBaselinePlan({ snapshot, graph, assetStore: store, cases: taskAssets.cases, task, completeness })
  assertPlanCasesExecutable(result, taskAssets, { approvedCaseIds: approval.ids, label: '正式基线回归计划' })
  const report = buildPlanReport(result)
  const written = writeRegressionArtifacts({ plan: result, report })
  print({
    mode: 'baseline', planId: result.planId, baselineVersionId: result.baselineVersionId,
    scope: result.scope, risk: result.risk.level,
    requirements: result.counts.requirements,
    selected: result.selectedCaseIds.length, excluded: result.excludedCaseIds.length,
    pendingReview: result.pendingReviewCaseIds.length,
    coverageGaps: result.counts.coverageGaps,
    uncoveredRequirements: result.counts.uncoveredRequirements,
    baselineComplete: completeness.baselineComplete,
    graphBroken: graph.counts.broken,
    incomplete: result.incomplete,
    casesSource: taskAssets.casesSource,
    workbook: written.workbook, dir: written.dir
  })
  // 基线计划「选中 N 条」这个数，含义完全取决于用的是可执行清单还是设计稿全集。
  const casesNote = casesSourceNote(taskAssets)
  if (casesNote) console.error(`\n[cases] ${casesNote}`)
  if ((result.uncoveredRequirements || []).length) {
    console.error(`\n[baseline] ${result.uncoveredRequirements.length} 条需求没有测试覆盖（详见 regression-plan.md / 明细表）：`)
    for (const req of result.uncoveredRequirements.slice(0, 10)) {
      console.error(`  - ${req.requirementId}${req.module ? `（${req.module}）` : ''}：${req.text.slice(0, 60)}`)
    }
    if (result.uncoveredRequirements.length > 10) console.error(`  ... 另有 ${result.uncoveredRequirements.length - 10} 条`)
  }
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
  print({ planId: planValue.planId, mode: planValue.mode || 'change',
    changeId: planValue.changeId, baselineVersionId: planValue.baselineVersionId || '',
    scope: planValue.scope,
    risk: planValue.risk.level, selected: planValue.selectedCaseIds.length,
    excluded: planValue.excludedCaseIds.length, approval: planValue.approval,
    coverageGaps: (planValue.coverageGaps || []).length,
    uncoveredRequirements: (planValue.uncoveredRequirements || []).length,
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
      return { planId: value.planId, mode: value.mode || 'change', changeId: value.changeId,
        baselineVersionId: value.baselineVersionId || '', scope: value.scope,
        risk: value.risk?.level, selected: value.selectedCaseIds?.length,
        approval: value.approval?.status }
    }).filter(Boolean).sort((a, b) => a.planId.localeCompare(b.planId)))
}

function help() {
  console.log([
    'regression:plan    -- --change <变更编号> --task <任务号> [--previous-task <任务号>] [--history <json>] [--shared <json>]',
    'regression:plan    -- --baseline <需求版本> --task <任务号>   # 首次全量基线，无旧版本、无变更编号',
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
