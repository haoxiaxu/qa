/**
 * 测试资产生命周期治理（PR 5B）。
 *
 * 资产状态不是人工标签，而是由关系算出来：
 *   - 需求删了 → 依赖它的规则 OBSOLETE，用这些规则的用例 OBSOLETE；
 *   - 需求改了业务条件 → 规则 NEEDS_REVIEW，用例 NEEDS_REVIEW；
 *   - 断言解释器/元素/动作没了 → 断言 OBSOLETE 或 UNMAPPED；
 *   - 没有能力/环境 → BLOCKED；
 *   - 没有场景来源 → UNMAPPED；
 *   - 与别的资产签名完全一致 → DUPLICATE（只给合并建议，绝不自动删除）。
 *
 * 「不能只根据标题判断用例是否失效」：这里的每个结论都来自规则、预期、断言、
 * 动作、元素或证据关系，标题不参与判定。
 */
import { ORACLE_TYPES } from '../../config/oracles.mjs'
import { UI_REFS, UI_ACTION_NAMES } from '../../config/ui-contract.mjs'
import { stripFormat, similarity } from './change-text.mjs'

export const ASSET_STATUSES = Object.freeze(['ACTIVE', 'NEEDS_REVIEW', 'OBSOLETE', 'DUPLICATE', 'BLOCKED', 'UNMAPPED'])
export const ASSET_TYPES = Object.freeze(['rule', 'scenario', 'testCase', 'assertion', 'pageObject', 'ref'])
const SEVERITY = Object.freeze({ OBSOLETE: 0, BLOCKED: 1, UNMAPPED: 2, DUPLICATE: 3, NEEDS_REVIEW: 4, ACTIVE: 5 })

const keyOf = (type, id) => `${type}:${id}`
const text = (value) => String(value ?? '').trim()
const norm = (value) => stripFormat(value)

export function emptyAssetStore({ versionId = '' } = {}) {
  return { schemaVersion: 1, versionId, generatedAt: '', assets: {}, history: [], reuseDecisions: [] }
}

/** 状态变化必须带原因与时间；没有原因的状态等于没有结论。 */
export function setStatus(store, { key, type, status, reason, at, actor = 'system', requirementId = '' }) {
  if (!ASSET_STATUSES.includes(status)) throw new Error(`未知资产状态：${status}`)
  if (!ASSET_TYPES.includes(type)) throw new Error(`未知资产类型：${type}`)
  if (!text(reason)) throw new Error(`资产 ${key} 变更为 ${status} 必须写原因`)
  const current = store.assets[key]
  const previous = current?.status || ''
  store.assets[key] = {
    ...(current || { key, id: key.slice(type.length + 1), type, requirementId,
      duplicateOf: [], nearDuplicates: [], reuseOf: [], source: [] }),
    status, reason, updatedAt: at || new Date().toISOString()
  }
  if (previous !== status) {
    store.history.push({ at: at || new Date().toISOString(), key, type, from: previous, to: status, reason, actor })
  }
  return store.assets[key]
}

/** 状态优先级：一条资产同时命中多个问题时，最严重的那个决定状态。 */
function worst(candidates) {
  return [...candidates].sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status])[0] || { status: 'ACTIVE', reason: '' }
}

/** 反向关系：用例 → 规则、规则 → 需求等，避免每次全图扫描。 */
function relationsOf(graph) {
  const into = new Map()
  for (const edge of graph?.edges || []) {
    if (!into.has(edge.to)) into.set(edge.to, [])
    into.get(edge.to).push(edge)
  }
  const upstream = (nodeId, relation) => {
    const out = new Set()
    const queue = [nodeId]
    const seen = new Set(queue)
    while (queue.length) {
      const current = queue.shift()
      for (const edge of into.get(current) || []) {
        if (relation && edge.relation !== relation) continue
        if (seen.has(edge.from)) continue
        seen.add(edge.from); out.add(edge.from)
        queue.push(edge.from)
      }
    }
    return [...out]
  }
  return { upstream }
}

/** 用例引用的规则/场景/需求，全部来自真实边。 */
function caseRelations(graph, relations, testCase) {
  const node = `testCase:${testCase.id}`
  const ruleIds = relations.upstream(node, null).filter((id) => id.startsWith('rule:'))
    .map((id) => id.slice('rule:'.length))
  const scenarioIds = relations.upstream(node, null).filter((id) => id.startsWith('scenario:'))
    .map((id) => id.slice('scenario:'.length))
  return { ruleIds, scenarioIds }
}

/** 用例/预期里的元素、动作、解释器是否仍然存在。 */
function capabilityProblems(testCase) {
  const problems = []
  const assertType = text(testCase.assert?.type)
  if (assertType && !ORACLE_TYPES[assertType]) {
    problems.push({ status: 'OBSOLETE', reason: `断言解释器 ${assertType} 未注册或已下线` })
  }
  for (const expected of testCase.expected || []) {
    const ref = text(expected.check?.ref)
    if (ref && ref !== '@page' && !UI_REFS.includes(ref)) {
      problems.push({ status: 'UNMAPPED', reason: `预期 ${expected.id} 引用了未注册元素 ${ref}` })
    }
  }
  for (const step of testCase.steps || []) {
    const action = text(step.action)
    if (action && !UI_ACTION_NAMES.includes(action)) {
      problems.push({ status: 'UNMAPPED', reason: `步骤 ${step.id} 使用了未注册动作 ${action}` })
    }
  }
  return problems
}

/** 重复识别：先按签名分组，再区分「真正重复」和「相似但预期不同」。 */
export function detectDuplicates({ rules = [], cases = [], coverageMap = null, scenarios = [], assertions = [] } = {}) {
  const trueDuplicates = [], nearDuplicates = []
  const groups = []
  const signatureOfRule = (rule) => `${norm(rule.condition)}|${norm(rule.expected)}`
  const signatureOfCase = (testCase) => {
    const steps = (testCase.steps || []).map((step) => `${text(step.action)}:${JSON.stringify(step.args || {})}`).join('>')
    const checks = (testCase.expected || []).map((expected) => `${text(expected.check?.ref)}|${text(expected.check?.pred)}|${JSON.stringify(expected.check?.value ?? '')}`).join(';')
    const rulesOf = Object.values(coverageMap?.cases?.[testCase.id]?.expected || {})
      .map((item) => text(item?.ruleId)).filter(Boolean).sort().join(',')
    return `${testCase.assert?.type}|${steps}|${checks}|${rulesOf}`
  }
  const signatureOfScenario = (scenario) => `${(scenario.rules || []).slice().sort().join(',')}|${(scenario.reqs || []).slice().sort().join(',')}`

  const collect = (items, type, signature) => {
    const by = new Map()
    for (const item of items) {
      const sig = signature(item)
      if (!by.has(sig)) by.set(sig, [])
      by.get(sig).push(item)
    }
    for (const [sig, members] of by) {
      if (members.length < 2) continue
      const ids = members.map((member) => member.id || member.scenarioId)
      groups.push({ type, signature: sig, members: ids, equivalent: true })
      for (let i = 1; i < ids.length; i++) trueDuplicates.push({ type, a: ids[0], b: ids[i], signature: sig })
    }
  }
  collect(rules, 'rule', signatureOfRule)
  collect(cases, 'testCase', signatureOfCase)
  collect(scenarios, 'scenario', signatureOfScenario)
  // 断言重复必须整份规格一致（含参数/期望值），不能只看类型相同。
  collect(assertions, 'assertion', (item) => item.signature)

  // 步骤完全相同但预期/规则不同：这是「相似但不等价」，不能合并。
  const bySteps = new Map()
  for (const testCase of cases) {
    const steps = (testCase.steps || []).map((step) => `${text(step.action)}:${JSON.stringify(step.args || {})}`).join('>')
    if (!steps) continue
    if (!bySteps.has(steps)) bySteps.set(steps, [])
    bySteps.get(steps).push(testCase)
  }
  for (const members of bySteps.values()) {
    if (members.length < 2) continue
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const left = members[i], right = members[j]
        if (signatureOfCase(left) === signatureOfCase(right)) continue
        const expectedLeft = JSON.stringify(left.expected || [])
        const expectedRight = JSON.stringify(right.expected || [])
        const equivalent = expectedLeft === expectedRight && text(left.assert?.type) === text(right.assert?.type)
        nearDuplicates.push({ type: 'testCase', a: left.id, b: right.id, equivalent,
          similarity: Number(similarity(expectedLeft, expectedRight).toFixed(3)),
          reason: equivalent ? '步骤与预期一致，但规则归属不同' : '步骤接近，但预期结果或断言不同，不能直接合并' })
      }
    }
  }
  return { groups, trueDuplicates, nearDuplicates }
}

/**
 * 计算资产状态。
 *
 * @param {object} options
 * @param {object} options.snapshot 新版本快照
 * @param {object} options.graph    影响图
 * @param {Array}  options.cases
 * @param {object} [options.changeManifest]
 * @param {Array}  [options.gaps]
 * @param {object} [options.previousStore] 追加历史的上一版状态
 * @param {string} [options.now]
 */
export function evaluateAssets({ snapshot, graph, cases = [], changeManifest = null, gaps = [],
  scenarios = [], catalog = null, previousStore = null, previousCases = [], dataChecks = {},
  now = new Date().toISOString() } = {}) {
  if (!snapshot?.index) throw new Error('资产状态需要需求版本快照')
  const store = previousStore ? structuredClone(previousStore) : emptyAssetStore({ versionId: snapshot.manifest?.versionId })
  store.versionId = snapshot.manifest?.versionId || snapshot.index.version
  store.generatedAt = now
  const relations = relationsOf(graph || { edges: [] })
  const requirements = new Map((snapshot.index.requirements || []).map((req) => [req.id, req]))
  const rules = snapshot.rules?.rules || []
  const ruleById = new Map(rules.map((rule) => [rule.id, rule]))
  const scenarioById = new Map((graph?.nodes || []).filter((node) => node.type === 'scenario')
    .map((node) => [node.key, node]))
  const assertionItems = cases.map((testCase) => {
    const checks = (testCase.expected || []).map((expected) => expected.check || {})
    return { id: `${testCase.id}:${text(testCase.assert?.type) || 'missing'}`,
      signature: JSON.stringify({ assert: testCase.assert || {}, checks }) }
  })
  const duplicateResult = detectDuplicates({ rules, cases, coverageMap: graph?.coverageMap || null, scenarios,
    assertions: assertionItems })

  // 需求变化索引：一条需求可能同时有内容变化与证据变化。
  const changeByRequirement = new Map()
  for (const change of changeManifest?.changes || []) {
    for (const id of [change.requirementId, change.newRequirementId, ...(change.mergedFrom || []), ...(change.splitInto || [])].filter(Boolean)) {
      if (!changeByRequirement.has(id)) changeByRequirement.set(id, [])
      changeByRequirement.get(id).push(change)
    }
  }
  const gapByScenario = new Map()
  for (const gap of gaps) {
    for (const ruleId of gap.ruleIds || []) {
      if (!gapByScenario.has(ruleId)) gapByScenario.set(ruleId, [])
      gapByScenario.get(ruleId).push(gap)
    }
  }
  const casesByRule = new Map()
  for (const testCase of cases) {
    const { ruleIds } = caseRelations(graph, relations, testCase)
    for (const ruleId of ruleIds) {
      if (!casesByRule.has(ruleId)) casesByRule.set(ruleId, [])
      casesByRule.get(ruleId).push(testCase)
    }
  }
  const duplicateOf = new Map()
  for (const item of duplicateResult.trueDuplicates) {
    if (!duplicateOf.has(keyOf(item.type, item.b))) duplicateOf.set(keyOf(item.type, item.b), [])
    duplicateOf.get(keyOf(item.type, item.b)).push(item.a)
  }
  const nearOf = new Map()
  for (const item of duplicateResult.nearDuplicates) {
    for (const id of [item.a, item.b]) {
      if (!nearOf.has(keyOf('testCase', id))) nearOf.set(keyOf('testCase', id), [])
      nearOf.get(keyOf('testCase', id)).push(item)
    }
  }

  // 上一版存在、本版不再出现的规则：需求被删就失效，否则至少不能算 ACTIVE。
  for (const asset of Object.values(previousStore?.assets || {})) {
    if (asset.type !== 'rule' || ruleById.has(asset.id)) continue
    const changes = changeByRequirement.get(asset.requirementId) || []
    const deleted = changes.some((change) => change.type === 'DELETED')
    setStatus(store, { key: keyOf('rule', asset.id), type: 'rule', status: deleted ? 'OBSOLETE' : 'UNMAPPED',
      reason: deleted ? `所属需求 ${asset.requirementId} 已删除，旧规则不再进入回归集` : '规则不在当前版本规则集中',
      at: now, requirementId: asset.requirementId })
    ruleStatus.set(asset.id, deleted ? 'OBSOLETE' : 'UNMAPPED')
  }

  // 规则
  const ruleStatus = new Map()
  for (const rule of rules) {
    const candidates = []
    const requirement = requirements.get(rule.requirementId) || null
    const changes = changeByRequirement.get(rule.requirementId) || []
    if (!requirement) {
      candidates.push({ status: 'UNMAPPED', reason: `规则指向的需求 ${rule.requirementId || '(空)'} 在新版本中不存在` })
    }
    if (changes.some((change) => change.type === 'DELETED')) {
      candidates.push({ status: 'OBSOLETE', reason: `所属需求 ${rule.requirementId} 已删除` })
    }
    const needsReview = changes.find((change) => ['MODIFIED', 'MERGED', 'SPLIT', 'EVIDENCE_CHANGED'].includes(change.type)
      || (change.type === 'RENAMED' && change.businessChange === 'yes'))
    if (needsReview) {
      candidates.push({ status: 'NEEDS_REVIEW', reason: `需求发生「${needsReview.typeLabel || needsReview.type}」，规则必须复核` })
    }
    if (rule.status === 'toConfirm') candidates.push({ status: 'NEEDS_REVIEW', reason: '规则本身仍为待确认状态' })
    if (rule.status === 'risk') candidates.push({ status: 'NEEDS_REVIEW', reason: '规则本身标记为风险项' })
    if (gapByScenario.has(rule.id)) {
      candidates.push({ status: 'BLOCKED', reason: `缺少能力/环境：${gapByScenario.get(rule.id).map((gap) => gap.requiredCapability || '未说明').join('、')}` })
    }
    if (duplicateOf.has(keyOf('rule', rule.id))) {
      candidates.push({ status: 'DUPLICATE', reason: `与 ${duplicateOf.get(keyOf('rule', rule.id)).join('、')} 的规则签名完全一致` })
    }
    const chosen = worst(candidates)
    ruleStatus.set(rule.id, chosen.status)
    setStatus(store, { key: keyOf('rule', rule.id), type: 'rule', status: chosen.status,
      reason: chosen.reason || '关系完整，规则有效', at: now, requirementId: rule.requirementId })
    store.assets[keyOf('rule', rule.id)].caseIds = (casesByRule.get(rule.id) || []).map((testCase) => testCase.id)
  }

  // 场景
  for (const scenario of (graph?.nodes || []).filter((node) => node.type === 'scenario')) {
    const scenarioRules = (graph.edges || []).filter((edge) => edge.to === `scenario:${scenario.key}` && edge.relation === 'verifiedBy')
      .map((edge) => edge.from.slice('rule:'.length))
    const statuses = scenarioRules.map((ruleId) => ruleStatus.get(ruleId) || 'UNMAPPED')
    const ownCases = (graph.edges || []).filter((edge) => edge.from === `scenario:${scenario.key}` && edge.relation === 'instantiatedBy')
      .map((edge) => edge.to.slice('testCase:'.length))
    const candidates = []
    if (scenarioRules.length && statuses.every((status) => status === 'OBSOLETE')) {
      candidates.push({ status: 'OBSOLETE', reason: '场景下所有规则均已失效' })
    }
    if (statuses.some((status) => status === 'NEEDS_REVIEW')) {
      candidates.push({ status: 'NEEDS_REVIEW', reason: '场景依赖的规则需要复核' })
    }
    if (!ownCases.length && !scenarioRules.some((ruleId) => gapByScenario.has(ruleId))) {
      candidates.push({ status: 'UNMAPPED', reason: '场景没有用例，也没有登记能力缺口' })
    }
    if (duplicateOf.has(keyOf('scenario', scenario.key))) {
      candidates.push({ status: 'DUPLICATE', reason: `与 ${duplicateOf.get(keyOf('scenario', scenario.key)).join('、')} 场景签名一致` })
    }
    const chosen = worst(candidates)
    setStatus(store, { key: keyOf('scenario', scenario.key), type: 'scenario', status: chosen.status,
      reason: chosen.reason || '场景与规则、用例关系完整', at: now })
  }

  // 用例：本版用例 + 上一版遗留用例。遗留用例同样要能被判失效，否则「删需求」后旧用例会消失得无影无踪。
  const currentIds = new Set(cases.map((testCase) => testCase.id))
  const allCases = [...cases, ...previousCases.filter((testCase) => !currentIds.has(testCase.id))]
  for (const testCase of allCases) {
    const isHistorical = !currentIds.has(testCase.id)
    const { ruleIds, scenarioIds } = caseRelations(graph, relations, testCase)
    const statuses = ruleIds.map((ruleId) => ruleStatus.get(ruleId) || 'UNMAPPED')
    const candidates = []
    if (isHistorical) {
      const missing = (testCase.reqs || []).every((requirementId) => !requirements.has(requirementId))
      candidates.push({ status: missing ? 'OBSOLETE' : 'UNMAPPED',
        reason: missing ? `用例所属需求 ${(testCase.reqs || []).join('、')} 已不在当前版本` : '用例不在当前版本用例集中，需人工确认是否保留' })
    }
    if (dataChecks[testCase.id]?.valid === false) {
      candidates.push({ status: 'NEEDS_REVIEW', reason: `测试数据失效：${dataChecks[testCase.id].reason || '未说明'}` })
    }
    if (ruleIds.length && statuses.every((status) => status === 'OBSOLETE')) {
      candidates.push({ status: 'OBSOLETE', reason: `用例只验证已失效规则：${ruleIds.join('、')}` })
    }
    if (statuses.some((status) => status === 'NEEDS_REVIEW')) {
      candidates.push({ status: 'NEEDS_REVIEW', reason: '用例依赖的规则需要复核，预期结果可能已失效' })
    }
    candidates.push(...capabilityProblems(testCase))
    if (!scenarioIds.length) candidates.push({ status: 'UNMAPPED', reason: '用例没有场景来源，无法证明追溯链' })
    if (ruleIds.some((ruleId) => gapByScenario.has(ruleId))) {
      candidates.push({ status: 'BLOCKED', reason: '用例依赖的规则登记了能力/环境缺口' })
    }
    // 需求编号变化时，用例仍引用旧编号：历史关联没丢，但用例表必须修订后才能执行。
    const aliased = (testCase.reqs || []).filter((requirementId) => graph?.aliases?.[requirementId])
    if (aliased.length) {
      candidates.push({ status: 'NEEDS_REVIEW', reason: `用例引用旧需求编号 ${aliased.join('、')}，需更新为新编号` })
    }
    if (duplicateOf.has(keyOf('testCase', testCase.id))) {
      candidates.push({ status: 'DUPLICATE', reason: `与 ${duplicateOf.get(keyOf('testCase', testCase.id)).join('、')} 的步骤、预期与规则归属完全一致` })
    }
    const chosen = worst(candidates)
    setStatus(store, { key: keyOf('testCase', testCase.id), type: 'testCase', status: chosen.status,
      reason: chosen.reason || '规则、场景、断言关系完整', at: now,
      requirementId: testCase.reqs?.[0] || '' })
    const asset = store.assets[keyOf('testCase', testCase.id)]
    asset.ruleIds = ruleIds
    asset.scenarioIds = scenarioIds
    asset.nearDuplicates = nearOf.get(keyOf('testCase', testCase.id)) || []
    asset.reqIds = testCase.reqs || []
  }

  // 断言：解释器/元素/动作是唯一判定依据，不看标题。
  for (const testCase of allCases) {
    const assertType = text(testCase.assert?.type)
    const id = keyOf('assertion', `${testCase.id}:${assertType || 'missing'}`)
    const candidates = []
    if (!assertType || !ORACLE_TYPES[assertType]) {
      candidates.push({ status: 'OBSOLETE', reason: `断言解释器 ${assertType || '(空)'} 不存在` })
    }
    const badRef = (testCase.expected || []).map((expected) => text(expected.check?.ref))
      .find((ref) => ref && ref !== '@page' && !UI_REFS.includes(ref))
    if (badRef) candidates.push({ status: 'UNMAPPED', reason: `断言引用未注册元素 ${badRef}` })
    const badAction = (testCase.steps || []).map((step) => text(step.action)).find((action) => action && !UI_ACTION_NAMES.includes(action))
    if (badAction) candidates.push({ status: 'UNMAPPED', reason: `断言依赖未注册动作 ${badAction}` })
    const chosen = worst(candidates)
    if (duplicateOf.has(keyOf('assertion', `${testCase.id}:${assertType || 'missing'}`))) {
      candidates.push({ status: 'DUPLICATE', reason: `与 ${duplicateOf.get(keyOf('assertion', `${testCase.id}:${assertType || 'missing'}`)).join('、')} 的断言规格完全一致` })
    }
    const finalChoice = worst(candidates)
    setStatus(store, { key: id, type: 'assertion', status: finalChoice.status,
      reason: finalChoice.reason || '断言解释器与元素/动作均在契约内', at: now })
  }

  // 页面对象与元素：被引用但已不在目录/契约中 → UNMAPPED。
  const knownPages = new Set(catalog?.pages || [])
  const currentPageKeys = new Set()
  for (const node of (graph?.nodes || []).filter((item) => item.type === 'pageObject' && !item.key.startsWith('缺口:'))) {
    currentPageKeys.add(node.key)
    const known = !knownPages.size || knownPages.has(node.key)
    setStatus(store, { key: keyOf('pageObject', node.key), type: 'pageObject', status: known ? 'ACTIVE' : 'UNMAPPED',
      reason: known ? '页面对象被用例引用且仍在能力目录中' : '页面对象已不在能力目录中，引用它的用例不可直接执行', at: now })
  }
  // 上一版有、本版目录没有的页面对象：不能因为「本版没人引用」就悄悄消失。
  for (const asset of Object.values(previousStore?.assets || {})) {
    if (asset.type !== 'pageObject' || currentPageKeys.has(asset.id)) continue
    if (catalog?.pages && !catalog.pages.includes(asset.id)) {
      setStatus(store, { key: keyOf('pageObject', asset.id), type: 'pageObject', status: 'UNMAPPED',
        reason: '页面对象从能力目录移除，依赖它的历史资产需重新定位', at: now })
    }
  }
  for (const node of (graph?.nodes || []).filter((item) => item.type === 'ref')) {
    const known = UI_REFS.includes(node.key)
    setStatus(store, { key: keyOf('ref', node.key), type: 'ref', status: known ? 'ACTIVE' : 'UNMAPPED',
      reason: known ? '元素仍在注册表中' : '元素已从注册表移除', at: now })
  }

  store.duplicates = duplicateResult
  store.counts = Object.values(store.assets).reduce((acc, asset) => ({ ...acc, [asset.status]: (acc[asset.status] || 0) + 1 }), {})
  return store
}

/**
 * 复用建议：新需求先检索历史资产，只给建议，不改原资产。
 * 不可复用的情况必须写明原因，尤其是 OBSOLETE 断言与跨模块页面定位。
 */
export function reuseSuggestions({ newRequirements = [], store, snapshot, graph, cases = [], limit = 5 } = {}) {
  const rules = snapshot?.rules?.rules || []
  const ruleById = new Map(rules.map((rule) => [rule.id, rule]))
  const requirements = new Map((snapshot?.index?.requirements || []).map((req) => [req.id, req]))
  const suggestions = []
  for (const requirement of newRequirements) {
    const candidates = []
    const rejected = []
    for (const asset of Object.values(store.assets || {})) {
      if (asset.type !== 'rule') continue
      const rule = ruleById.get(asset.id)
      const owner = rule ? requirements.get(rule.requirementId) : null
      if (!rule || !owner) continue
      const score = similarity(requirement.text, `${owner.text} ${rule.condition} ${rule.expected}`)
      if (score < 0.35) continue
      if (owner.module !== requirement.module) {
        rejected.push({ assetId: asset.id, type: 'rule', reason: `跨模块复用不适用页面定位：${owner.module} → ${requirement.module}` })
        continue
      }
      if (asset.status !== 'ACTIVE') {
        rejected.push({ assetId: asset.id, type: 'rule', reason: `资产状态为 ${asset.status}：${asset.reason}` })
        continue
      }
      candidates.push({ assetId: asset.id, type: 'rule', score: Number(score.toFixed(3)),
        adjustments: {
          preconditions: ['按新需求补充前置条件（历史资产的前置条件不自动继承）'],
          expected: rule.expected ? [`复核预期结果是否仍为「${rule.expected}」`] : []
        } })
    }
    const reusableCases = cases.filter((testCase) => {
      const reqs = (testCase.reqs || []).map((id) => requirements.get(id)).filter(Boolean)
      return reqs.some((req) => req.module === requirement.module && similarity(requirement.text, req.text) >= 0.35)
    }).slice(0, limit).map((testCase) => {
      const asset = store.assets[keyOf('testCase', testCase.id)]
      if (asset && asset.status !== 'ACTIVE') {
        rejected.push({ assetId: testCase.id, type: 'testCase', reason: `资产状态为 ${asset.status}：${asset.reason}` })
        return null
      }
      return { assetId: testCase.id, type: 'testCase', score: 0.5,
        adjustments: { preconditions: testCase.preconditions || [], expected: (testCase.expected || []).map((item) => item.text) } }
    }).filter(Boolean)
    suggestions.push({
      newRequirementId: requirement.id, newRequirementText: requirement.text, module: requirement.module,
      reusableRules: candidates.sort((a, b) => b.score - a.score).slice(0, limit),
      reusableScenarios: [], reusableCases,
      rejected,
      // 复用必须建立新版本，原资产不动；这里只登记计划，等待人工确认。
      newVersionSuffix: `@reuse-${requirement.id}`,
      approval: 'pending', decision: '', opinion: '', at: ''
    })
  }
  return suggestions
}

/** 人工确认复用：接受时登记新版本与关联，拒绝时保留原因；两种情况都不删除原资产。 */
export function decideReuse(suggestion, { decision, opinion = '', at = new Date().toISOString() } = {}) {
  if (!['接受复用', '拒绝复用'].includes(decision)) throw new Error(`复用结论必须为「接受复用」或「拒绝复用」：${decision || '空'}`)
  if (decision === '拒绝复用' && !text(opinion)) throw new Error('拒绝复用必须写原因')
  const assets = [...suggestion.reusableRules, ...suggestion.reusableScenarios, ...suggestion.reusableCases]
  return {
    ...suggestion, approval: decision === '接受复用' ? 'approved' : 'rejected', decision, opinion, at,
    versions: decision === '接受复用' ? assets.map((asset) => ({ assetId: asset.assetId, type: asset.type,
      newVersion: `${asset.assetId}${suggestion.newVersionSuffix}`, basedOn: asset.assetId,
      linkedRequirement: suggestion.newRequirementId })) : [],
    nonReusable: suggestion.rejected
  }
}

/** 资产治理指标（B6）：全部从资产状态与关系计算，模型不参与打分。 */
export function assetMetrics({ store, graph, suggestions = [] } = {}) {
  if (!store?.assets) throw new Error('assetMetrics 需要 asset-status.json')
  const assets = Object.values(store.assets)
  const metric = (id, label, formula, numerator, denominator, missing = '') => ({
    id, label, formula, numerator, denominator,
    value: denominator ? Number((numerator / denominator).toFixed(4)) : null,
    missing: denominator ? '' : (missing || '分母为 0 或缺测')
  })
  const byStatus = (status) => assets.filter((asset) => asset.status === status).length
  const assertions = assets.filter((asset) => asset.type === 'assertion')
  const caseAssets = assets.filter((asset) => asset.type === 'testCase')
  const tracedCases = caseAssets.filter((asset) => (asset.scenarioIds || []).length > 0 && (asset.ruleIds || []).length > 0)
  const candidates = suggestions.flatMap((item) => [...item.reusableRules, ...item.reusableScenarios, ...item.reusableCases])
  const proposed = suggestions.length
  return [
    metric('activeAssetRate', '有效资产率', 'ACTIVE 资产数 / 全部资产数', byStatus('ACTIVE'), assets.length),
    metric('obsoleteAssetRate', '失效资产率', 'OBSOLETE 资产数 / 全部资产数', byStatus('OBSOLETE'), assets.length),
    metric('duplicateAssetRate', '重复资产率', 'DUPLICATE 资产数 / 全部资产数', byStatus('DUPLICATE'), assets.length),
    metric('staleAssertionRate', '失效断言率', 'OBSOLETE/UNMAPPED 断言数 / 全部断言数',
      assertions.filter((asset) => ['OBSOLETE', 'UNMAPPED'].includes(asset.status)).length, assertions.length,
      '没有断言资产'),
    metric('reusableAssetRate', '可复用资产率', '状态 ACTIVE 的复用候选数 / 全部复用候选数',
      candidates.length, candidates.length + new Set(suggestions.flatMap((item) => item.rejected)
        .map((item) => `${item.type}:${item.assetId}`)).size,
      '没有新需求或没有复用候选'),
    metric('assetTraceabilityRate', '资产追溯完整率', '有场景与规则来源的用例资产数 / 全部用例资产数',
      tracedCases.length, caseAssets.length, '没有用例资产'),
    metric('approvedReuseRate', '复用通过率', '已批准复用建议数 / 提出的复用建议数',
      suggestions.filter((item) => item.approval === 'approved').length, proposed, '没有复用建议')
  ]
}

/** 只有 ACTIVE 资产允许进入正式回归集；其他状态必须走复核/补能力/合并确认。 */
export function regressionEligible(store, { types = ['testCase'] } = {}) {
  return Object.values(store?.assets || {})
    .filter((asset) => types.includes(asset.type) && asset.status === 'ACTIVE')
    .map((asset) => asset.id)
}

export { keyOf as assetKeyOf, text as assetText }

/**
 * 从执行结果推导测试数据有效性（PR 5D 整改）。
 *
 * 以前 dataChecks 只能由调用方手写，实际没人写，于是「测试数据失效」这条资产状态永远不触发。
 * 现在直接读批次结果里的 BLOCKED：只有原因与数据/样本/记录有关的才算数据失效；
 * 账号、TOKEN、登录属于环境问题，记成数据失效会把环境缺口从治理视图里抹掉。
 *
 * @param {Array<{runId?: string, cases?: Record<string, {result?: string, error?: string}>}>} runs
 * @returns {Record<string, {valid: false, reason: string}>}
 */
export function dataChecksFromRuns(runs = []) {
  const out = {}
  for (const run of runs) {
    for (const [id, item] of Object.entries(run?.cases || {})) {
      if (!item || item.result !== 'BLOCKED') continue
      const reason = String(item.error || '')
      if (!/数据|样本|记录|fixture|记录 ID/i.test(reason)) continue
      if (/账号|TOKEN|token|登录/i.test(reason)) continue
      out[id] = { valid: false, reason: `执行批次 ${run.runId || '-'} 前置缺失：${reason.slice(0, 120)}` }
    }
  }
  return out
}
