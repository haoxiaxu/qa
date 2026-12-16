/**
 * 风险驱动的回归测试编排（PR 5C）。
 *
 * 选择不是「改哪条规则就跑哪条用例」，而是把变更、影响图、资产状态、
 * 公共能力变化与历史结果放在一起算：
 *   - 只能选仍在有效期内的资产（OBSOLETE/UNMAPPED/BLOCKED/DUPLICATE 一律排除并写明原因）；
 *   - NEEDS_REVIEW 不具备执行资格：列入 pendingReviewCaseIds 供人工看见，同时排除并写明
 *     「先经 asset:review 复核转 ACTIVE」，与 asset-governance.regressionEligible() 同一口径；
 *   - 影响关系断裂、公共能力变化、P0 风险只能扩大范围，不能缩小；
 *   - 计划批准后仍由 qa:continue 执行，这里不建第二套执行入口。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { read, write, digest } from './model.mjs'
import { runPythonJson } from '../lib/python.mjs'
import { resolveApprover } from '../lib/flow-state.mjs'
import { regressionsRoot } from './requirement-versions.mjs'
import { REPORTABLE_TYPES } from './change-detection.mjs'
import { impactOfChanges, pageCasesOf, graphHashOf } from './impact-graph.mjs'
import { assessRisk, combineRisk } from './risk.mjs'

const XLSX = 'scripts/workflow/governance_xlsx.py'
const SCOPE_ORDER = Object.freeze(['TARGETED', 'EXPANDED', 'FULL'])
/**
 * 执行资格（WP5 统一 PR5B / PR5C 口径）。
 *
 * 以前这里是 ['ACTIVE','NEEDS_REVIEW']：待复核用例可以被选进计划，只靠审批时一句
 * 整体意见放行；而 asset-governance.regressionEligible() 只认 ACTIVE。两边不一致的
 * 结果就是「待复核用例被静默执行」。
 *
 * 统一为只认 ACTIVE，理由不是保守，而是现有机制本来就这么设计的：
 * asset:review 里人工选「确认有效」会直接 setStatus → ACTIVE（asset-report.mjs:184-186），
 * 也就是说「已逐条人工复核」的资产根本不会停留在 NEEDS_REVIEW。
 * 仍在 NEEDS_REVIEW 的，就是还没人复核过的，不能执行。
 */
const ELIGIBLE = Object.freeze(['ACTIVE'])
export const SCOPE_LABELS = Object.freeze({ TARGETED: '局部回归', EXPANDED: '扩展回归', FULL: '全量回归' })

export const SELECTION_RULES = Object.freeze({
  ADDED_REQUIREMENT: '新增需求：选择新增需求对应的测试',
  MODIFIED_RULE: '修改规则：选择所有依赖该规则的用例',
  MODIFIED_SCENARIO: '修改场景：选择场景下全部关联用例',
  MODIFIED_EXPECTED: '修改预期：重新审核对应断言后回归',
  PAGE_OBJECT: '页面对象变化：选择引用该页面对象的全部用例',
  WAIT_FUNCTION: '公共等待函数变化：选择所有受其影响的用例',
  ORACLE: 'Oracle 变化：选择使用该解释器的全部用例',
  SHARED_ACTION_REF: '共享 Action/Ref 变化：选择全部引用该能力的用例',
  EVIDENCE: '多模态证据变化：选择引用该证据的规则及其用例',
  INCOMPLETE_TRACE: '影响关系不完整：扩大范围，不假装没有影响',
  BASELINE_FULL: '首次全量基线回归：选择基线内全部 ACTIVE 用例，不做任何增量推断'
})

const planIdOf = (changeId) => `REG-${String(changeId).replace(/^CHG-/, '')}`
/**
 * 基线计划编号独立命名，不从变更编号派生。
 * 首次建立基线时没有旧版本、没有 change-manifest，为了套用 planIdOf 去伪造 CHG 编号，
 * 会把不存在的需求变化写进正式需求历史——这里用 BASELINE 前缀把两种计划从编号上就分开。
 * 版本号里的 `+`（如 1.8.1+rev2）会作为目录名的一部分，替换成 `-` 避免歧义。
 */
export const baselinePlanIdOf = (versionId) => `REG-BASELINE-${String(versionId).replace(/\+/g, '-')}`

function union(...sets) {
  return [...new Set(sets.flat().filter(Boolean))]
}

function scopeAtLeast(current, target) {
  return SCOPE_ORDER.indexOf(target) > SCOPE_ORDER.indexOf(current) ? target : current
}

/** 计划哈希算法版本：指纹字段扩展后旧计划不能静默沿用不兼容的审批指纹。 */
export const PLAN_HASH_VERSION = 2

function sortedStrings(value) {
  return [...(Array.isArray(value) ? value : [])].map((item) => String(item)).sort()
}

function sortedByKey(value) {
  return Object.fromEntries(Object.entries(value || {}).sort(([a], [b]) => a.localeCompare(b)))
}

function sortedJsonItems(value) {
  // 对象数组不能直接 .sort()：默认比较器把每个元素 stringify 成 "[object Object]"，
  // 全部相等 → 稳定排序原样保留，等于没排。必须按规范化后的 JSON 文本排序，
  // 才能让 coverageGaps / uncoveredRequirements 这类集合数组与元素顺序无关。
  return (Array.isArray(value) ? value : [])
    .map((item) => canonicalJsonValue(item))
    .sort((a, b) => {
      const sa = JSON.stringify(a), sb = JSON.stringify(b)
      return sa < sb ? -1 : sa > sb ? 1 : 0
    })
}

/** 稳定规范化：对象键递归排序；数组语义由调用方先按集合语义排好顺序。 */
function canonicalJsonValue(value) {
  if (Array.isArray(value)) return value.map(canonicalJsonValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalJsonValue(value[key])]))
  }
  return value === undefined ? null : value
}

function baselineCompletenessForHash(baseline) {
  if (!baseline) return null
  const completeness = baseline.completeness || null
  return {
    versionId: baseline.versionId || '',
    completeness: completeness ? {
      baselineComplete: completeness.baselineComplete === true,
      snapshotComplete: completeness.snapshotComplete === true,
      counts: canonicalJsonValue(completeness.counts || {}),
      gaps: sortedJsonItems(completeness.gaps)
    } : null
  }
}

/**
 * 计划指纹：覆盖所有会影响审批结论与报告结论的字段。
 * 审批之后只要任何一项变化（范围、选中/排除、风险、缺口、不完整原因、基线完整性、
 * 任务/表/图哈希），原审批即失效。对象键顺序与集合数组顺序不影响指纹。
 */
export function regressionPlanHash(plan) {
  return createHash('sha256').update(JSON.stringify(canonicalJsonValue({
    planId: plan.planId || '',
    mode: plan.mode || 'change',
    baselineVersionId: plan.baselineVersionId || '',
    taskId: plan.taskId || '',
    changeId: plan.changeId || '',
    scope: plan.scope || '',
    risk: { level: plan.risk?.level || '', basis: sortedStrings(plan.risk?.basis) },
    selectedCaseIds: sortedStrings(plan.selectedCaseIds),
    excludedCaseIds: sortedStrings(plan.excludedCaseIds),
    exclusionReasons: sortedByKey(plan.exclusionReasons),
    selection: Object.fromEntries(Object.entries(sortedByKey(plan.selection))
      .map(([key, reasons]) => [key, sortedStrings(reasons)])),
    pendingReviewCaseIds: sortedStrings(plan.pendingReviewCaseIds),
    coverageGaps: sortedJsonItems(plan.coverageGaps),
    uncoveredRequirements: sortedJsonItems(plan.uncoveredRequirements),
    incomplete: plan.incomplete === true,
    incompleteReasons: sortedStrings(plan.incompleteReasons),
    graphHash: plan.graphHash || '',
    tableHash: plan.tableHash || '',
    baseline: baselineCompletenessForHash(plan.baseline)
  }))).digest('hex')
}

/**
 * @param {object} options
 * @param {object} options.changeManifest
 * @param {object} options.graph
 * @param {object} options.assetStore asset-status.json
 * @param {Array}  options.cases
 * @param {object} [options.history] { [caseId]: { failCount, lastResult } }
 * @param {object} [options.sharedChanges] { pageObjects, waitFunctions, oracles, actions, refs }
 * @param {object} [options.task] { id, tableHash }
 */
export function buildRegressionPlan({ changeManifest, graph, assetStore, cases = [], previousCases = [], history = {},
  sharedChanges = {}, task = {}, groundTruth = null, now = new Date().toISOString() } = {}) {
  if (!changeManifest || !graph || !assetStore?.assets) throw new Error('回归计划需要 change-manifest / impact-graph / asset-status')
  const caseById = new Map([...previousCases, ...cases].map((testCase) => [testCase.id, testCase]))
  const statusOf = (id) => assetStore.assets[`testCase:${id}`]?.status || 'UNMAPPED'
  const excluded = new Map()
  const exclude = (id, reason) => { if (!excluded.has(id)) excluded.set(id, reason) }
  const selectedReasons = new Map()
  const impactedByChange = new Map()
  const changes = []
  const pendingReview = new Set()
  const assertionReview = new Set()
  let incompleteReasons = []
  const pageCases = pageCasesOf(graph)
  const pageUsage = Object.fromEntries(Object.entries(pageCases).map(([page, ids]) => [page, ids.length]))

  // 受影响但本轮不能执行的用例：必须显式记账。
  // 统一 NEEDS_REVIEW 口径后，一次针对「被修改需求」的局部回归可能一条都选不中，
  // 这不是「没有影响」，而是「影响到了但资产待复核」。不记下来就等于把覆盖缺口藏起来。
  const coverageGaps = new Map()
  const addCase = (caseId, reason, { impacted = true } = {}) => {
    if (!caseById.has(caseId)) { exclude(caseId, '用例不存在于当前用例集'); return false }
    const status = statusOf(caseId)
    const gap = (why) => { if (impacted) coverageGaps.set(caseId, { caseId, status, reason: why }) }
    if (status === 'NEEDS_REVIEW') {
      // 记进 pendingReviewCaseIds 是为了让人看见「还有几条卡在复核」，
      // 但它同时被排除：看得见 ≠ 能跑。复核路径是 asset:review 选「确认有效」→ ACTIVE。
      pendingReview.add(caseId)
      const why = `NEEDS_REVIEW：待人工复核，未复核不得静默执行（asset:review 选「确认有效」转为 ACTIVE 后才具备资格）。${assetStore.assets[`testCase:${caseId}`]?.reason || ''}`.trim()
      exclude(caseId, why)
      gap(why)
      return false
    }
    if (!ELIGIBLE.includes(status)) {
      const asset = assetStore.assets[`testCase:${caseId}`]
      const why = `资产状态 ${status}：${asset?.reason || '不可进入正式回归集'}`
      exclude(caseId, why)
      gap(why)
      return false
    }
    if (!selectedReasons.has(caseId)) selectedReasons.set(caseId, [])
    selectedReasons.get(caseId).push(reason)
    return true
  }

  const sharedCapabilities = []
  const sharedRows = []
  const applyShared = (kind, items = []) => {
    for (const item of items) {
      const id = String(item.id || '').trim()
      if (!id) continue
      let affected = item.caseIds || null
      if (!affected && kind === 'pageObjects') affected = pageCases[id] || []
      if (!affected && kind === 'oracles') affected = cases.filter((testCase) => testCase.assert?.type === id).map((testCase) => testCase.id)
      if (!affected && kind === 'actions') affected = cases.filter((testCase) => (testCase.steps || []).some((step) => step.action === id)).map((testCase) => testCase.id)
      if (!affected && kind === 'refs') affected = cases.filter((testCase) => (testCase.expected || []).some((expected) => expected.check?.ref === id)).map((testCase) => testCase.id)
      if (!affected && kind === 'waitFunctions') {
        // 公共等待函数没有「用例 → 函数」的关系边（调用发生在 fixture 内部，不在用例模型里）。
        // 以前只记「影响面无法确定」并选 0 条，计划被判 incomplete 后仍然只跑需求变更相关的用例，
        // 等于把「所有用例都可能受等待语义变化影响」这件事丢掉了。现在按全部 UI 用例保守扩大，
        // 同时保留 incomplete 标记：范围扩大了，但影响面依然无法精确证明。
        affected = cases.filter((testCase) => testCase.tier === 'ui').map((testCase) => testCase.id)
        if (affected.length) {
          incompleteReasons.push(`公共等待函数 ${id} 没有逐用例映射，已按全部 UI 用例（${affected.length} 条）保守扩大`)
        }
      }
      if (!affected) {
        incompleteReasons.push(`公共能力 ${kind}:${id} 的影响面无法确定，缺少用例映射`)
        affected = []
      }
      const label = `${kind}:${id}`
      sharedCapabilities.push(label)
      const selectedHere = affected.filter((caseId) => addCase(caseId, `共享能力变化 ${label}`))
      sharedRows.push({ changeId: `SHARED-${label}`, capability: label, affected, selected: selectedHere })
      if (kind === 'oracles') for (const caseId of selectedHere) assertionReview.add(caseId)
    }
  }
  applyShared('pageObjects', sharedChanges.pageObjects)
  applyShared('waitFunctions', sharedChanges.waitFunctions)
  applyShared('oracles', sharedChanges.oracles)
  applyShared('actions', sharedChanges.actions)
  applyShared('refs', sharedChanges.refs)

  const impacts = impactOfChanges(graph, (changeManifest.changes || []).filter((change) => REPORTABLE_TYPES.includes(change.type)))
  const requirements = new Map()
  for (const change of changeManifest.changes || []) {
    if (!REPORTABLE_TYPES.includes(change.type)) continue
    const impact = impacts.find((item) => item.changeId === change.changeId)
    const rules = new Set(impact.ruleIds || [])
    const scenarios = new Set(impact.scenarioIds || [])
    let impactedCases = new Set(impact.caseIds || [])
    const rulesApplied = []
    const addRule = (code, trigger) => rulesApplied.push({ code, label: SELECTION_RULES[code], trigger })

    if (change.type === 'ADDED') addRule('ADDED_REQUIREMENT', `新增需求 ${change.newRequirementId}`)
    if (['MODIFIED', 'MERGED', 'SPLIT'].includes(change.type) && rules.size) {
      addRule('MODIFIED_RULE', `变更 ${change.changeId} 影响规则 ${[...rules].join('、')}`)
    }
    if (['MODIFIED', 'MERGED', 'SPLIT'].includes(change.type) && scenarios.size) {
      addRule('MODIFIED_SCENARIO', `受影响场景 ${[...scenarios].join('、')}`)
    }
    if (change.type === 'MODIFIED' && change.businessChange === 'yes') {
      addRule('MODIFIED_EXPECTED', '业务预期可能变化，必须先复核断言')
    }
    if (change.evidenceChanges?.length) addRule('EVIDENCE', `证据变化 ${change.evidenceChanges.length} 项`)
    // 删除需求的关键是「旧用例去哪了」：用上一版用例补齐影响集合，
    // 新版本的图里本来就不该有已删除需求的节点，不能因此判成「影响不明」。
    const deletedCaseIds = change.type === 'DELETED'
      ? previousCases.filter((testCase) => (testCase.reqs || []).includes(change.requirementId)).map((testCase) => testCase.id)
      : []
    if (deletedCaseIds.length) impactedCases = new Set([...impactedCases, ...deletedCaseIds])
    const complete = change.type === 'DELETED' ? (impact.graphBroken || 0) === 0 : impact.complete !== false
    if (!complete && change.type !== 'DELETED') {
      addRule('INCOMPLETE_TRACE', (impact.reasons || []).join('；'))
      incompleteReasons.push(...(impact.reasons || [`${change.changeId} 追溯不完整`]))
    }

    // 需求删除：先把旧用例标成「应废弃」，再走选择；否则会被资产状态原因覆盖。
    if (change.type === 'DELETED') {
      for (const caseId of impactedCases) {
        if (!ELIGIBLE.includes(statusOf(caseId))) {
          excluded.set(caseId, `需求 ${change.requirementId || '(已删除)'} 已删除，用例应废弃`)
        }
      }
    }
    const selectedHere = []
    for (const caseId of impactedCases) {
      if (addCase(caseId, `受影响用例：${change.changeId}`)) selectedHere.push(caseId)
    }
    if (change.type === 'MODIFIED' && change.businessChange === 'yes') {
      for (const caseId of selectedHere) assertionReview.add(caseId)
    }
    impactedByChange.set(change.changeId, {
      ruleIds: [...rules], scenarioIds: [...scenarios], impactedCaseIds: [...impactedCases],
      selectedCaseIds: selectedHere, rulesApplied, complete
    })
    changes.push({ changeId: change.changeId, type: change.type, typeLabel: change.typeLabel || change.type,
      requirementIds: union([change.newRequirementId, change.requirementId, ...(change.mergedFrom || []), ...(change.splitInto || [])]),
      ruleIds: [...rules], scenarioIds: [...scenarios], impactedCaseIds: [...impactedCases],
      selectedCaseIds: selectedHere, rulesApplied,
      risk: assessRisk({ change, impact, requirement: null, cases: selectedHere.map((id) => caseById.get(id)).filter(Boolean),
        history, pageUsage, sharedCapabilities }) })
  }

  // 初步范围：先看硬触发条件，再决定要不要扩大。
  const critical = changes.some((change) => change.risk.level === 'P0')
  const crossModule = changes.some((change) => change.risk.factors.crossModule)
  const shared = sharedCapabilities.length > 0
  const incomplete = incompleteReasons.length > 0
  let scope = 'TARGETED'
  if (critical) scope = 'FULL'
  else if (shared || crossModule || incomplete) scope = 'EXPANDED'
  if (incomplete && critical) scope = 'FULL'
  if (incomplete && scope === 'TARGETED') scope = 'EXPANDED'

  // 扩大：TARGETED 之外的用例必须说明「为什么多跑」。
  const eligibleCases = cases.filter((testCase) => ELIGIBLE.includes(statusOf(testCase.id)))
  if (scope === 'EXPANDED') {
    const modules = new Set([...selectedReasons.keys()].map((id) => caseById.get(id)?.module).filter(Boolean))
    const pages = new Set(changes.flatMap((change) => change.risk.factors.sharedPageObjects))
    for (const testCase of eligibleCases) {
      if (selectedReasons.has(testCase.id)) continue
      const sameModule = modules.has(testCase.module)
      const samePage = [...pages].some((page) => (pageCases[page] || []).includes(testCase.id))
      if (sameModule || samePage) addCase(testCase.id, `扩大范围：${sameModule ? `同模块 ${testCase.module}` : `同页面 ${[...pages].join('/')}`}`, { impacted: false })
    }
  } else if (scope === 'FULL') {
    for (const testCase of eligibleCases) addCase(testCase.id, '全量回归：P0/公共组件/追溯不完整', { impacted: false })
  }

  const selectedCaseIds = [...selectedReasons.keys()].sort()
  // 未被选中的用例也要给出原因，不能只留一张「选中清单」。
  // 上一版遗留用例同样进入排除清单：它们不能执行，但必须能回答「为什么没跑」。
  for (const testCase of [...cases, ...previousCases]) {
    if (selectedReasons.has(testCase.id) || excluded.has(testCase.id)) continue
    const status = statusOf(testCase.id)
    exclude(testCase.id, !ELIGIBLE.includes(status)
      ? `资产状态 ${status}：${assetStore.assets[`testCase:${testCase.id}`]?.reason || '不可进入正式回归集'}`
      : scope === 'TARGETED'
        ? '未受本次变更影响（影响关系完整，按局部回归处理）'
        : '未纳入本次扩大后的回归范围')
  }
  const risks = changes.map((change) => change.risk)
  // 公共能力变化本身没有 change-manifest 行，风险至少按 P1 计。
  if (shared) risks.push({ level: 'P1', score: 60, basis: [`公共能力变化：${sharedCapabilities.join('、')}`], factors: {} })
  const overall = combineRisk(risks)
  const selectedCases = selectedCaseIds.map((id) => caseById.get(id)).filter(Boolean)
  const plan = {
    schemaVersion: 2,
    planHashVersion: PLAN_HASH_VERSION,
    planId: planIdOf(changeManifest.changeId),
    changeId: changeManifest.changeId,
    fromVersion: changeManifest.from?.versionId || '',
    toVersion: changeManifest.to?.versionId || '',
    generatedAt: now,
    taskId: task.id || '',
    tableHash: task.tableHash || '',
    graphHash: graphHashOf(graph),
    scope,
    scopeLabel: SCOPE_LABELS[scope],
    risk: { level: overall.level, score: overall.score, basis: overall.basis },
    selectionRules: [...new Set(changes.flatMap((change) => change.rulesApplied.map((item) => item.code)))],
    changes: changes.map((change) => ({ ...change, risk: { level: change.risk.level, score: change.risk.score,
      basis: change.risk.basis, factors: change.risk.factors } })),
    sharedChanges: sharedRows,
    selectedCaseIds,
    excludedCaseIds: [...excluded.keys()].sort(),
    exclusionReasons: Object.fromEntries([...excluded.entries()].sort()),
    impactedEligibleCaseIds: union(changes.flatMap((change) => change.impactedCaseIds.filter((id) => ELIGIBLE.includes(statusOf(id)))),
      sharedRows.flatMap((row) => row.affected.filter((id) => ELIGIBLE.includes(statusOf(id))))),
    pendingReviewCaseIds: [...pendingReview].sort(),
    assertionReviewCaseIds: [...assertionReview].sort(),
    // 受影响却因资产资格被排除的用例：本轮真实覆盖缺口，审批时必须看得见。
    coverageGaps: [...coverageGaps.values()].sort((a, b) => a.caseId.localeCompare(b.caseId)),
    incomplete: incompleteReasons.length > 0,
    incompleteReasons: [...new Set(incompleteReasons)],
    counts: {
      selected: selectedCaseIds.length,
      excluded: excluded.size,
      activeCases: eligibleCases.length,
      impacted: union(changes.map((change) => change.impactedCaseIds)).length,
      pendingReview: pendingReview.size,
      // 受影响却因资产资格跑不了的用例数。和 baseline 计划保持同一套口径，
      // 让「这轮有多少影响面没被回归覆盖」在计划里一眼可见，而不是只有 JSON 明细。
      coverageGaps: coverageGaps.size
    },
    approval: { status: 'pending', role: '', note: '', at: '', planHash: '', revision: 0 },
    review: {}
  }
  plan.selection = Object.fromEntries([...selectedReasons.entries()].sort())
  plan.approval.planHash = regressionPlanHash(plan)
  return plan
}

/**
 * 首次全量基线回归计划（WP5 第四阶段）。
 *
 * 为什么不能复用 buildRegressionPlan：它必须传 changeManifest，选择逻辑全部围绕
 * 「哪些需求变了」展开。首次建立正式基线时没有旧版本，也就没有真实的变更；
 * 为了套用旧代码去伪造 CHG 编号，等于凭空捏造一段需求历史。
 *
 * 这里的规则很直白：
 *   - 范围固定 FULL，风险固定 P0（没有历史可比，只能按最保守处理）；
 *   - 选中基线内全部 ACTIVE 用例，每条都有选择原因；
 *   - 非 ACTIVE 一律排除并写明原因，NEEDS_REVIEW 同时进 pendingReviewCaseIds；
 *   - 没有任何用例覆盖的需求进 uncoveredRequirements 缺口清单；
 *   - 传入 completeness 时，基线不完整直接拒绝建计划（不允许在半成品基线上做 FULL 回归）。
 *
 * 计划批准后仍由 qa:continue --regression 执行，这里不建第二套执行入口。
 */
export function buildBaselinePlan({ snapshot, graph, assetStore, cases = [], task = {},
  completeness = null, now = new Date().toISOString() } = {}) {
  if (!snapshot?.index || !graph || !assetStore?.assets) {
    throw new Error('基线回归计划需要 需求版本快照 / impact-graph / asset-status')
  }
  const versionId = String(snapshot.manifest?.versionId || snapshot.index?.version || '')
  if (!versionId) throw new Error('基线回归计划需要需求版本号')
  if (completeness && completeness.baselineComplete === false) {
    throw new Error(`需求版本 ${versionId} 不是完整的正式基线，不能建立全量基线回归：\n`
      + (completeness.gaps || []).map((gap) => `  - ${gap.code}：${gap.message}`).join('\n'))
  }
  const requirements = snapshot.index.requirements || []
  const statusOf = (id) => assetStore.assets[`testCase:${id}`]?.status || 'UNMAPPED'
  const selectedReasons = new Map()
  const excluded = new Map()
  const pendingReview = new Set()
  const coverageGaps = []

  // 需求覆盖：基线回归要能回答「有多少条需求没有测试覆盖」。
  const coveredRequirements = new Set()
  for (const testCase of cases) for (const reqId of testCase.reqs || []) coveredRequirements.add(String(reqId))
  const uncoveredRequirements = requirements.filter((req) => !coveredRequirements.has(String(req.id)))

  for (const testCase of cases) {
    const status = statusOf(testCase.id)
    const asset = assetStore.assets[`testCase:${testCase.id}`]
    if (status === 'ACTIVE') {
      selectedReasons.set(testCase.id, [SELECTION_RULES.BASELINE_FULL])
      // 选中但断言不可机器校验：结果只能人工判读，这也是一种缺口，必须说出来。
      if (!testCase.assert?.type) {
        coverageGaps.push({ caseId: testCase.id, status, reason: '用例没有机器可校验断言（assert.type 缺失），执行结果需人工判读' })
      }
      continue
    }
    const why = status === 'NEEDS_REVIEW'
      ? `NEEDS_REVIEW：待人工复核，未复核不得静默执行（asset:review 选「确认有效」转为 ACTIVE 后才具备资格）。${asset?.reason || ''}`.trim()
      : `资产状态 ${status}：${asset?.reason || '不可进入正式回归集'}`
    excluded.set(testCase.id, why)
    if (status === 'NEEDS_REVIEW') pendingReview.add(testCase.id)
    coverageGaps.push({ caseId: testCase.id, status, reason: why })
  }

  const selectedCaseIds = [...selectedReasons.keys()].sort()
  const graphBroken = (graph.broken || []).filter((item) => item.severity === 'blocks')
  const incompleteReasons = [
    ...graphBroken.slice(0, 10).map((item) => `${item.code}：${item.message}`),
    ...(graphBroken.length > 10 ? [`另有 ${graphBroken.length - 10} 条断裂关系，详见 impact-graph.json`] : []),
    ...(graph.degraded?.reasons || [])
  ]
  const plan = {
    schemaVersion: 2,
    planHashVersion: PLAN_HASH_VERSION,
    mode: 'baseline',
    planId: baselinePlanIdOf(versionId),
    changeId: '',
    baselineVersionId: versionId,
    fromVersion: '',
    toVersion: String(snapshot.manifest?.version || versionId),
    generatedAt: now,
    taskId: task.id || '',
    tableHash: task.tableHash || '',
    graphHash: graphHashOf(graph),
    scope: 'FULL',
    scopeLabel: SCOPE_LABELS.FULL,
    risk: { level: 'P0', score: 1, basis: ['首次全量基线回归：没有历史版本可比，按最高保守度处理'] },
    selectionRules: ['BASELINE_FULL'],
    changes: [],
    sharedChanges: [],
    selectedCaseIds,
    excludedCaseIds: [...excluded.keys()].sort(),
    exclusionReasons: Object.fromEntries([...excluded.entries()].sort()),
    impactedEligibleCaseIds: selectedCaseIds,
    pendingReviewCaseIds: [...pendingReview].sort(),
    assertionReviewCaseIds: [],
    coverageGaps: coverageGaps.sort((a, b) => a.caseId.localeCompare(b.caseId)),
    uncoveredRequirements: uncoveredRequirements.map((req) => ({
      requirementId: String(req.id), module: String(req.module || ''), text: String(req.text || '').slice(0, 160)
    })),
    incomplete: incompleteReasons.length > 0,
    incompleteReasons,
    counts: {
      selected: selectedCaseIds.length,
      excluded: excluded.size,
      activeCases: selectedCaseIds.length,
      impacted: selectedCaseIds.length,
      requirements: requirements.length,
      uncoveredRequirements: uncoveredRequirements.length,
      coverageGaps: coverageGaps.length
    },
    baseline: {
      versionId,
      completeness: completeness
        ? { baselineComplete: completeness.baselineComplete, snapshotComplete: completeness.snapshotComplete,
          counts: completeness.counts, gaps: completeness.gaps }
        : null
    },
    approval: { status: 'pending', role: '', note: '', at: '', planHash: '', revision: 0 },
    review: {}
  }
  plan.selection = Object.fromEntries([...selectedReasons.entries()].sort())
  plan.approval.planHash = regressionPlanHash(plan)
  return plan
}

export function buildPlanReport(plan) {
  // 基线计划没有「变更」这一维度，但审批仍然要有一行可签的结论、一张可看的明细。
  // 变更编号写 BASELINE-<版本>，不伪造 CHG 编号。
  if (plan.mode === 'baseline') {
    const excludedList = plan.excludedCaseIds || []
    const row = {
      变更编号: `BASELINE-${plan.baselineVersionId}`,
      受影响需求: `${plan.counts.requirements} 条（首次全量基线，无需求变更）`,
      受影响规则: '',
      选中用例: (plan.selectedCaseIds || []).join('、'),
      未选用例: excludedList.join('、'),
      选择原因: SELECTION_RULES.BASELINE_FULL,
      风险等级: plan.risk.level,
      回归范围: SCOPE_LABELS[plan.scope],
      预计执行数量: (plan.selectedCaseIds || []).length,
      人工审核结论: '',
      审核意见: '',
      计划编号: plan.planId,
      排除原因: excludedList.map((id) => `${id}: ${plan.exclusionReasons[id] || ''}`).join('；')
    }
    const detailRows = [
      ...(plan.coverageGaps || []).map((gap) => ({
        变更编号: `BASELINE-${plan.baselineVersionId}`, 选择规则: '基线覆盖缺口',
        触发事实: `${gap.caseId}（${gap.status}）`, 选中用例: '', 排除用例: gap.caseId,
        影响是否完整: plan.incomplete ? '否' : '是', 说明: gap.reason
      })),
      ...(plan.uncoveredRequirements || []).map((req) => ({
        变更编号: `BASELINE-${plan.baselineVersionId}`, 选择规则: '需求无测试覆盖',
        触发事实: req.requirementId, 选中用例: '', 排除用例: '',
        影响是否完整: '否', 说明: `${req.module ? `[${req.module}] ` : ''}${req.text}`
      }))
    ]
    return {
      rows: [row], detailRows,
      summary: { planId: plan.planId, scope: plan.scope, risk: plan.risk.level,
        selected: (plan.selectedCaseIds || []).length, excluded: excludedList.length,
        pendingReview: (plan.pendingReviewCaseIds || []).length, incomplete: plan.incomplete,
        coverageGaps: (plan.coverageGaps || []).length,
        uncoveredRequirements: (plan.uncoveredRequirements || []).length },
      notes: [
        `计划编号：${plan.planId}（首次全量基线回归）`,
        `需求基线：${plan.baselineVersionId}｜范围：${SCOPE_LABELS[plan.scope]}｜风险：${plan.risk.level}`,
        `需求 ${plan.counts.requirements} 条；选中 ${row.预计执行数量} 条；排除 ${excludedList.length} 条；`
          + `待复核 ${plan.pendingReviewCaseIds.length} 条；无测试覆盖的需求 ${plan.counts.uncoveredRequirements} 条。`,
        // 缺口必须写在审批人一定会看到的地方，不能只躺在 summary 的数字里。
        (plan.coverageGaps || []).length
          ? `本轮覆盖缺口 ${plan.coverageGaps.length} 条（受影响却因资产资格不能执行），批准时必须写明处理方式。`
          : '本轮无覆盖缺口：基线内全部用例都具备执行资格。',
        plan.incomplete ? `追溯不完整：${plan.incompleteReasons.join('；')}` : '追溯完整。',
        '本计划不含任何推断出来的需求变更；选中依据只有「基线内资产状态为 ACTIVE」。',
        '批准后使用 qa:continue -- --task <任务> --regression ' + plan.planId + ' 执行；本表不是执行入口。'
      ]
    }
  }
  const rows = []
  const push = (change) => {
    rows.push({
      变更编号: change.changeId,
      受影响需求: union(change.requirementIds || []).join('、'),
      受影响规则: (change.ruleIds || []).join('、'),
      选中用例: (change.selectedCaseIds || []).join('、'),
      未选用例: (change.impactedCaseIds || []).filter((id) => !change.selectedCaseIds.includes(id)).join('、'),
      选择原因: (change.rulesApplied || []).map((item) => `${item.code} ${item.label}：${item.trigger}`).join('；'),
      风险等级: change.risk?.level || '',
      回归范围: SCOPE_LABELS[plan.scope],
      预计执行数量: (change.selectedCaseIds || []).length,
      人工审核结论: '',
      审核意见: '',
      计划编号: plan.planId,
      排除原因: (change.impactedCaseIds || []).filter((id) => !change.selectedCaseIds.includes(id))
        .map((id) => `${id}: ${plan.exclusionReasons[id] || ''}`).join('；')
    })
  }
  for (const change of plan.changes) push(change)
  for (const shared of plan.sharedChanges) {
    push({ changeId: shared.changeId, requirementIds: [], ruleIds: [],
      impactedCaseIds: shared.affected, selectedCaseIds: shared.selected,
      rulesApplied: [{ code: 'SHARED_CAPABILITY', label: SELECTION_RULES.SHARED_ACTION_REF,
        trigger: `公共能力 ${shared.capability} 变化` }],
      risk: { level: plan.risk.level } })
  }
  const detailRows = []
  for (const change of plan.changes) {
    for (const rule of change.rulesApplied) {
      detailRows.push({ 变更编号: change.changeId, 选择规则: `${rule.code} ${rule.label}`,
        触发事实: rule.trigger, 选中用例: (change.selectedCaseIds || []).join('、'),
        排除用例: (change.impactedCaseIds || []).filter((id) => !change.selectedCaseIds.includes(id)).join('、'),
        影响是否完整: change.risk?.factors?.graphComplete === false ? '否' : '是',
        说明: (change.risk?.basis || []).join('；') })
    }
  }
  for (const shared of plan.sharedChanges) {
    detailRows.push({ 变更编号: shared.changeId, 选择规则: '共享能力变化',
      触发事实: shared.capability, 选中用例: shared.selected.join('、'),
      排除用例: shared.affected.filter((id) => !shared.selected.includes(id)).join('、'),
      影响是否完整: '按目录映射', 说明: '共享能力变化必须按全部引用用例回归' })
  }
  return {
    rows, detailRows,
    summary: { planId: plan.planId, scope: plan.scope, risk: plan.risk.level,
      selected: plan.selectedCaseIds.length, excluded: plan.excludedCaseIds.length,
      pendingReview: plan.pendingReviewCaseIds.length, incomplete: plan.incomplete,
      coverageGaps: (plan.coverageGaps || []).length },
    notes: [
      `计划编号：${plan.planId}`,
      `变更：${plan.changeId}｜范围：${SCOPE_LABELS[plan.scope]}｜风险：${plan.risk.level}`,
      `选中 ${plan.selectedCaseIds.length} 条；排除 ${plan.excludedCaseIds.length} 条；需复核断言 ${plan.assertionReviewCaseIds.length} 条。`,
      (plan.coverageGaps || []).length
        ? `本轮覆盖缺口 ${(plan.coverageGaps || []).length} 条：受影响用例因资产资格（待复核/失效/阻塞）未执行，`
          + `需先 asset:review 复核后重出计划，不得当作「无影响」。`
        : '无受影响用例因资产资格被排除。',
      plan.incomplete ? `影响关系不完整：${plan.incompleteReasons.join('；')}` : '影响关系完整。',
      '批准后使用 qa:continue -- --task <任务> --regression <计划编号> 执行；本表不是执行入口。'
    ]
  }
}

export function regressionDirOf(planId, { root } = {}) {
  return path.join(regressionsRoot(root), String(planId))
}

export function writeRegressionArtifacts({ plan, report = null, root } = {}) {
  const dir = regressionDirOf(plan.planId, { root })
  fs.mkdirSync(dir, { recursive: true })
  const built = report || buildPlanReport(plan)
  const payloadFile = path.join(dir, 'regression-plan.json')
  const workbook = path.join(dir, '回归测试计划.xlsx')
  write(path.join(dir, 'plan-input.json'), { rows: built.rows, detailRows: built.detailRows, notes: built.notes })
  runPythonJson(XLSX, ['regression-plan', '--source', path.join(dir, 'plan-input.json'), '--target', workbook])
  write(path.join(dir, 'regression-plan.json'), plan)
  const historyFile = path.join(dir, 'regression-history.json')
  if (!fs.existsSync(historyFile)) write(historyFile, { schemaVersion: 1, planId: plan.planId, entries: [] })
  fs.writeFileSync(path.join(dir, 'regression-plan.md'), renderPlan(plan, built))
  return { dir, workbook, plan: path.join(dir, 'regression-plan.json'), history: historyFile }
}

function renderPlan(plan, report) {
  const lines = [
    `# 回归测试计划：${plan.planId}`, '',
    plan.mode === 'baseline'
      ? `- 模式：首次全量基线回归（需求基线 ${plan.baselineVersionId}，无需求变更）`
      : `- 变更：${plan.changeId}`,
    `- 范围：${SCOPE_LABELS[plan.scope]}（${plan.scope}）`,
    `- 风险：${plan.risk.level}`,
    `- 选中：${plan.selectedCaseIds.length} 条；排除：${plan.excludedCaseIds.length} 条`,
    `- 需复核断言：${plan.assertionReviewCaseIds.length} 条`,
    `- 影响完整：${plan.incomplete ? '否' : '是'}`, ''
  ]
  if (plan.mode === 'baseline') {
    lines.push(`- 需求总数：${plan.counts.requirements} 条；无测试覆盖：${plan.counts.uncoveredRequirements} 条`,
      `- 本轮覆盖缺口：${(plan.coverageGaps || []).length} 条`, '',
      '## 选中依据', '', '首次全量基线不做增量推断，选中依据只有「基线内资产状态为 ACTIVE」。', '')
    if ((plan.uncoveredRequirements || []).length) {
      lines.push('## 无测试覆盖的需求', '')
      for (const req of plan.uncoveredRequirements) {
        lines.push(`- ${req.requirementId}${req.module ? `（${req.module}）` : ''}：${req.text}`)
      }
      lines.push('')
    }
  } else {
    lines.push('| 变更 | 选中用例 | 风险 | 选择原因 |', '| --- | --- | --- | --- |')
    for (const row of report.rows) {
      lines.push(`| ${row.变更编号} | ${row.选中用例 || '—'} | ${row.风险等级} | ${row.选择原因} |`)
    }
    lines.push('')
  }
  lines.push('## 排除原因', '')
  for (const [caseId, reason] of Object.entries(plan.exclusionReasons)) lines.push(`- ${caseId}：${reason}`)
  if ((plan.coverageGaps || []).length) {
    lines.push('', '## 本轮覆盖缺口（受影响但未执行）', '',
      '这些用例受本次变更影响，却因资产资格不能执行。复核通过后需重新出计划，不能当作「无影响」。', '')
    for (const gap of plan.coverageGaps) lines.push(`- ${gap.caseId}（${gap.status}）：${gap.reason}`)
  }
  if (plan.incompleteReasons.length) {
    lines.push('', '## 影响不完整', '')
    for (const reason of plan.incompleteReasons) lines.push(`- ${reason}`)
  }
  return `${lines.join('\n')}\n`
}

export function loadRegressionPlan(planId, { root } = {}) {
  const file = path.join(regressionDirOf(planId, { root }), 'regression-plan.json')
  if (!fs.existsSync(file)) throw new Error(`回归计划不存在：${planId}`)
  return read(file)
}

function assertCurrentPlanHashVersion(plan) {
  if (plan?.planHashVersion !== PLAN_HASH_VERSION) {
    throw new Error(`回归计划 ${plan?.planId || '(未知)'} 使用旧版审批指纹（planHashVersion=${plan?.planHashVersion ?? '未记录'}），`
      + `与当前版本 ${PLAN_HASH_VERSION} 不兼容，不能静默沿用旧审批指纹；请重新生成并审批计划`)
  }
}

/** 计划审批：逐行读取工作表，全部批准才生效；有拒绝即整体拒绝。 */
export function reviewRegressionPlan({ planId, workbook = null, role, note = '', root, at = new Date().toISOString() } = {}) {
  const plan = loadRegressionPlan(planId, { root })
  assertCurrentPlanHashVersion(plan)
  const approver = resolveApprover(role)
  const dir = regressionDirOf(planId, { root })
  const table = workbook || path.join(dir, '回归测试计划.xlsx')
  const parsed = runPythonJson(XLSX, ['read', '--source', table, '--target', 'plan'])
  const rows = parsed['回归测试计划'] || []
  const problems = [], decisions = []
  for (const row of rows) {
    const changeId = String(row.变更编号 || '').trim()
    const decision = String(row.人工审核结论 || '').trim()
    const opinion = String(row.审核意见 || '').trim()
    if (!changeId) continue
    if (!['批准', '拒绝', '待确认'].includes(decision)) {
      problems.push(`${changeId} 未给出审批结论（当前「${decision || '空'}」）`)
      continue
    }
    if (decision !== '批准' && !opinion) {
      problems.push(`${changeId} 选择「${decision}」必须写审批意见`)
      continue
    }
    decisions.push({ changeId, decision, opinion })
  }
  if (!decisions.length) problems.push('回归计划表没有可读取的审批行')
  const anyReject = decisions.some((item) => item.decision === '拒绝')
  const allApprove = decisions.length > 0 && decisions.every((item) => item.decision === '批准')
  const approvalNote = String(note || '').trim()
  // 计划存在影响结论真实性的缺口时，批准必须留下明确处理意见；拒绝/待确认保持原有语义。
  if (allApprove && plan.incomplete === true && !approvalNote) {
    problems.push(`计划标记为追溯不完整（incomplete=true，${(plan.incompleteReasons || []).length} 条原因），批准时必须填写审批意见说明本轮如何处理这些缺口`)
  }
  if (allApprove && (plan.uncoveredRequirements || []).length && !approvalNote) {
    problems.push(`计划有 ${(plan.uncoveredRequirements || []).length} 条需求没有测试覆盖（uncoveredRequirements），批准时必须填写审批意见说明本轮如何处理这些缺口`)
  }
  if (allApprove && plan.pendingReviewCaseIds.length && !approvalNote) {
    problems.push(`计划包含 ${plan.pendingReviewCaseIds.length} 条待复核用例，批准时必须写审批意见说明复核方式`)
  }
  // 有覆盖缺口却一句话不说就批准，等于默认「受影响但不测」是可以接受的。必须留痕。
  if (allApprove && (plan.coverageGaps || []).length && !approvalNote) {
    problems.push(`计划存在 ${(plan.coverageGaps || []).length} 条本轮覆盖缺口（受影响用例未执行），批准时必须写审批意见说明处理方式`)
  }
  if (problems.length) throw new Error(`回归计划审批未通过：\n${problems.join('\n')}`)
  const status = anyReject ? 'rejected' : allApprove ? 'approved' : 'pending'
  plan.review = Object.fromEntries(decisions.map((item) => [item.changeId, { decision: item.decision, opinion: item.opinion }]))
  plan.approval = { status, role: approver, note: String(note || '').trim(), at,
    planHash: regressionPlanHash(plan), revision: (plan.approval?.revision || 0) + 1 }
  write(path.join(dir, 'regression-plan.json'), plan)
  return { plan, status, decisions }
}

/**
 * 执行前门禁：计划必须批准、指纹版本兼容且未变、任务/用例表/版本一致。
 * 任何一项变化都要求重新审批，不能拿旧审批跑新用例。
 */
export function assertPlanExecutable(plan, { task = null } = {}) {
  if (!plan) throw new Error('缺少回归计划')
  if (plan.approval?.status !== 'approved') throw new Error(`回归计划 ${plan.planId} 未批准（当前 ${plan.approval?.status || 'pending'}），不能执行`)
  assertCurrentPlanHashVersion(plan)
  if (regressionPlanHash(plan) !== plan.approval.planHash) throw new Error(`回归计划 ${plan.planId} 在审批后被修改，审批已失效`)
  if (task) {
    if (!task.approval?.tableHash) throw new Error('任务尚未批准，不能执行回归计划')
    if (task.id && plan.taskId && String(plan.taskId) !== String(task.id)) {
      throw new Error(`回归计划 ${plan.planId} 属于任务 ${plan.taskId}，不能用于任务 ${task.id}`)
    }
    if (plan.tableHash && plan.tableHash !== task.approval.tableHash) throw new Error('回归计划审批后用例表发生变化，请重新生成并审批计划')
    if (plan.mode === 'baseline' && plan.baselineVersionId && task.version) {
      const baselineBase = String(plan.baselineVersionId).split('+')[0]
      if (baselineBase !== String(task.version)) {
        throw new Error(`回归计划基线版本 ${plan.baselineVersionId} 与任务版本 ${task.version} 不一致`)
      }
    }
    if (plan.toVersion && task.version && plan.toVersion !== task.version) throw new Error(`计划版本 ${plan.toVersion} 与任务版本 ${task.version} 不一致`)
  }
  return plan.selectedCaseIds || []
}

/** qa:continue 只执行计划内用例；计划外用例保持 NOT_RUN，不补跑、不改判。 */
export function planExecutionCases(plan, options = {}) {
  const ids = assertPlanExecutable(plan, options)
  return { caseIds: ids, excludedCaseIds: plan.excludedCaseIds || [],
    pendingReviewCaseIds: plan.pendingReviewCaseIds || [] }
}

/** 记录执行结果与计划范围的差异：少跑、多跑、跑了被排除的用例都必须显式报告。 */
export function recordRegressionRun({ planId, runId, results, traceability = '', root,
  at = new Date().toISOString() } = {}) {
  const plan = loadRegressionPlan(planId, { root })
  const dir = regressionDirOf(planId, { root })
  const file = path.join(dir, 'regression-history.json')
  const history = fs.existsSync(file) ? read(file) : { schemaVersion: 1, planId, entries: [] }
  const executed = Object.keys(results?.cases || {})
  const selected = plan.selectedCaseIds || []
  const notRun = selected.filter((id) => !executed.includes(id))
  const excludedExecuted = executed.filter((id) => (plan.excludedCaseIds || []).includes(id))
  // 「计划外」与「计划内被排除」分开报：后者是违反排除决定，前者是完全没规划到的用例。
  const unexpected = executed.filter((id) => !selected.includes(id) && !excludedExecuted.includes(id))
  const counts = executed.reduce((acc, id) => {
    const result = results.cases[id]?.result || 'UNKNOWN'
    acc[result] = (acc[result] || 0) + 1
    return acc
  }, {})
  const entry = {
    changeId: plan.changeId, regressionPlanId: plan.planId,
    selectedCaseIds: selected, excludedCaseIds: plan.excludedCaseIds || [],
    exclusionReasons: plan.exclusionReasons || {},
    approvalRevision: plan.approval?.revision || 0,
    runId, actualResults: Object.fromEntries(executed.map((id) => [id, results.cases[id]])),
    counts, notRunCaseIds: notRun, unexpectedCaseIds: unexpected, excludedButExecuted: excludedExecuted,
    traceabilitySnapshot: traceability, createdAt: at,
    scope: plan.scope, risk: plan.risk?.level || ''
  }
  history.entries.push(entry)
  write(file, history)
  return entry
}

/** 回归效率指标（C6）。缺人工标注时精确率/召回率返回 null，不用 0 冒充。 */
export function regressionMetrics({ plan, history = null, groundTruth = null } = {}) {
  if (!plan) throw new Error('regressionMetrics 需要 regression-plan.json')
  const metric = (id, label, formula, numerator, denominator, missing = '') => ({
    id, label, formula, numerator, denominator,
    value: denominator ? Number((numerator / denominator).toFixed(4)) : null,
    missing: denominator ? '' : (missing || '分母为 0 或缺测')
  })
  const selected = new Set(plan.selectedCaseIds || [])
  const impacted = new Set(plan.impactedEligibleCaseIds || [])
  const unnecessary = [...selected].filter((id) => !impacted.has(id))
  const missed = [...impacted].filter((id) => !selected.has(id))
  const truth = Array.isArray(groundTruth) ? new Set(groundTruth) : null
  const entry = history?.entries?.at(-1) || null
  const executed = entry ? Object.keys(entry.actualResults || {}) : []
  const substantive = (plan.changes || []).filter((change) => change.type !== 'UNCHANGED')
  const traced = substantive.filter((change) => (change.selectedCaseIds || []).length > 0 && change.risk?.factors?.graphComplete !== false)
  return [
    metric('regressionSelectionPrecision', '回归选择精确率',
      '选中且人工确认受影响的用例数 / 选中用例数',
      truth ? [...selected].filter((id) => truth.has(id)).length : 0, truth ? selected.size : 0,
      '缺少人工确认的受影响用例集（groundTruth）'),
    metric('regressionSelectionRecall', '回归选择召回率',
      '选中且人工确认受影响的用例数 / 人工确认受影响用例数',
      truth ? [...selected].filter((id) => truth.has(id)).length : 0, truth ? truth.size : 0,
      '缺少人工确认的受影响用例集（groundTruth）'),
    metric('impactedCaseCoverage', '受影响用例覆盖率',
      '选中的受影响用例数 / 有效受影响用例数',
      [...impacted].filter((id) => selected.has(id)).length, impacted.size, '没有有效的受影响用例'),
    metric('unnecessaryRegressionRate', '多余回归率',
      '选中但不在受影响集合中的用例数 / 选中用例数',
      unnecessary.length, selected.size, '没有选中用例'),
    metric('missedRegressionRate', '漏测回归率',
      '有效受影响但未选中的用例数 / 有效受影响用例数',
      missed.length, impacted.size, '没有有效的受影响用例'),
    metric('regressionExecutionCoverage', '计划执行覆盖率',
      '实际执行且属于计划的用例数 / 计划选中用例数',
      entry ? executed.filter((id) => selected.has(id)).length : 0, entry ? selected.size : 0, '尚无执行记录'),
    metric('changeToTestTraceCompleteness', '变更到测试追溯完整率',
      '选中用例且影响关系完整的变更数 / 需回归变更数',
      traced.length, substantive.length, '没有需回归的变更')
  ]
}
