/**
 * PR 6A：执行批次可信度与证据快照。
 *
 * 设计口径：
 *   - 清单里的每个字段都有来源；取不到就写 null + 进 incomplete，绝不编造。
 *   - 证据不是「记一个路径」，而是每个文件记 SHA-256 / 大小 / 类型 / 生成时间，并在校验时实检。
 *   - 已归档批次不允许覆盖；清单自身与证据清单都有哈希，改动任意一处都能发现。
 *   - 环境指纹只由非敏感键与代码指纹组成，密码/Token/Cookie 永不进入清单。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, write, digest } from './model.mjs'
import { regressionsRoot } from './requirement-versions.mjs'
import { assertPlanExecutable, loadRegressionPlan } from './regression-planner.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const text = (value) => String(value ?? '').trim()
export const RUN_MANIFEST_FILE = 'run-manifest.json'
export const EVIDENCE_MANIFEST_FILE = 'evidence-manifest.json'
export const RUN_MANIFEST_VERSION = 1

/** 明确禁止进入环境指纹/清单的键：即使有人往 env 里塞了，也不会被采集。 */
const SECRET_KEY = /(KEY|TOKEN|SECRET|PASSWORD|COOKIE|CREDENTIAL|AUTH|SESSION|PRIVATE)/i
/** 指纹只采纳这份白名单，剩余键一律忽略（包括未来新增的敏感变量）。 */
const FINGERPRINT_KEYS = ['BASE_URL', 'BASE_URL_180', 'BASE_URL_181', 'APP_VERSION', 'APPLICATION_VERSION',
  'QA_AI_MODEL', 'QA_AI_PROVIDER', 'QA_AI_API', 'QA_AI_MODEL_PLANNER', 'QA_AI_MODEL_GENERATOR', 'QA_AI_MODEL_EXECUTOR',
  'QA_AI_MODEL_REVIEWER', 'QA_AI_MODEL_VISION', 'PW_PROFILE', 'PW_STATIC', 'QA_EXEC_WORKERS',
  'QA_BROWSER_VERSION', 'ALLOW_WRITE', 'QA_TEST_ENVIRONMENT', 'QA_AGENT_ALLOWED_ORIGINS', 'QA_AGENT_READ_POST_PATHS',
  'QA_AGENT_MAX_WRITE_REQUESTS', 'QA_AGENT_WRITE_PATHS', 'QA_AGENT_POLICY', 'QA_VISION_LIVE', 'QA_VISION_MODEL', 'NODE_ENV', 'CI', 'QA_REQUIREMENT_INDEX']

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')
const stamp = () => new Date().toISOString()

function gitHead() {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', windowsHide: true })
  return r.status === 0 ? text(r.stdout) : ''
}

function playwrightVersion() {
  try {
    const pkg = path.join(ROOT, 'node_modules', '@playwright', 'test', 'package.json')
    return fs.existsSync(pkg) ? String(JSON.parse(fs.readFileSync(pkg, 'utf8')).version || '') : ''
  } catch { return '' }
}

/**
 * 采集运行时元数据（非敏感）。
 * @param {object} env 实际执行环境（不会被写进任何文件）
 */
export function collectRuntimeMetadata(env = {}) {
  const safe = {}
  for (const key of FINGERPRINT_KEYS) {
    if (SECRET_KEY.test(key)) continue
    if (env[key] === undefined || env[key] === null) continue
    safe[key] = String(env[key]).slice(0, 240)
  }
  const sourceCommit = text(env.SOURCE_COMMIT) || gitHead()
  return {
    applicationVersion: text(env.APP_VERSION || env.APPLICATION_VERSION),
    sourceCommit,
    browserVersion: text(env.QA_BROWSER_VERSION),
    playwrightVersion: playwrightVersion(),
    nodeVersion: process.version,
    operatingSystem: `${process.platform} ${process.arch} ${os.release()}`,
    fingerprintInputs: Object.keys(safe).sort(),
    // 指纹额外绑定代码版本，改代码后必然不同。
    _safe: safe,
    _sourceCommit: sourceCommit
  }
}

/** 环境指纹：白名单环境变量 + 代码提交 + 审批绑定的运行时哈希。 */
export function environmentFingerprint(metadata = {}, runtimeHash = '') {
  return digest({ env: metadata._safe || {}, sourceCommit: metadata._sourceCommit || '', runtimeHash: text(runtimeHash) })
}

function publicMetadata(metadata) {
  const { _safe, _sourceCommit, ...rest } = metadata
  return rest
}

/** 文件类型：按扩展名 + 名称特征，供证据清单按类别核对。 */
export function evidenceCategory(relativePath, name = path.basename(relativePath)) {
  const p = relativePath.replaceAll('\\', '/').toLowerCase()
  const n = name.toLowerCase()
  if (n === 'results.json') return 'results'
  if (n === 'normalized-results.json') return 'normalized-results'
  if (n === 'traceability.json') return 'traceability'
  if (n === 'regression-mismatch.json') return 'regression-mismatch'
  if (/regression-plan|plan-snapshot/.test(n)) return 'regression-plan-snapshot'
  if (/\.zip$/.test(n) && /trace/.test(n)) return 'playwright-trace'
  if (/trace/.test(n)) return 'playwright-trace'
  if (/99-failure|failure|失败/.test(n)) return 'failure-evidence'
  if (/\.png$|\.jpe?g$|\.webp$|screenshot/.test(n)) return 'screenshot'
  if (/console/.test(n)) return 'console-logs'
  if (/network|\.har$/.test(n)) return 'network-logs'
  return /\.(json|jsonl|log|txt|md|xlsx|xml|html|zip|png|jpe?g|webp)$/.test(n) ? 'other' : 'other'
}

/** 证据清单必须的类别；失败/回归绑定时才追加条件类别。 */
export function requiredEvidenceCategories({ hasFailures = false, regressionPlanId = '' } = {}) {
  const base = ['results', 'normalized-results', 'traceability', 'screenshot', 'console-logs', 'network-logs', 'playwright-trace']
  return [...base, ...(hasFailures ? ['failure-evidence'] : []),
    ...(regressionPlanId ? ['regression-plan-snapshot'] : [])]
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(abs))
    else if (entry.isFile()) out.push(abs)
  }
  return out
}

/**
 * 生成证据条目。相对路径以任务目录为基准（不是 run 目录），避免换机器后路径失效。
 * 只记录真实存在的文件；目录被清理后校验阶段会发现缺失。
 */
export function buildEvidenceEntries({ taskDir, runDir, extraFiles = [] } = {}) {
  const files = [...new Set([...walkFiles(runDir), ...extraFiles])].filter((file) => fs.existsSync(file))
  return files.sort().map((file) => {
    const stat = fs.statSync(file)
    const relativePath = path.relative(taskDir, file).replaceAll('\\', '/')
    return {
      relativePath,
      sha256: sha256(fs.readFileSync(file)),
      size: stat.size,
      type: path.extname(file).toLowerCase().replace(/^\./, '') || 'bin',
      category: evidenceCategory(relativePath),
      generatedAt: stat.mtime.toISOString()
    }
  }).filter((entry) => ![RUN_MANIFEST_FILE, EVIDENCE_MANIFEST_FILE].includes(path.basename(entry.relativePath)))
}

/** 回归计划快照：把批准过的计划复制进批次目录，作为当时口径的物证。 */
export function copyRegressionPlanSnapshot({ taskDir, runDir, planId }) {
  if (!planId) return ''
  const source = path.join(regressionsRoot(), planId, 'regression-plan.json')
  if (!fs.existsSync(source)) return ''
  const target = path.join(runDir, 'regression-plan-snapshot.json')
  if (!fs.existsSync(target)) fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL)
  return path.relative(taskDir, target).replaceAll('\\', '/')
}

function listOf(value) {
  if (Array.isArray(value)) return value.map(text).filter(Boolean).sort()
  if (value && typeof value === 'object') return Object.keys(value).sort()
  return []
}

/**
 * 计划一致性（A3）：回答「为什么跑这些」「是否与批准计划一致」「有没有计划外/少跑」。
 */
export function planConsistency({ selectedCaseIds = [], excludedCaseIds = [], executedCaseIds = [], plan = null } = {}) {
  const selected = new Set(selectedCaseIds), executed = new Set(executedCaseIds), excluded = new Set(excludedCaseIds)
  const planSelected = plan ? new Set(listOf(plan.selectedCaseIds)) : null
  const planExcluded = plan ? new Set(listOf(plan.excludedCaseIds)) : null
  return {
    hasApprovedPlan: Boolean(plan && plan.approval?.status === 'approved'),
    planSelectedMatchesExecutionSet: planSelected ? [...selected].every((id) => planSelected.has(id))
      && [...planSelected].every((id) => selected.has(id)) : null,
    unexpectedCaseIds: [...executed].filter((id) => !selected.has(id)).sort(),
    notRunCaseIds: [...selected].filter((id) => !executed.has(id)).sort(),
    excludedButExecuted: [...executed].filter((id) => (planExcluded || excluded).has(id)).sort(),
    planApprovalRevision: plan?.approval?.revision ?? null
  }
}

/**
 * 组装执行清单（纯函数，不写文件）。
 */
export function buildRunManifest({ task = {}, dir, run = {}, runtimeMetadata = {}, cases = [],
  selectedCaseIds, excludedCaseIds, plan = null, startedAt = '', completedAt = '' } = {}) {
  const results = run.results || {}
  const byCase = results.cases || {}
  const executed = [...new Set([
    ...Object.entries(byCase).filter(([, item]) => ['PASS', 'FAIL', 'SKIP', 'INCONCLUSIVE'].includes(item?.result)).map(([id]) => id),
    ...listOf(results.scope?.caseIds).filter((id) => byCase[id] && ['PASS', 'FAIL', 'SKIP', 'INCONCLUSIVE'].includes(byCase[id].result))
  ])].sort()
  const selected = (selectedCaseIds || listOf(results.scope?.caseIds) || cases.map((c) => c.id)).map(text).filter(Boolean).sort()
  const excluded = (excludedCaseIds || []).map(text).filter(Boolean).sort()
  const meta = publicMetadata(runtimeMetadata)
  const planId = text(task.regression?.planId)
  const hasFailures = Object.values(byCase).some((item) => item?.result === 'FAIL')
  const consistency = planConsistency({ selectedCaseIds: selected, excludedCaseIds: excluded, executedCaseIds: executed, plan })
  const evidenceProblems = (results.errors || []).map((e) => `执行完整性：${text(e).slice(0, 200)}`)

  const fields = {
    runId: text(run.runId),
    taskId: text(task.id),
    requirementVersion: text(task.version),
    changeId: text(task.changeId || (plan?.changeId ?? '')),
    regressionPlanId: planId,
    approvalRevision: task.approval?.revision ?? null,
    testTableHash: text(task.approval?.tableHash),
    runtimeHash: text(task.approval?.runtimeHash),
    selectedCaseIds: selected,
    excludedCaseIds: excluded,
    executedCaseIds: executed,
    applicationVersion: text(meta.applicationVersion),
    sourceCommit: text(meta.sourceCommit),
    browserVersion: text(meta.browserVersion),
    playwrightVersion: text(meta.playwrightVersion),
    nodeVersion: text(meta.nodeVersion),
    operatingSystem: text(meta.operatingSystem),
    environmentFingerprint: environmentFingerprint(runtimeMetadata, task.approval?.runtimeHash),
    testDataReferences: (Array.isArray(results.preflight?.checked) ? results.preflight.checked : cases.map((c) => ({caseId: c.id}))).map((item) => ({
      name: text(item?.caseId || item?.name || item?.id || item), source: 'preflight.checked'
    })),
    preflightResult: results.preflight || null,
    startedAt: text(startedAt || run.startedAt),
    completedAt: text(completedAt || run.completedAt)
  }
  // 取不到就显式标记，不用空字符串冒充「已取得」。
  const scalarRequired = ['runId', 'taskId', 'requirementVersion', 'applicationVersion',
    'sourceCommit', 'browserVersion', 'playwrightVersion', 'nodeVersion', 'operatingSystem',
    'testTableHash', 'runtimeHash', 'approvalRevision', 'startedAt', 'completedAt']
  const incomplete = scalarRequired.filter((key) => fields[key] === null || fields[key] === '' || fields[key] === undefined)
  if (!fields.testDataReferences.length) incomplete.push('testDataReferences')
  if (results.preflight == null) incomplete.push('preflightResult')
  // 「不适用」与「取不到」必须分开：全量批准执行本来就没有变更记录与回归计划，
  // 把这类结构性缺省记成 incomplete 会让每个正常批次都变成「证据不完整」，反而失去判别力。
  const notApplicable = []
  if (!planId) notApplicable.push('regressionPlanId（本次为批准用例表全量执行，无回归计划）')
  if (!fields.changeId) {
    if (planId) incomplete.push('changeId')
    else notApplicable.push('changeId（本次无需求变更记录）')
  }
  if (planId && !plan?.approval) incomplete.push('approvalPlanSnapshot')

  const evidenceComplete = !evidenceProblems.length && !incomplete.includes('results')
  const executionStatus = evidenceProblems.length || incomplete.length ? 'INCOMPLETE'
    : hasFailures ? 'COMPLETED_WITH_FAILURES' : Object.values(byCase).some((item) => ['INCONCLUSIVE', 'BLOCKED', 'NOT_RUN', 'SKIP'].includes(item?.result)) ? 'COMPLETED_WITH_GAPS' : 'COMPLETED'

  return {
    schemaVersion: RUN_MANIFEST_VERSION,
    ...fields,
    incomplete: [...new Set(incomplete)],
    incompleteReasons: [...new Set(incomplete)].map((field) => `${field} 无法取得或未被提供，未编造取值`),
    notApplicable,
    metadataSources: {
      requirementVersion: 'task.version', changeId: plan?.changeId ? 'regression-plan.changeId' : 'task.changeId',
      regressionPlanId: 'task.regression.planId / 回归计划快照',
      approvalRevision: 'task.approval.revision', testTableHash: 'task.approval.tableHash',
      runtimeHash: 'task.approval.runtimeHash（审批绑定的执行代码指纹）',
      sourceCommit: 'git rev-parse HEAD / SOURCE_COMMIT',
      environmentFingerprint: `白名单环境变量（${(meta.fingerprintInputs || []).join('、')}）+ sourceCommit + runtimeHash`,
      selectedCaseIds: 'executeTask 的 cases 参数 / approved 用例表 / 批准回归计划',
      executedCaseIds: 'normalized-results.json 中 PASS/FAIL/SKIP/INCONCLUSIVE 的编号'
    },
    linkage: {
      chain: '需求版本 → 变更记录 → 影响图 → 回归计划 → 审批记录 → 执行批次 → 实际结果',
      requirementVersion: fields.requirementVersion,
      changeId: fields.changeId,
      impactGraph: plan ? `docs/requirement-governance/changes/${fields.changeId}/impact-graph.json` : null,
      regressionPlanId: planId,
      approvalRevision: fields.approvalRevision,
      runId: fields.runId,
      results: `${run.runDir || `runs/${fields.runId}`}/normalized-results.json`,
      reason: planId ? `按已批准回归计划 ${planId} 执行（${plan?.scopeLabel || '局部回归'}）`
        : '按已批准用例表全量执行',
      ...consistency
    },
    evidence: {
      manifestFile: EVIDENCE_MANIFEST_FILE,
      requiredCategories: requiredEvidenceCategories({ hasFailures, regressionPlanId: planId }),
      executionProblems: evidenceProblems
    },
    executionStatus,
    generatedAt: stamp()
  }
}

/** 已归档批次不可被覆盖：清单存在即拒绝重写。 */
export function assertArchiveWritable(runDir) {
  const target = path.join(runDir, RUN_MANIFEST_FILE)
  if (fs.existsSync(target)) throw new Error(`历史批次已归档，拒绝覆盖：${target}`)
  return target
}

/**
 * 执行完成后生成最终清单 + 证据清单。
 * 不因证据缺失抛错：缺失本身要如实写进 incomplete，由发布门禁拒绝。
 */
export function finalizeRunManifest({ task, dir, run, cases = [], runtimeMetadata = {},
  selectedCaseIds, excludedCaseIds, plan = null } = {}) {
  const runDir = path.join(dir, run.runDir || `runs/${run.runId}`)
  const target = assertArchiveWritable(runDir)
  let snapshot = ''
  try { snapshot = copyRegressionPlanSnapshot({ taskDir: dir, runDir, planId: text(task.regression?.planId) }) }
  catch (error) { /* 快照失败会在证据类别核对里体现，不伪造文件 */ }
  const entries = buildEvidenceEntries({ taskDir: dir, runDir })
  const evidenceManifest = {
    schemaVersion: 1, runId: text(run.runId), generatedAt: stamp(),
    baseDir: path.relative(dir, runDir).replaceAll('\\', '/'), entries,
    ...(snapshot ? { regressionPlanSnapshot: snapshot } : {})
  }
  const manifest = buildRunManifest({ task, dir, run, runtimeMetadata, cases,
    selectedCaseIds, excludedCaseIds, plan, startedAt: run.startedAt, completedAt: run.completedAt })
  const evidenceFile = path.join(runDir, EVIDENCE_MANIFEST_FILE)
  fs.writeFileSync(evidenceFile, `${JSON.stringify(evidenceManifest, null, 2)}\n`, 'utf8')
  const evidenceManifestHash = sha256(fs.readFileSync(evidenceFile))
  const payload = { ...manifest, evidence: { ...manifest.evidence, entries: entries.length,
    evidenceManifestHash, ...(snapshot ? { regressionPlanSnapshot: snapshot } : {}) } }
  const manifestHash = digest(payload)
  const final = { ...payload, manifestHash }
  fs.writeFileSync(target, `${JSON.stringify(final, null, 2)}\n`, 'utf8')
  return { manifest: final, evidence: evidenceManifest, path: path.relative(dir, target).replaceAll('\\', '/') }
}

/**
 * 清单校验（A4）：清单自哈希、证据清单哈希、逐文件实检、类别核对、计划一致性。
 * 返回结构化结论，不退出进程、不修改任何文件。
 */
export function verifyRunManifest({ dir, runDir, task = null, requireApprovedPlan = false } = {}) {
  const base = path.resolve(dir, runDir || '')
  const manifestFile = path.join(base, RUN_MANIFEST_FILE)
  const problems = []
  if (!fs.existsSync(manifestFile)) return { ok: false, problems: [`执行清单不存在：${runDir}/${RUN_MANIFEST_FILE}`],
    evidenceComplete: false, incomplete: [RUN_MANIFEST_FILE], categories: {}, checks: {} }
  const manifest = read(manifestFile)
  const { manifestHash, ...unsigned } = manifest
  const recomputed = digest(unsigned)
  if (!manifestHash || manifestHash !== recomputed) problems.push('执行清单自哈希不一致：清单内容被修改')
  const evidenceFile = path.join(base, EVIDENCE_MANIFEST_FILE)
  let evidence = null
  if (!fs.existsSync(evidenceFile)) problems.push('证据清单不存在')
  else {
    evidence = read(evidenceFile)
    if (sha256(fs.readFileSync(evidenceFile)) !== manifest.evidence?.evidenceManifestHash) {
      problems.push('证据清单哈希不一致：证据清单被修改')
    }
  }
  const entries = evidence?.entries || []
  const missing = [], hashMismatch = [], invalidPaths = []
  const categories = new Set()
  for (const entry of entries) {
    const rel = text(entry.relativePath)
    if (!rel || path.isAbsolute(rel) || rel.split('/').includes('..')) { invalidPaths.push(rel); continue }
    const file = path.join(dir, rel)
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { missing.push(rel); continue }
    categories.add(text(entry.category))
    if (sha256(fs.readFileSync(file)) !== entry.sha256) hashMismatch.push(rel)
  }
  if (missing.length) problems.push(`证据文件丢失 ${missing.length} 个：${missing.slice(0, 3).join('、')}`)
  if (hashMismatch.length) problems.push(`证据文件哈希不一致 ${hashMismatch.length} 个：${hashMismatch.slice(0, 3).join('、')}`)
  if (invalidPaths.length) problems.push(`引用路径失效 ${invalidPaths.length} 个：${invalidPaths.slice(0, 3).join('、')}`)
  const required = manifest.evidence?.requiredCategories || []
  const missingCategories = required.filter((category) => !categories.has(category))
  if (missingCategories.length) problems.push(`证据类别不完整：缺少 ${missingCategories.join('、')}`)
  for (const item of manifest.evidence?.executionProblems || []) problems.push(item)
  if (manifest.incomplete?.length) problems.push(`清单标为 incomplete：${manifest.incomplete.join('、')}`)

  // 计划一致性：优先用清单自带的联动结论，再与磁盘上的批准计划交叉核对。
  let plan = null
  if (manifest.regressionPlanId) {
    try { plan = loadRegressionPlan(manifest.regressionPlanId) } catch (error) { problems.push(`回归计划不可读：${error.message}`) }
    if (plan) {
      try { assertPlanExecutable(plan, { task }) } catch (error) { problems.push(`回归计划审批失效：${error.message}`) }
      if (requireApprovedPlan && plan.approval?.status !== 'approved') problems.push('回归计划未获批准')
      const revision = plan.approval?.revision ?? null
      if (revision !== manifest.approvalRevision && manifest.linkage?.hasApprovedPlan) {
        problems.push(`审批版本不一致：清单 ${manifest.approvalRevision}，计划 ${revision}`)
      }
    }
  }
  const linkage = manifest.linkage || {}
  if (linkage.unexpectedCaseIds?.length) problems.push(`存在计划外执行 ${linkage.unexpectedCaseIds.length} 条：${linkage.unexpectedCaseIds.join('、')}`)
  if (linkage.notRunCaseIds?.length) problems.push(`选中用例未执行 ${linkage.notRunCaseIds.length} 条：${linkage.notRunCaseIds.join('、')}`)
  if (linkage.excludedButExecuted?.length) problems.push(`执行了排除用例：${linkage.excludedButExecuted.join('、')}`)

  const evidenceComplete = !missing.length && !hashMismatch.length && !invalidPaths.length
    && !missingCategories.length && problems.length === 0
  return {
    ok: problems.length === 0,
    problems,
    incomplete: manifest.incomplete || [],
    evidenceComplete,
    executionStatus: manifest.executionStatus,
    categories: Object.fromEntries(required.map((category) => [category, categories.has(category)])),
    checks: { entries: entries.length, missing, hashMismatch, invalidPaths, missingCategories,
      manifestHash: manifestHash === recomputed, evidenceManifestHash: Boolean(evidence)
        && sha256(fs.readFileSync(evidenceFile)) === manifest.evidence?.evidenceManifestHash }
  }
}

/** 便于 CLI/报告定位某个批次目录。 */
export function runManifestPath(dir, runDir) {
  return path.join(dir, runDir, RUN_MANIFEST_FILE)
}
