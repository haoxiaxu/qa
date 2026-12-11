/**
 * PR 6C：统一缺陷台账、修复验证、重开与需求反向追溯。
 *
 * 硬约束：
 *   - AI 不能自动关闭正式缺陷；FIXED 只是开发方声明，不能直接 CLOSED；
 *   - 状态变化必须留时间、操作者、原状态、新状态、原因与对应执行批次；
 *   - 历史不可静默覆盖：saveLedger 校验已有 history 是新内容的前缀；
 *   - 缺陷修复必须跑原始失败用例 + 关联回归用例、检查证据、人工确认；
 *   - 验证失败 / 已关闭缺陷再次出现 → REOPENED；
 *   - 不能通过修改原始测试预期来关闭缺陷（验证只接受执行证据与人工确认）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, write, digest } from './model.mjs'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const text = (value) => String(value ?? '').trim()
const stamp = () => new Date().toISOString()

export const DEFECT_STATES = Object.freeze(['NEW', 'TRIAGED', 'CONFIRMED', 'IN_PROGRESS', 'FIXED',
  'VERIFYING', 'CLOSED', 'REOPENED', 'WONT_FIX'])

/** 合法状态迁移；CLOSED 只能由 recordVerification 驱动，不放在普通迁移表里。 */
const TRANSITIONS = Object.freeze({
  NEW: ['TRIAGED', 'WONT_FIX'],
  TRIAGED: ['CONFIRMED', 'WONT_FIX', 'TRIAGED'],
  CONFIRMED: ['IN_PROGRESS', 'WONT_FIX'],
  IN_PROGRESS: ['FIXED', 'WONT_FIX'],
  FIXED: ['VERIFYING', 'IN_PROGRESS'],
  VERIFYING: ['IN_PROGRESS'],
  CLOSED: ['REOPENED'],
  REOPENED: ['IN_PROGRESS', 'WONT_FIX'],
  WONT_FIX: ['REOPENED']
})

export function qualityRoot(root) {
  return root || process.env.QA_QUALITY_ROOT || path.join(PROJECT_ROOT, 'docs', 'quality-governance')
}
export const ledgerPath = (root) => path.join(qualityRoot(root), 'defect-ledger.json')

export function emptyLedger() {
  return { schemaVersion: 1, generatedAt: stamp(), defects: [], history: [], waivers: [] }
}

/** 读取台账；不存在时返回空台账（不伪造缺陷）。 */
export function loadLedger(root) {
  const file = ledgerPath(root)
  if (!fs.existsSync(file)) return emptyLedger()
  return read(file)
}

/**
 * 保存台账：历史不可被静默覆盖。
 * 已有 history 必须是新 history 的前缀，否则说明有人删改了历史结论。
 */
export function saveLedger(ledger, root) {
  const file = ledgerPath(root)
  if (fs.existsSync(file)) {
    const existing = read(file)
    const old = existing.history || []
    const next = ledger.history || []
    if (next.length < old.length || old.some((item, i) => JSON.stringify(item) !== JSON.stringify(next[i]))) {
      throw new Error('缺陷历史被删改，拒绝保存；历史结论必须可追溯')
    }
    const oldDefects = new Map((existing.defects || []).map((d) => [d.defectId, d]))
    for (const defect of ledger.defects || []) {
      const before = oldDefects.get(defect.defectId)
      if (before && (before.status === 'CLOSED' || before.status === 'WONT_FIX')
        && defect.status !== 'REOPENED' && defect.status !== before.status) {
        throw new Error(`${defect.defectId} 已关闭/不修复，只能通过 REOPENED 重新打开`)
      }
    }
  }
  ledger.generatedAt = stamp()
  write(file, ledger)
  return file
}

function historyEntry(ledger, entry) {
  ledger.history = [...(ledger.history || []), entry]
}

/**
 * 从已确认的产品缺陷聚类开单。AI 不能自动开成 CONFIRMED：必须由人工给出 role/note。
 */
export function openDefect({ ledger, cluster, failures = [], role = '', note = '', severity = 'P1',
  priority = 'P1', owner = '', at = stamp() } = {}) {
  if (!role || !note) throw new Error('开单必须记录操作者与依据（人工确认）')
  if (!cluster?.failureFingerprint) throw new Error('缺少失败指纹，无法建立缺陷')
  const existing = (ledger.defects || []).find((d) => text(d.failureFingerprint) === cluster.failureFingerprint)
  if (existing) return { defect: existing, created: false }
  const caseIds = [...new Set((cluster.caseIds || []).concat(failures.map((f) => f.caseId)).map(text).filter(Boolean))]
  const runIds = [...new Set((cluster.runIds || []).concat(failures.map((f) => f.runId)).map(text).filter(Boolean))]
  const evidenceIds = [...new Set((cluster.evidenceIds || [])
    .concat(failures.flatMap((f) => f.evidenceIds || [])).map(text).filter(Boolean))]
  const defect = {
    defectId: `DEF-${digest(`${cluster.failureFingerprint}|${cluster.businessKey}`).slice(0, 12)}`,
    title: `产品缺陷：${(cluster.caseIds || []).join('、') || caseIds.join('、')} 断言失败`,
    description: `由失败聚类 ${cluster.clusterId} 汇总，分类 ${cluster.classification}；需人工确认产品缺陷。`,
    severity, priority, status: 'NEW',
    failureFingerprint: cluster.failureFingerprint,
    businessKey: cluster.businessKey || '',
    requirementIds: [...new Set(cluster.requirementIds || [])],
    ruleIds: [...new Set(cluster.ruleIds || [])],
    scenarioIds: [...new Set(failures.flatMap((f) => f.scenarioIds || []))],
    caseIds,
    assertionIds: [...new Set(failures.flatMap((f) => f.assertionIds || []))],
    evidenceIds,
    firstSeenRun: runIds[0] || '', lastSeenRun: runIds.at(-1) || '', occurrenceCount: runIds.length || 1,
    owner, createdAt: at, updatedAt: at,
    history: [{ at, operator: role, from: null, to: 'NEW', reason: note, runId: runIds.at(-1) || '' }],
    verificationRuns: [], clusterIds: [cluster.clusterId].filter(Boolean)
  }
  ledger.defects = [...(ledger.defects || []), defect]
  historyEntry(ledger, { at, defectId: defect.defectId, operator: role, from: null, to: 'NEW', reason: note,
    runId: runIds.at(-1) || '', action: 'open' })
  return { defect, created: true }
}

/** 状态变化：校验迁移合法性、留痕，WONT_FIX 必须带审批理由。 */
export function transitionDefect({ ledger, defectId, to, role = '', note = '', runId = '', approval = null, at = stamp() } = {}) {
  const defect = (ledger.defects || []).find((d) => d.defectId === defectId)
  if (!defect) throw new Error(`缺陷不存在：${defectId}`)
  if (!role || !note) throw new Error('状态变化必须记录操作者与原因')
  if (!DEFECT_STATES.includes(to)) throw new Error(`未知状态 ${to}`)
  if (to === 'CLOSED') throw new Error('CLOSED 只能由修复验证通过后产生，不能用状态命令直接关闭')
  if (to === 'REOPENED') throw new Error('REOPENED 只能由验证失败或缺陷再现自动产生')
  if (!(TRANSITIONS[defect.status] || []).includes(to)) {
    throw new Error(`非法状态迁移 ${defect.status} → ${to}`)
  }
  if (to === 'WONT_FIX') {
    if (!approval || !text(approval.role) || !text(approval.reason)) {
      throw new Error('WONT_FIX 必须有审批角色与审批理由')
    }
  }
  const from = defect.status
  defect.status = to
  defect.updatedAt = at
  defect.history = [...(defect.history || []), { at, operator: role, from, to, reason: note, runId,
    ...(approval ? { approval } : {}) }]
  historyEntry(ledger, { at, defectId, operator: role, from, to, reason: note, runId, action: 'transition',
    ...(approval ? { approval } : {}) })
  return defect
}

/** 反向追溯：需求 / 规则 / 场景 / 用例 / 页面变化时能找到历史关联缺陷。 */
export function traceDefects(ledger, { requirementId = '', ruleId = '', scenarioId = '', caseId = '', pageKey = '' } = {}) {
  return (ledger.defects || []).filter((defect) => {
    if (requirementId && (defect.requirementIds || []).includes(requirementId)) return true
    if (ruleId && (defect.ruleIds || []).includes(ruleId)) return true
    if (scenarioId && (defect.scenarioIds || []).includes(scenarioId)) return true
    if (caseId && (defect.caseIds || []).includes(caseId)) return true
    if (pageKey && text(defect.businessKey).startsWith(pageKey)) return true
    return false
  })
}

/**
 * 修复验证计划：原始失败用例 + 必要的关联回归用例。
 * 关联范围按同规则/同业务键取，不改正式断言、不建第二套执行入口。
 */
export function buildVerificationPlan({ defect, cases = [], at = stamp() } = {}) {
  if (!defect) throw new Error('缺少缺陷')
  const original = [...new Set(defect.caseIds || [])]
  if (!original.length) throw new Error('缺陷没有关联原始失败用例，无法生成验证计划')
  const ruleIds = new Set(defect.ruleIds || [])
  const related = cases.filter((item) => !original.includes(text(item.id))
    && ((item.ruleIds || []).some((id) => ruleIds.has(id))
      || (item.reqs || []).some((id) => (defect.requirementIds || []).includes(id)))
  ).map((item) => text(item.id)).filter(Boolean)
  return { planId: `VERIFY-${defect.defectId}`, defectId: defect.defectId, createdAt: at,
    originalCaseIds: original, relatedCaseIds: [...new Set(related)],
    requiredCaseIds: [...new Set([...original, ...related])],
    executionEntry: 'qa:continue（配合已批准回归计划；不建第二套执行入口）',
    rules: ['执行原始失败用例', '执行关联回归用例', '检查执行证据完整性', '人工确认修复结果'] }
}

function reopen({ ledger, defect, reason, runId, at, operator = 'system:verification' }) {
  const from = defect.status
  defect.status = 'REOPENED'
  defect.updatedAt = at
  defect.history = [...(defect.history || []), { at, operator, from, to: 'REOPENED', reason, runId }]
  historyEntry(ledger, { at, defectId: defect.defectId, operator, from, to: 'REOPENED', reason, runId, action: 'reopen' })
  return defect
}

/**
 * 记录修复验证结果。只有「原始用例 + 关联用例全部 PASS、证据完整、人工确认」才 CLOSED；
 * 其余一律 REOPENED（含验证失败、证据不足、缺跑、无人确认）。
 */
export function recordVerification({ ledger, defectId, plan = null, runId = '', results = {},
  evidenceComplete = false, human = null, at = stamp() } = {}) {
  const defect = (ledger.defects || []).find((d) => d.defectId === defectId)
  if (!defect) throw new Error(`缺陷不存在：${defectId}`)
  if (!['FIXED', 'VERIFYING', 'REOPENED'].includes(defect.status)) {
    throw new Error(`缺陷 ${defectId} 当前 ${defect.status}，必须先由开发方声明 FIXED 并进入 VERIFYING`)
  }
  const required = (plan?.requiredCaseIds || defect.caseIds || []).map(text).filter(Boolean)
  const cases = results.cases || {}
  const executed = required.filter((id) => cases[id] && ['PASS', 'FAIL', 'SKIP'].includes(cases[id].result))
  const notRun = required.filter((id) => !executed.includes(id))
  const failures = required.filter((id) => cases[id] && cases[id].result !== 'PASS')
  const humanOk = Boolean(human && text(human.role) && text(human.decision) === 'confirmed' && text(human.note))
  const problems = []
  if (!required.length) problems.push('验证计划没有关联原始失败用例')
  if (notRun.length) problems.push(`原始/关联用例未执行：${notRun.join('、')}`)
  if (failures.length) problems.push(`原始/关联用例未通过：${failures.join('、')}`)
  if (!evidenceComplete) problems.push('执行证据不完整')
  if (!humanOk) problems.push('缺少人工确认修复结果')
  const record = { at, runId, planId: plan?.planId || '', requiredCaseIds: required,
    executedCaseIds: executed, notRunCaseIds: notRun, failedCaseIds: failures,
    evidenceComplete, human, result: problems.length ? 'FAILED' : 'PASSED', problems }
  defect.verificationRuns = [...(defect.verificationRuns || []), record]
  historyEntry(ledger, { at, defectId, operator: human?.role || 'system:verification',
    from: defect.status, to: problems.length ? 'REOPENED' : 'CLOSED',
    reason: problems.length ? problems.join('；') : text(human?.note) || '验证通过', runId, action: 'verification' })
  if (problems.length) {
    if (defect.status !== 'REOPENED') reopen({ ledger, defect, reason: problems.join('；'), runId, at })
    return { defect, record, verdict: 'REOPENED' }
  }
  const from = defect.status
  defect.status = 'CLOSED'
  defect.updatedAt = at
  defect.history = [...(defect.history || []), { at, operator: human.role, from, to: 'CLOSED',
    reason: human.note, runId }]
  return { defect, record, verdict: 'CLOSED' }
}

/** 已关闭/已声明修复的缺陷再次出现 → 自动 REOPENED，出现次数与最近批次同步更新。 */
export function reopenOnReappearance({ ledger, failures = [], at = stamp() } = {}) {
  const reopened = []
  for (const failure of failures) {
    const fingerprint = text(failure.failureFingerprint)
    if (!fingerprint) continue
    for (const defect of ledger.defects || []) {
      if (text(defect.failureFingerprint) !== fingerprint) continue
      defect.occurrenceCount = (defect.occurrenceCount || 0) + 1
      defect.lastSeenRun = text(failure.runId)
      defect.updatedAt = at
      if (['CLOSED', 'FIXED', 'VERIFYING', 'WONT_FIX'].includes(defect.status)) {
        reopen({ ledger, defect, reason: `缺陷在批次 ${failure.runId} 再次出现（${failure.failureId || failure.caseId}）`,
          runId: text(failure.runId), at })
        reopened.push(defect.defectId)
      }
    }
  }
  return reopened
}

/** 缺陷豁免：必须有理由、审批角色与对应批次，且只能用于未解决缺陷。 */
export function addWaiver({ ledger, defectId, role = '', reason = '', runId = '', at = stamp() } = {}) {
  if (!role || !reason) throw new Error('人工豁免必须有审批角色与理由')
  const defect = (ledger.defects || []).find((d) => d.defectId === defectId)
  if (!defect) throw new Error(`缺陷不存在：${defectId}`)
  if (['CLOSED', 'WONT_FIX'].includes(defect.status)) {
    throw new Error(`${defectId} 已 ${defect.status}，豁免只用于未解决缺陷；重新出现请先 REOPENED`)
  }
  const waiver = { defectId, role, reason, runId, at, priority: defect.priority }
  ledger.waivers = [...(ledger.waivers || []), waiver]
  historyEntry(ledger, { at, defectId, operator: role, from: defect.status, to: defect.status,
    reason, runId, action: 'waiver' })
  return waiver
}

export function unresolvedDefects(ledger, { priority = '' } = {}) {
  return (ledger.defects || []).filter((d) => !['CLOSED', 'WONT_FIX'].includes(d.status)
    && (!priority || d.priority === priority))
}
