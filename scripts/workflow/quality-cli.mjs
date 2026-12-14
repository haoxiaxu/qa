/**
 * 第六阶段质量闭环命令行（6A/6B/6C 共用这一入口，不另建执行入口）。
 *
 *   npm run run:verify      -- --task <任务> [--run <runId>] [--json]
 *   npm run run:status      -- --task <任务> [--run <runId>]
 *   npm run triage:run      -- --task <任务> [--run <runId>]
 *   npm run triage:review   -- --task <任务> --failure <failureId> [--classification PRODUCT|...] --role <人> --note <原因>
 *   npm run triage:split    -- --task <任务> --cluster <聚类> --failures <id,id> --role <人> --note <原因>
 *
 *   npm run defect:open       -- --task <任务> --cluster <聚类> --role <人> --note <依据> [--priority P0|P1] [--severity ...] [--owner <人>]
 *   npm run defect:transition -- --defect <编号> --to TRIAGED|CONFIRMED|IN_PROGRESS|FIXED|VERIFYING|WONT_FIX --role <人> --note <原因> [--approval-role --approval-reason] [--run <批次>]
 *   npm run defect:verify-plan -- --defect <编号> [--task <任务>] [--shared <共享变更.json>]  # C4：涉及公共资产时联动第五阶段回归计划
 *   npm run defect:verify   -- --defect <编号> --run <批次> --role <人> --note <确认意见> [--task <任务>] [--results <json>] [--plan <json>] [--evidence-complete true|false]
 *   npm run defect:reopen    -- --task <任务> [--defect <编号>]
 *   npm run defect:waiver    -- --defect <编号> --role <审批人> --note <豁免理由> [--run <批次>]
 *   npm run defect:list      -- [--json]
 *   npm run quality:report  -- [--task <任务>] [--run-checks <json>] [--out-dir <目录>]
 *
 * 只做读取、归因、报告与人工决策留痕；不执行用例、不改正式断言、不删除历史批次。
 * 缺陷状态由人工驱动：AI 不能自动开成 CONFIRMED、不能自动 CLOSED、不能自动 REOPENED（再现除外，属事实驱动）。
 * 执行入口仍然是 qa:start / qa:continue / qa:revise；本文件从不启动测试。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { taskDirectory } from './engine.mjs'
import { read, write } from './model.mjs'
import { verifyRunManifest, RUN_MANIFEST_FILE } from './run-manifest.mjs'
import { buildTriage, writeTriageArtifacts, loadTriage, applyHumanDecision, splitCluster, FAILURE_CLASSES } from './failure-triage.mjs'
import {
  loadLedger, saveLedger, qualityRoot, openDefect, transitionDefect, buildVerificationPlan,
  recordVerification, reopenOnReappearance, addWaiver, unresolvedDefects
} from './defect-ledger.mjs'
import { writeQualityArtifacts } from './quality-report.mjs'
import { buildRegressionPlan, buildPlanReport, writeRegressionArtifacts } from './regression-planner.mjs'
import { assetsRoot } from './requirement-versions.mjs'
import { loadTaskAssets } from './governance-load.mjs'
import { runPython } from '../lib/python.mjs'
import { definitionHash } from '../lib/case-binding.mjs'

const COMMANDS = ['run:verify', 'run:status', 'triage:run', 'triage:review', 'triage:split', 'triage:apply',
  'defect:open', 'defect:transition', 'defect:verify-plan', 'defect:verify', 'defect:reopen',
  'defect:waiver', 'defect:list', 'quality:report', 'help']
const VALUE_FLAGS = ['--task', '--run', '--failure', '--classification', '--role', '--note', '--cluster',
  '--failures', '--defect', '--to', '--severity', '--priority', '--owner', '--approval-role',
  '--approval-reason', '--results', '--evidence-complete', '--shared', '--plan', '--out-dir',
  '--run-checks', '--out']

function parse(argv) {
  const [command = 'help', ...rest] = argv
  const out = { command }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    if (flag === '--json') out.json = true
    else if (VALUE_FLAGS.includes(flag)) {
      if (!rest[i + 1] || rest[i + 1].startsWith('--')) throw new Error(`${flag} 缺少值`)
      out[flag.slice(2)] = rest[++i]
    } else throw new Error(`未知参数 ${flag}`)
  }
  return out
}

const print = (value) => console.log(JSON.stringify(value, null, 2))
const require = (opts, flags) => {
  const missing = flags.filter((flag) => !opts[flag])
  if (missing.length) throw new Error(`缺少参数：${missing.map((f) => `--${f}`).join(' ')}`)
}

function runDirOf(dir, task, requested) {
  const runs = task.runs || []
  const found = requested ? runs.find((run) => run.runId === requested) : runs.at(-1)
  if (!found) throw new Error(requested ? `任务里没有批次 ${requested}` : '任务还没有执行批次')
  return found.runDir || `runs/${found.runId}`
}

function defectLedger() {
  return loadLedger().defects || []
}

function verifyCommand(opts) {
  if (!opts.task) throw new Error('请传 --task <任务编号>')
  const dir = taskDirectory(opts.task)
  const task = read(path.join(dir, 'task.json'))
  const runDir = runDirOf(dir, task, opts.run)
  const result = verifyRunManifest({ dir, runDir, task })
  const payload = { task: task.id, runDir,
    runId: (task.runs || []).find((r) => (r.runDir || `runs/${r.runId}`) === runDir)?.runId || '',
    ok: result.ok, evidenceComplete: result.evidenceComplete, executionStatus: result.executionStatus,
    incomplete: result.incomplete, problems: result.problems, categories: result.categories, checks: result.checks }
  if (opts.json || opts.command === 'run:status') console.log(JSON.stringify(payload, null, 2))
  else {
    console.log(`批次 ${payload.runId} · ${runDir}`)
    console.log(`  清单：${runDir}/${RUN_MANIFEST_FILE}`)
    console.log(`  证据文件 ${payload.checks.entries} 个；类别 ${Object.entries(payload.categories)
      .map(([k, v]) => `${k}:${v ? '有' : '缺'}`).join(' / ')}`)
    console.log(`  完整性：${payload.evidenceComplete ? '完整' : '不完整'}；状态 ${payload.executionStatus}`)
    for (const p of payload.problems) console.error(`  ✗ ${p}`)
    console.log(`  结论：${payload.ok ? 'PASS（可作为正式验收依据）' : 'BLOCK（不能作为正式发布验收依据）'}`)
  }
  if (opts.command === 'run:verify' && !result.ok) process.exitCode = 1
  return payload
}

function triageCommand(opts) {
  if (!opts.task) throw new Error('请传 --task <任务编号>')
  const dir = taskDirectory(opts.task)
  const clustersFile = path.join(dir, 'failure-clusters.json')
  const existingClusters = fs.existsSync(clustersFile) ? read(clustersFile).clusters || [] : []
  const triage = buildTriage({ dir, runIds: opts.run ? [opts.run] : [],
    existingClusters, defects: defectLedger() })
  const files = writeTriageArtifacts({ dir, triage })
  print({ task: triage.taskId, runs: triage.runIds, summary: triage.summary, files })
  return triage
}

function reviewCommand(opts) {
  require(opts, ['task', 'failure', 'role', 'note'])
  const dir = taskDirectory(opts.task)
  const triage = loadTriage(dir)
  if (!triage) throw new Error('没有 failure-triage.json，请先运行 triage:run')
  applyHumanDecision(triage, { failureId: opts.failure, classification: opts.classification || '',
    role: opts.role, note: opts.note })
  write(path.join(dir, 'failure-triage.json'), triage)
  const failure = triage.failures.find((f) => f.failureId === opts.failure)
  print({ failureId: failure.failureId, classification: failure.classification,
    aiClassification: failure.aiClassification, decisionHistory: failure.decisionHistory })
  return failure
}

function splitCommand(opts) {
  require(opts, ['task', 'cluster', 'failures', 'role', 'note'])
  const dir = taskDirectory(opts.task)
  const file = path.join(dir, 'failure-clusters.json')
  const doc = fs.existsSync(file) ? read(file) : { clusters: [], history: [] }
  const clusters = splitCluster(doc.clusters, { clusterId: opts.cluster,
    failureIds: String(opts.failures).split(',').map((s) => s.trim()).filter(Boolean),
    role: opts.role, note: opts.note })
  doc.clusters = clusters
  doc.history = [...(doc.history || []), ...clusters.flatMap((c) => c.history || [])]
  doc.updatedAt = new Date().toISOString()
  write(file, doc)
  print({ clusterId: opts.cluster, clusters: clusters.length,
    splits: clusters.filter((c) => c.humanSplit).map((c) => c.humanSplit) })
  return doc
}

// ---------------- PR 6C：缺陷生命周期 ----------------

function defectOf(ledger, defectId) {
  const defect = (ledger.defects || []).find((d) => d.defectId === defectId)
  if (!defect) throw new Error(`缺陷不存在：${defectId}`)
  return defect
}

function openCommand(opts) {
  require(opts, ['task', 'cluster', 'role', 'note'])
  const dir = taskDirectory(opts.task)
  const clustersFile = path.join(dir, 'failure-clusters.json')
  if (!fs.existsSync(clustersFile)) throw new Error('没有 failure-clusters.json，请先运行 triage:run')
  const cluster = (read(clustersFile).clusters || []).find((c) => c.clusterId === opts.cluster)
  if (!cluster) throw new Error(`聚类不存在：${opts.cluster}`)
  const triage = loadTriage(dir)
  const ids = new Set(cluster.failureIds || [])
  const failures = triage ? triage.failures.filter((f) => ids.has(f.failureId)) : []
  const ledger = loadLedger()
  const { defect, created } = openDefect({ ledger, cluster, failures, role: opts.role, note: opts.note,
    severity: opts.severity || 'P1', priority: opts.priority || 'P1', owner: opts.owner || '' })
  if (created) saveLedger(ledger)
  print({ defectId: defect.defectId, created, status: defect.status, priority: defect.priority,
    note: created ? '开单需人工确认，AI 不会自动置为 CONFIRMED' : '该指纹已有缺陷，按跨批次关联复用' })
  return defect
}

function transitionCommand(opts) {
  require(opts, ['defect', 'to', 'role', 'note'])
  const ledger = loadLedger()
  const approval = opts['approval-role'] || opts['approval-reason']
    ? { role: opts['approval-role'] || '', reason: opts['approval-reason'] || '' } : null
  const defect = transitionDefect({ ledger, defectId: opts.defect, to: opts.to, role: opts.role,
    note: opts.note, runId: opts.run || '', approval })
  saveLedger(ledger)
  print({ defectId: defect.defectId, status: defect.status, history: defect.history.at(-1),
    note: 'CLOSED 只能由 defect:verify 通过实际验证产生' })
  return defect
}

/**
 * C4：修复涉及公共资产时联动第五阶段回归计划。
 * 复用 buildRegressionPlan / writeRegressionArtifacts，产出仍是「待审批」的正式回归计划，
 * 审批走 regression:review，执行走 qa:continue --regression；这里不启动测试、不建第二套入口。
 */
function fixRegressionPlan({ defect, shared, taskDir = '' }) {
  const storeFile = path.join(assetsRoot(), 'asset-status.json')
  const stored = fs.existsSync(storeFile) ? read(storeFile) : null
  // loadTaskAssets 支持传任务目录绝对路径；不传则按 taskDirOf 的模块级 TASKS_ROOT 解析，
  // 两者在 CI 里设置 QA_TASK_ROOT 时可能不同步，这里统一用 taskDirectory 的结果。
  const cases = taskDir ? loadTaskAssets(taskDir).cases : []
  const assetStore = stored?.assets ? stored : { assets: Object.fromEntries(
    cases.map((c) => [`testCase:${c.id}`, { status: 'ACTIVE', reason: '修复验证场景：用例集直接标记 ACTIVE' }])) }
  const changeManifest = { changeId: `FIX-${defect.defectId}`, from: { versionId: '' },
    to: { versionId: '' }, changes: [] }
  const graph = { versionId: '', nodes: [], edges: [], broken: [] }
  const plan = buildRegressionPlan({ changeManifest, graph, assetStore, cases,
    task: { id: taskDir ? path.basename(taskDir) : '', tableHash: '' }, sharedChanges: shared })
  const written = writeRegressionArtifacts({ plan, report: buildPlanReport(plan) })
  return { planId: plan.planId, approval: plan.approval, selectedCaseIds: plan.selectedCaseIds,
    incomplete: plan.incomplete, incompleteReasons: plan.incompleteReasons, files: written,
    executionEntry: 'regression:review 审批后，用 qa:continue --task <任务> --regression <计划编号> 执行' }
}

function verifyPlanCommand(opts) {
  require(opts, ['defect'])
  const ledger = loadLedger()
  const defect = defectOf(ledger, opts.defect)
  const taskDir = opts.task ? taskDirectory(opts.task) : ''
  const assets = taskDir ? loadTaskAssets(taskDir) : { cases: [], task: {} }
  const plan = buildVerificationPlan({ defect, cases: assets.cases })
  let regression = null
  if (opts.shared) {
    const sharedFile = path.resolve(opts.shared)
    if (!fs.existsSync(sharedFile)) throw new Error(`共享变更文件不存在：${sharedFile}`)
    regression = fixRegressionPlan({ defect, shared: read(sharedFile), taskDir })
    plan.regressionPlanId = regression.planId
    plan.regressionExecutionEntry = regression.executionEntry
  }
  const outDir = path.join(qualityRoot(), 'verification')
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, `${defect.defectId}.json`)
  write(file, { ...plan, defectStatus: defect.status, sharedChangesFile: opts.shared || '' })
  print({ defectId: defect.defectId, status: defect.status, planFile: file,
    originalCaseIds: plan.originalCaseIds, relatedCaseIds: plan.relatedCaseIds,
    rules: plan.rules, regression,
    note: '验证必须执行原始失败用例与关联回归用例，并检查证据、人工确认；不能修改原始测试预期' })
  return plan
}

function verifyCommandC(opts) {
  require(opts, ['defect', 'run', 'role', 'note'])
  const ledger = loadLedger()
  const defect = defectOf(ledger, opts.defect)
  let results = null
  const resultsFile = opts.results || (opts.task
    ? path.join(taskDirectory(opts.task), runDirOf(taskDirectory(opts.task), read(path.join(taskDirectory(opts.task), 'task.json')), opts.run), 'normalized-results.json')
    : '')
  if (resultsFile && fs.existsSync(resultsFile)) results = read(resultsFile)
  if (!results) throw new Error('缺少验证执行结果：传 --results <normalized-results.json> 或 --task <任务> --run <批次>')
  let plan = null
  const planFile = opts.plan || path.join(qualityRoot(), 'verification', `${defect.defectId}.json`)
  if (fs.existsSync(planFile)) plan = read(planFile)
  let evidenceComplete = false
  if (opts['evidence-complete'] !== undefined) evidenceComplete = String(opts['evidence-complete']) === 'true'
  else if (opts.task) {
    const dir = taskDirectory(opts.task)
    const runDir = runDirOf(dir, read(path.join(dir, 'task.json')), opts.run)
    evidenceComplete = verifyRunManifest({ dir, runDir }).evidenceComplete
  } else {
    throw new Error('无法核验执行证据：请传 --task <任务> 或显式 --evidence-complete true|false（后者必须人工负责）')
  }
  const { record, verdict } = recordVerification({ ledger, defectId: opts.defect, plan, runId: opts.run,
    results, evidenceComplete, human: { role: opts.role, decision: 'confirmed', note: opts.note } })
  saveLedger(ledger)
  print({ defectId: defect.defectId, verdict, status: ledger.defects.find((d) => d.defectId === opts.defect).status,
    evidenceComplete, requiredCaseIds: record.requiredCaseIds, notRunCaseIds: record.notRunCaseIds,
    failedCaseIds: record.failedCaseIds, problems: record.problems,
    note: verdict === 'REOPENED' ? '验证未通过，缺陷已自动重新打开' : '验证通过且人工确认，缺陷已关闭' })
  return record
}

function reopenCommand(opts) {
  if (!opts.task) throw new Error('请传 --task <任务编号>（从归因报告读取再现的失败指纹）')
  const dir = taskDirectory(opts.task)
  const triage = loadTriage(dir)
  if (!triage) throw new Error('没有 failure-triage.json，请先运行 triage:run')
  const ledger = loadLedger()
  const reopened = reopenOnReappearance({ ledger, failures: triage.failures })
  if (reopened.length) saveLedger(ledger)
  print({ task: triage.taskId, scannedFailures: triage.failures.length,
    reopened, filtered: opts.defect ? reopened.includes(opts.defect) : null,
    note: '已关闭/已声明修复的缺陷再次出现时自动 REOPENED；单次失败不会被删除' })
  return reopened
}

function waiverCommand(opts) {
  require(opts, ['defect', 'role', 'note'])
  const ledger = loadLedger()
  const waiver = addWaiver({ ledger, defectId: opts.defect, role: opts.role,
    reason: opts.note, runId: opts.run || '' })
  saveLedger(ledger)
  print({ waiver, note: '人工豁免必须有理由与审批角色；P1 豁免不等于修复结论，发布门禁仍要求明确审批' })
  return waiver
}

function listCommand(opts) {
  const ledger = loadLedger()
  const out = { generatedAt: ledger.generatedAt, total: (ledger.defects || []).length,
    unresolved: unresolvedDefects(ledger).length, waivers: (ledger.waivers || []).length,
    defects: (ledger.defects || []).map((d) => ({ defectId: d.defectId, title: d.title,
      status: d.status, priority: d.priority, firstSeenRun: d.firstSeenRun, lastSeenRun: d.lastSeenRun,
      occurrenceCount: d.occurrenceCount, verificationRuns: (d.verificationRuns || []).length })) }
  print(out)
  return out
}

function reportCommand(opts) {
  const dir = qualityRoot()
  const ledger = loadLedger()
  const triage = opts.task ? loadTriage(taskDirectory(opts.task)) : null
  let runs = []
  let runChecks = []
  let models = []
  let taskDoc = null
  if (opts.task) {
    const taskDir = taskDirectory(opts.task)
    taskDoc = read(path.join(taskDir, 'task.json'))
    models = loadTaskAssets(taskDir).cases
    runs = (taskDoc.runs || []).map((r) => {
      const runDir = r.runDir || `runs/${r.runId}`
      const results = fs.existsSync(path.join(taskDir, runDir, 'normalized-results.json'))
        ? read(path.join(taskDir, runDir, 'normalized-results.json')) : {}
      const manifest = fs.existsSync(path.join(taskDir, runDir, RUN_MANIFEST_FILE))
        ? read(path.join(taskDir, runDir, RUN_MANIFEST_FILE)) : {}
      return { runId: r.runId, results, manifest, task: taskDoc }
    })
    runChecks = runs.map(({ runId }) => {
      const runDir = runDirOf(taskDir, taskDoc, runId)
      const result = verifyRunManifest({ dir: taskDir, runDir, task: taskDoc })
      return { runId, ok: result.ok, evidenceComplete: result.evidenceComplete, problems: result.problems }
    })
  }
  if (opts['run-checks']) {
    const file = path.resolve(opts['run-checks'])
    if (!fs.existsSync(file)) throw new Error(`批次校验文件不存在：${file}`)
    const parsed = read(file)
    runChecks = Array.isArray(parsed) ? parsed : (parsed.runChecks || [])
  }
  const { report, files } = writeQualityArtifacts({ qualityDir: opts['out-dir'] || dir,
    ledger, writeLedger: true, triage, runs, runChecks, models, task: taskDoc })
  print({ generatedAt: report.generatedAt, summary: report.summary,
    files, metrics: report.metrics.length, traceability: report.traceability.length,
    note: '报告只展示事实；发布结论以 release-gate.mjs --task/--quality-file 的 evaluateGate 为准' })
  return report
}

/**
 * 把 failure-triage.json 的分类写进 attribution，不改 result / mismatch。
 *
 * 只允许八类失败分类；同一个分类重复执行不刷新 updatedAt、不追加 history，
 * 保证 triage:apply 可以安全地重复运行。
 */
export const ATTRIBUTION_VERSION = '1'

export function applyAttribution({ triage, results, existing = null, at = new Date().toISOString() } = {}) {
  if (!triage || !Array.isArray(triage.failures)) throw new Error('failure-triage.json 缺少 failures 数组')
  const doc = existing
    ? JSON.parse(JSON.stringify(existing))
    : { schemaVersion: 1, taskId: triage.taskId || '', generatedAt: at, source: 'failure-triage', version: ATTRIBUTION_VERSION, cases: {} }
  doc.cases = doc.cases || {}
  const next = results ? JSON.parse(JSON.stringify(results)) : null
  let applied = 0
  let changed = false
  let changedResults = false
  const pending = []
  for (const failure of triage.failures) {
    const caseId = String(failure?.caseId || '').trim()
    const classification = String(failure?.classification || failure?.aiClassification || '').trim()
    if (!classification) { if (caseId) pending.push(caseId); continue }
    if (!FAILURE_CLASSES[classification]) throw new Error(`失败 ${failure.failureId || caseId} 的分类不合法：${classification}`)
    if (!caseId) continue
    const current = doc.cases[caseId]
    const entry = current && current.classification === classification && current.source === 'failure-triage'
      ? current
      : { caseId, status: 'CLASSIFIED', classification, source: 'failure-triage', updatedAt: at,
        version: ATTRIBUTION_VERSION, failureId: failure.failureId || '',
        history: [...(current?.history || []), { classification, at, source: 'failure-triage' }].slice(-20) }
    if (entry !== current) {
      doc.cases[caseId] = entry
      applied += 1
      changed = true
    }
    const target = next?.cases?.[caseId]
    if (target && target.result === 'FAIL') {
      const attribution = { status: entry.status, classification: entry.classification,
        source: entry.source, updatedAt: entry.updatedAt, version: entry.version }
      if (JSON.stringify(target.attribution) !== JSON.stringify(attribution)) {
        target.attribution = attribution
        changedResults = true
      }
    }
  }
  doc.generatedAt = changed ? at : (doc.generatedAt || at)
  return { attribution: doc, results: next, applied, changed: changed || changedResults, resultsChanged: changedResults, pending }
}

/**
 * 归因后的第二次 Excel 回填。复用 U6 已有的 backfill_xlsx.py，不写第二套工作表逻辑。
 * 审批哈希不一致时拒绝回写（结果已保留，恢复定义或重新审核后重跑 triage:apply 即可）。
 */
export function backfillAfterAttribution({ dir, runDir, runId }) {
  const source = path.join(dir, 'review.xlsx')
  const snapshot = path.join(dir, 'approved.xlsx')
  if (!fs.existsSync(source)) return { ok: false, skipped: true, reason: '没有 review.xlsx，跳过回填' }
  if (!fs.existsSync(snapshot)) return { ok: false, skipped: true, reason: '没有 approved.xlsx，无法确认审核定义未变化' }
  try {
    const expected = definitionHash(snapshot)
    if (definitionHash(source) !== expected) {
      return { ok: false, reason: '审核原表定义已发生变化，拒绝回写；归因已保存到 attribution.json 与 normalized-results.json' }
    }
    const readiness = path.join(dir, 'data-readiness.json')
    const code = runPython('scripts/case-table/backfill_xlsx.py', ['--xlsx', source,
      '--results', path.join(runDir, 'normalized-results.json'), '--run', runId,
      '--snapshot', snapshot, '--expected-definition', expected,
      ...(fs.existsSync(readiness) ? ['--data-readiness', readiness] : [])])
    return code === 0 ? { ok: true } : { ok: false, code, reason: `backfill_xlsx.py 退出码 ${code}` }
  } catch (error) { return { ok: false, reason: error.message } }
}

function attributionCommand(opts) {
  if (!opts.task) throw new Error('请传 --task <任务编号>')
  const dir = taskDirectory(opts.task)
  const task = read(path.join(dir, 'task.json'))
  const triage = loadTriage(dir)
  if (!triage) throw new Error('缺少 failure-triage.json，请先运行 triage:run')
  const runDir = runDirOf(dir, task, opts.run)
  const resultsFile = path.join(dir, runDir, 'normalized-results.json')
  if (!fs.existsSync(resultsFile)) throw new Error(`缺少批次结果：${runDir}/normalized-results.json`)
  const runId = (task.runs || []).find((r) => (r.runDir || `runs/${r.runId}`) === runDir)?.runId || ''
  const attrFile = path.join(dir, 'attribution.json')
  const outcome = applyAttribution({ triage, results: read(resultsFile),
    existing: fs.existsSync(attrFile) ? read(attrFile) : null })
  write(attrFile, outcome.attribution)
  if (outcome.resultsChanged) write(resultsFile, outcome.results)
  // 只改归因字段后，原表「执行结果」列仍会显示待归因；必须触发第二次回填才算闭环。
  const backfill = backfillAfterAttribution({ dir, runDir, runId })
  if (!backfill.ok && !backfill.skipped) process.exitCode = 1
  print({ task: task.id, runId, applied: outcome.applied, pending: outcome.pending.length,
    file: path.join(dir, 'attribution.json'), backfill,
    note: '只写归因；result 与 mismatch 保持原样，可重复执行；回填失败不影响已保存的归因' })
  return { ...outcome, backfill }
}

export function main(argv = process.argv.slice(2)) {
  const opts = parse(argv)
  if (!COMMANDS.includes(opts.command)) throw new Error(`未知命令 ${opts.command}`)
  if (opts.command === 'help') {
    console.log([
      '6A: run:verify / run:status',
      '6B: triage:run / triage:review / triage:split / triage:apply',
      '6C: defect:open / defect:transition / defect:verify-plan / defect:verify /',
      '    defect:reopen / defect:waiver / defect:list / quality:report',
      '—— 详见文件头注释'
    ].join('\n'))
    return null
  }
  const handlers = {
    'run:verify': verifyCommand, 'run:status': verifyCommand,
    'triage:run': triageCommand, 'triage:review': reviewCommand, 'triage:split': splitCommand,
    'triage:apply': attributionCommand,
    'defect:open': openCommand, 'defect:transition': transitionCommand,
    'defect:verify-plan': verifyPlanCommand, 'defect:verify': verifyCommandC,
    'defect:reopen': reopenCommand, 'defect:waiver': waiverCommand,
    'defect:list': listCommand, 'quality:report': reportCommand
  }
  return handlers[opts.command](opts)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main() } catch (error) { console.error(`质量校验失败：${error.message}`); process.exitCode = 1 }
}
