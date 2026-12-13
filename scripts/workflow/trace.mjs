/**
 * 追溯链校验：documentBlock → requirement → rule → scenario → case → expected → assertion。
 *
 * 为什么单独一个模块：`validateCases` 只看「需求编号有没有被引用」，它证明不了
 * 「这条规则被这条断言验过」。上一版 coverage-map.json 还是在校验**之后**才生成，
 * 等于交卷之后再写答题卡：内容对不对没人检查。
 *
 * 这里全部是纯函数，入参都是磁盘上的 JSON（rules/plan/coverage-map/...），
 * 不读文件、不写文件，便于单测直接构造反例。
 */
import { checkBelongsToOracle } from '../../config/oracle-checks.mjs'
import { ORACLE_TYPES } from '../../config/oracles.mjs'
import { executionModeOf } from '../../src/domain/case-model.mjs'

const text = (value) => String(value ?? '').trim()
const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** 规则声明的检查标识是否属于该用例的断言能力。 */
export function checkMatchesAssert(check, testCase) {
  const mode = executionModeOf(testCase)
  if (mode !== 'script') return check === `${mode}.verify` ? { ok: true } : { ok: false, reason: `设计验证标识必须为 ${mode}.verify` }
  const assertType = text(testCase?.assert?.type)
  const result = checkBelongsToOracle(check, assertType)
  if (!result.ok) return result
  if (!ORACLE_TYPES[assertType]) return { ok: false, reason: `断言 ${assertType} 未在 config/oracles.mjs 注册` }
  if (assertType !== 'ui.expect') {
    // 具名解释器：每条 expected 都必须 verifies 绑定同一个解释器。
    const expected = Array.isArray(testCase.expected) ? testCase.expected : []
    if (!expected.length) return { ok: false, reason: `${testCase.id || ''} 没有预期，无法绑定 ${assertType}` }
    for (const item of expected) {
      if (text(item.verifies) !== assertType) {
        return { ok: false, reason: `预期 ${item.id || '(空)'} 的 verifies=${item.verifies || '(空)'} 与 assert.type=${assertType} 不一致` }
      }
    }
  }
  return { ok: true }
}

/**
 * 检查映射的一条记录：既兼容旧的字符串写法（`E1: "ui.expect"`），
 * 也接受带 ruleId 的对象写法（`E1: {check:"ui.expect", ruleId:"RULE-0001-02"}`）。
 *
 * 为什么必须支持 ruleId：一个场景里有两条规则时，旧写法只能证明「这条用例用了
 * ui.expect」，证明不了「E1 验的是规则 01，E2 验的是规则 02」。审核表上看起来
 * 每条规则都有预期，实际上是把场景里所有预期整片关联给了所有规则。
 */
function checkEntryOf(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return { check: text(value.check), ruleId: text(value.ruleId) }
  }
  return { check: text(value), ruleId: '' }
}

/**
 * 由「fingerprint → scenarioId」与「fingerprint → 预期检查映射」生成任务级覆盖率映射。
 * 编号在合并阶段才分配，所以入参是**已编号**的用例。
 *
 * 记录的不只是 type：ui.expect 的 ref/pred/value 与具名解释器的 verifies 一并落盘，
 * 后续校验才能发现「映射说验了 hidden，实际断言是 visible」。
 * 模型显式声明的 ruleId 也原样落盘——这是规则级追溯唯一可信的来源。
 */
export function buildCoverageMap({ cases, mapping = [], checks = [] } = {}) {
  const scenarioOf = new Map((mapping || []).map((item) => [text(item.fingerprint), text(item.scenarioId)]))
  const checksOf = new Map((checks || []).map((item) => [text(item.fingerprint), item.checks || {}]))
  const entries = {}
  for (const testCase of cases || []) {
    const fingerprint = text(testCase.fingerprint)
    const expected = {}
    for (const item of testCase.expected || []) {
      const declared = checkEntryOf((checksOf.get(fingerprint) || {})[item.id])
      const checkId = declared.check || (executionModeOf(testCase) !== 'script' ? `${executionModeOf(testCase)}.verify` : '')
      const ruleId = declared.ruleId || text(item.ruleId)
      const record = { check: checkId }
      if (ruleId) record.ruleId = ruleId
      if (item.check && typeof item.check === 'object') {
        record.ref = item.check.ref
        record.pred = item.check.pred
        if (item.check.value !== undefined) record.value = item.check.value
      }
      if (item.verifies) record.verifies = text(item.verifies)
      expected[item.id] = record
    }
    entries[testCase.id] = { scenarioId: scenarioOf.get(fingerprint) || '', assertType: text(testCase.assert?.type), executionMode: executionModeOf(testCase), expected }
  }
  return { schemaVersion: 1, cases: entries }
}

/** 场景 → 用例/缺口的归属统计（scenarioId 只在映射里，不在 schemaVersion 2 用例里）。 */
export function scenarioOwnership(plan, coverageMap = {}, gaps = []) {
  const owned = new Map()
  for (const scenario of plan?.scenarios || []) owned.set(text(scenario.id), { caseIds: [], gaps: [] })
  for (const [caseId, entry] of Object.entries(coverageMap?.cases || {})) {
    const id = text(entry?.scenarioId)
    if (id && owned.has(id)) owned.get(id).caseIds.push(caseId)
  }
  for (const gap of gaps) {
    const id = text(gap.scenarioId)
    if (id && owned.has(id)) owned.get(id).gaps.push(gap.requiredCapability || gap.kind || 'gap')
  }
  return owned
}

/**
 * coverage-map 校验：必须证明「每个预期 ID 都对应真实断言」，而不是只比 assert.type。
 */
export function validateCoverageMap(map, { cases = [], plan, rules = [], gaps = [], requirements = [], coverage = null } = {}) {
  const problems = []
  const exported = map && typeof map === 'object' ? map.cases || {} : {}
  const knownScenarios = new Set((plan?.scenarios || []).map((scenario) => text(scenario.id)))
  const knownRequirements = new Set((requirements || []).map((requirement) => text(requirement.id)))
  const byId = new Map((cases || []).map((testCase) => [testCase.id, testCase]))
  // 规则覆盖状态：只有「可执行」的规则才有资格要求用例给出绑定预期；
  // 缺能力/缺环境/待确认/缺场景本来就该以缺口形式存在，不能逼用例编一条断言出来。
  const coverageOf = new Map(((coverage && coverage.rules) || []).map((row) => [text(row.ruleId), row]))
  const gapByScenario = new Map()
  for (const gap of gaps) {
    const key = text(gap.scenarioId)
    if (!gapByScenario.has(key)) gapByScenario.set(key, [])
    gapByScenario.get(key).push(gap)
  }

  if (Object.keys(exported).length !== byId.size) {
    problems.push(`coverage-map 覆盖 ${Object.keys(exported).length} 条用例，models.json 有 ${byId.size} 条`)
  }
  for (const [caseId, entry] of Object.entries(exported)) {
    const testCase = byId.get(caseId)
    if (!testCase) { problems.push(`coverage-map 引用了不存在的用例 ${caseId}`); continue }
    const scenarioId = text(entry?.scenarioId)
    // 1) 不允许无场景来源的用例
    if (!scenarioId) { problems.push(`${caseId}：coverage-map 没有 scenarioId，用例没有场景来源`); continue }
    if (!knownScenarios.has(scenarioId)) { problems.push(`${caseId}：映射到不存在的场景 ${scenarioId}`); continue }
    const scenario = (plan.scenarios || []).find((item) => text(item.id) === scenarioId)
    // 2) 用例引用的需求必须都在场景里，不能拿别的需求来凑覆盖
    for (const req of testCase.reqs || []) {
      if (!(scenario.reqs || []).map(text).includes(text(req))) problems.push(`${caseId}：需求 ${req} 不在场景 ${scenarioId} 的 reqs 内`)
      if (knownRequirements.size && !knownRequirements.has(text(req))) problems.push(`${caseId}：需求 ${req} 不在任务索引内`)
    }
    const rulesOfScenario = (scenario.rules || []).map(text)
    const rulesOfCase = (rules || []).filter((rule) => (testCase.reqs || []).map(text).includes(text(rule.requirementId)))
    const relevant = rulesOfCase.filter((rule) => rulesOfScenario.includes(text(rule.id)))
    if (rulesOfScenario.length && !relevant.length) {
      problems.push(`${caseId}：场景 ${scenarioId} 没有与用例需求匹配的规则`)
    }
    // 3) assert.type 必须与映射记录一致（映射被手改时这里会红）
    const assertType = text(testCase.assert?.type)
    if (text(entry.assertType) !== assertType) {
      problems.push(`${caseId}：coverage-map 记录 assert.type=${entry.assertType || '(空)'}，实际为 ${assertType || '(空)'}`)
    }
    const expected = Array.isArray(testCase.expected) ? testCase.expected : []
    const recorded = entry.expected && typeof entry.expected === 'object' ? entry.expected : {}
    const expectedIds = expected.map((item) => text(item.id))
    // 规则 → 预期 的绑定：显式 ruleId 优先；单规则场景允许隐式归属（唯一，不会串）。
    const boundByRule = new Map()
    const bind = (ruleId, expectedId) => {
      if (!ruleId) return
      if (!boundByRule.has(ruleId)) boundByRule.set(ruleId, [])
      boundByRule.get(ruleId).push(expectedId)
    }
    const unbound = []
    for (const id of expectedIds) {
      if (!(id in recorded)) problems.push(`${caseId}：预期 ${id} 在 coverage-map 里没有检查映射`)
      const declared = text(recorded[id]?.ruleId)
      if (!declared) { unbound.push(id); continue }
      if (rulesOfScenario.length && !rulesOfScenario.includes(declared)) {
        problems.push(`${caseId}：预期 ${id} 声明属于规则 ${declared}，该规则不在场景 ${scenarioId} 的规则内`)
        continue
      }
      bind(declared, id)
    }
    if (rulesOfScenario.length === 1) for (const id of expectedIds) bind(rulesOfScenario[0], id)
    // 多规则场景不声明 ruleId = 无法证明这条预期验的是哪条规则。
    // 旧实现把场景里所有预期整片关联给所有规则，于是「每条规则都有预期」，
    // 但没有任何一条断言真正验过其中某条规则——这正是本阶段要堵的口子。
    if (rulesOfScenario.length > 1 && unbound.length) {
      problems.push(`${caseId}：场景 ${scenarioId} 有 ${rulesOfScenario.length} 条规则，预期 ${unbound.join('、')} 必须逐条声明所属 ruleId，不能把全部预期关联给所有规则`)
    }
    for (const id of Object.keys(recorded)) {
      // 4) expected ID 必须真实存在
      if (!expectedIds.includes(id)) { problems.push(`${caseId}：coverage-map 引用了不存在的预期 ${id}`); continue }
      const item = expected.find((expectedItem) => text(expectedItem.id) === id)
      if (item.ruleId && text(item.ruleId) !== text(recorded[id].ruleId)) problems.push(`${caseId}：预期 ${id} 的规则绑定与审核模型不一致`)
      const checkId = text(recorded[id].check)
      if (!checkId) { problems.push(`${caseId}：预期 ${id} 的检查标识为空`); continue }
      const belongs = checkMatchesAssert(checkId, testCase)
      if (!belongs.ok) problems.push(`${caseId}：预期 ${id} 的${belongs.reason}`)
      if (executionModeOf(testCase) !== 'script') {
        // Design-time binding only. Actual checks are appended by the runtime after execution.
      } else if (assertType === 'ui.expect') {
        // 5) 声明式断言必须逐字段核对：映射里的 ref/pred/value 就是实际 check，不能只比 type
        const actual = item.check
        if (!actual || typeof actual !== 'object') { problems.push(`${caseId}：预期 ${id} 缺少可执行 check`); continue }
        if (text(recorded[id].ref) !== text(actual.ref)) problems.push(`${caseId}：预期 ${id} 的 ref=${recorded[id].ref || '(空)'} 与实际 ${actual.ref || '(空)'} 不一致`)
        if (text(recorded[id].pred) !== text(actual.pred)) problems.push(`${caseId}：预期 ${id} 的 pred=${recorded[id].pred || '(空)'} 与实际 ${actual.pred || '(空)'} 不一致`)
        if (!sameJson(recorded[id].value ?? null, actual.value ?? null)) problems.push(`${caseId}：预期 ${id} 的 value 与实际 check.value 不一致`)
      } else {
        // 6) 具名 Oracle：verifies 必须与 assert.type 一致
        if (text(recorded[id].verifies) !== text(item.verifies)) {
          problems.push(`${caseId}：预期 ${id} 的 verifies=${recorded[id].verifies || '(空)'} 与实际 ${item.verifies || '(空)'} 不一致`)
        }
      }
    }
    // 7) 规则声明的检查必须能在该用例的预期里找到落地
    const mappedChecks = Object.values(recorded).map((item) => text(item.check)).filter(Boolean)
    for (const rule of relevant) {
      // 7a) 可执行规则必须有「绑定到它」的预期。只比 assert.type 只能证明用例用了同一类断言，
      // 证明不了这条规则被验过；多规则场景里这一点尤其致命。
      const status = text(coverageOf.get(text(rule.id))?.status)
      if (status === '可执行' && !(boundByRule.get(text(rule.id)) || []).length) {
        problems.push(`规则 ${rule.id} 标了可执行，但用例 ${caseId} 没有任何预期绑定到它（规则与断言映射不真实）`)
      }
      for (const check of rule.checks || []) {
        if (executionModeOf(testCase) !== 'script') continue
        const value = text(check)
        if (!value) continue
        if (!mappedChecks.some((mapped) => mapped === value || mapped.startsWith(`${value}.`))) {
          problems.push(`${caseId}：规则 ${rule.id} 的检查 ${value} 没有落到任何预期`)
        }
      }
    }
  }
  // 8) 场景归属：每个场景要么一条用例，要么一个缺口，不能两边都有、也不能都没有
  for (const [scenarioId, entry] of scenarioOwnership(plan, map, gaps)) {
    const gapCount = (gapByScenario.get(scenarioId) || []).length
    if (!entry.caseIds.length && !gapCount) problems.push(`场景 ${scenarioId} 既没有用例也没有缺口`)
    if (entry.caseIds.length && gapCount) problems.push(`场景 ${scenarioId} 同时有用例和缺口`)
  }
  if (problems.length) throw new Error(`追溯链校验未通过：\n${problems.join('\n')}`)
  return map
}

/**
 * 规则 → 场景 的缺口登记：没有场景的规则必须在 plan.ruleGaps 里说清原因，
 * 不能靠「覆盖表自动算出缺场景」替模型补一条理由。
 */
export function validateRuleScenarios(plan, rules = []) {
  const problems = []
  const covered = new Set((plan?.scenarios || []).flatMap((scenario) => (scenario.rules || []).map(text)))
  const declared = new Map()
  for (const gap of plan?.ruleGaps || []) {
    const id = text(gap?.ruleId ?? gap?.rule)
    if (!id) { problems.push('ruleGaps 里有条目缺少 ruleId'); continue }
    if (!text(gap.reason)) problems.push(`规则缺口 ${id} 没有写原因`)
    declared.set(id, gap)
  }
  for (const rule of rules || []) {
    const id = text(rule.id)
    if (covered.has(id)) continue
    const gap = declared.get(id)
    if (!gap) problems.push(`规则 ${id} 没有对应场景，也没有在 plan.ruleGaps 记录缺口`)
    else if (gap.requirementId && text(gap.requirementId) !== text(rule.requirementId)) {
      problems.push(`规则 ${id} 的缺口登记需求 ${gap.requirementId} 与实际 ${rule.requirementId} 不一致`)
    }
  }
  return problems
}

/**
 * 规则验证对照（审核 Excel 用）：按真实 scenarioId / fingerprint 关系生成，不按需求编号偷懒关联。
 *
 * 关键点：预期只挂到它**声明所属**的规则上。多规则场景里，一条用例的 E1/E2 可能分别验两条
 * 规则；旧实现把 E1、E2 同时挂给两条规则，看上去「每条规则都有预期」，实际谁都没被验。
 */
export function ruleTraceRows({ rules = [], plan, coveragePlan, coverageMap, gaps = [], cases = [], requirements = [], evidence = null } = {}) {
  const evidenceById = new Map(((evidence?.items) || []).map((item) => [text(item.evidenceId), item]))
  const requirementOf = new Map((requirements || []).map((requirement) => [text(requirement.id), requirement]))
  const caseById = new Map((cases || []).map((testCase) => [testCase.id, testCase]))
  const scenarioById = new Map((plan?.scenarios || []).map((scenario) => [text(scenario.id), scenario]))
  const byRule = new Map()
  const recordOf = (ruleId) => {
    if (!byRule.has(ruleId)) byRule.set(ruleId, { scenarios: [], cases: [], expected: [], checks: [], unbound: [] })
    return byRule.get(ruleId)
  }
  for (const [caseId, entry] of Object.entries(coverageMap?.cases || {})) {
    if (!caseById.has(caseId)) continue
    const scenario = scenarioById.get(text(entry?.scenarioId))
    if (!scenario) continue
    const scenarioId = text(scenario.id)
    const rulesOfScenario = (scenario.rules || []).map(text).filter(Boolean)
    for (const ruleId of rulesOfScenario) {
      const record = recordOf(ruleId)
      if (!record.scenarios.includes(scenarioId)) record.scenarios.push(scenarioId)
    }
    for (const [expectedId, item] of Object.entries(entry.expected || {})) {
      if (!text(item.check)) continue
      const declared = text(item.ruleId)
      const owners = declared ? [declared] : (rulesOfScenario.length === 1 ? rulesOfScenario : [])
      if (!owners.length) {
        // 多规则场景里没声明归属的预期：记账但不归属，避免「无主预期」被静默算进某条规则。
        for (const ruleId of rulesOfScenario) recordOf(ruleId).unbound.push(`${caseId}/${expectedId}`)
        continue
      }
      for (const ruleId of owners) {
        const record = recordOf(ruleId)
        if (!record.cases.includes(caseId)) record.cases.push(caseId)
        record.expected.push(`${caseId}/${expectedId}`)
        if (!record.checks.includes(text(item.check))) record.checks.push(text(item.check))
      }
    }
  }
  const coverageRow = new Map((coveragePlan?.rules || []).map((row) => [text(row.ruleId), row]))
  const gapOfRule = new Map()
  for (const gap of gaps) for (const ruleId of gap.ruleIds || []) gapOfRule.set(text(ruleId), gap)
  return (rules || []).map((rule) => {
    const record = byRule.get(text(rule.id)) || { scenarios: [], cases: [], expected: [], checks: [], unbound: [] }
    const coverage = coverageRow.get(text(rule.id)) || {}
    const scenarioIds = [...new Set([...record.scenarios, ...((coverage.scenarioIds) || []).map(text)])]
    const requirement = requirementOf.get(text(rule.requirementId)) || {}
    const gap = gapOfRule.get(text(rule.id))
    const image = rule.imageEvidence || {}
    const evidenceRefs = Array.isArray(rule.evidenceRefs) ? rule.evidenceRefs : []
    const evidenceItems = evidenceRefs.map((ref) => ({ ref, item: evidenceById.get(text(ref.evidenceId)) || null }))
    const unresolvedEvidence = evidenceRefs.length
      ? evidenceItems.some(({ item }) => !item || text(item.status) !== 'analyzed')
      : false
    const confidences = evidenceItems.map(({ item }) => item?.confidence).filter((value) => typeof value === 'number')
    return {
      ruleId: text(rule.id), requirementId: text(rule.requirementId), blockId: text(rule.sourceBlock),
      sourceQuote: text(rule.sourceQuote), condition: text(rule.condition), expected: text(rule.expected),
      basis: text(rule.basis), ruleStatus: text(rule.status),
      scenarioIds: scenarioIds.join('、') || '（缺场景）',
      caseIds: [...new Set(record.cases)].join('、'),
      expectedIds: [...new Set(record.expected)].join('、'),
      checks: [...new Set(record.checks)].join('、'),
      // 映射状态是规则级结论的前置条件：没有绑定预期就没有「验过」这回事。
      mappingStatus: record.expected.length ? 'mapped' : 'unmapped',
      unboundExpectedIds: [...new Set(record.unbound)].join('、'),
      coverageStatus: text(coverage.status),
      coverageReason: text(coverage.reason),
      imageDependent: Boolean(image.dependent ?? rule.imageDependent),
      imageAnalyzed: image.analyzed !== false,
      gapReason: gap ? `${gap.requiredCapability || ''}${gap.reason ? `：${gap.reason}` : ''}` : '',
      // 证据引用：规则来自哪张图 / 哪个表格，置信度多少，是否有未解析的视觉内容。
      evidenceIds: evidenceRefs.map((ref) => text(ref.evidenceId)).join('、'),
      evidenceTypes: [...new Set(evidenceRefs.map((ref) => text(ref.type)).filter(Boolean))].join('、'),
      evidenceClaim: evidenceRefs.map((ref) => text(ref.claim)).filter(Boolean).join('；'),
      evidenceConfidence: confidences.length ? Math.min(...confidences) : null,
      unresolvedEvidence,
      requirementText: text(requirement.text),
      reason: text(rule.reason)
    }
  })
}

/**
 * 单条规则的结论。只有「可执行 + 映射状态为 mapped + 每条绑定用例真实 PASS」才算 PASS。
 *
 * 三种「不存在」必须分开记，不能混成一个失败率：
 *   - GAP：缺能力/缺环境/缺场景/没有绑定预期——这条规则本来就没有可执行的验证；
 *   - NOT_RUN：用例没跑，或只跑了 SKIP/BLOCKED——既不是通过，也不是失败；
 *   - FAIL：至少一条绑定用例真实失败，或部分通过、部分未执行（没有跑齐就不能签字）。
 * 人工接受缺口只额外记录 accepted，不改变实际覆盖状态。
 */
export function ruleVerdict({ status, mappingStatus = 'mapped', unresolvedEvidence = false, reason = '', caseIds = [], results = {}, accepted = false } = {}) {
  if (unresolvedEvidence) {
    // 视觉依据没解析出来，规则就不能自动 confirmed / PASS：先补证据或人工确认。
    return { verdict: '待确认', reason: text(reason) || '依赖未解析的视觉证据，需人工确认', accepted: Boolean(accepted) }
  }
  if (text(status) !== '可执行') {
    return { verdict: text(status) === '待确认' ? '待确认' : 'GAP', reason: text(reason) || text(status) || '未说明原因', accepted: Boolean(accepted) }
  }
  if (text(mappingStatus) !== 'mapped') {
    return { verdict: 'GAP', reason: text(reason) || '规则没有绑定任何真实预期（映射状态 unmapped）', accepted: Boolean(accepted) }
  }
  if (!caseIds.length) return { verdict: 'GAP', reason: '可执行规则没有落到任何用例', accepted: Boolean(accepted) }
  const resultOf = (id) => text(results?.[id]?.result) || 'NOT_RUN'
  const statuses = caseIds.map((id) => `${id}=${resultOf(id)}`)
  if (caseIds.some((id) => resultOf(id) === 'FAIL')) {
    return { verdict: 'FAIL', reason: statuses.filter((item) => item.endsWith('=FAIL')).join('、'), accepted: false }
  }
  if (caseIds.some((id) => resultOf(id) === 'INCONCLUSIVE')) return { verdict: 'INCONCLUSIVE', reason: statuses.join('、'), accepted: false }
  // 全部真实 PASS 才通过；PASS + SKIP 也算没跑齐，按未执行处理，不能算通过。
  if (!caseIds.every((id) => resultOf(id) === 'PASS')) {
    return { verdict: 'NOT_RUN', reason: statuses.join('、'), accepted: Boolean(accepted) }
  }
  return { verdict: 'PASS', reason: '', accepted: Boolean(accepted) }
}

/** 规则结论汇总；GAP/待确认/FAIL/NOT_RUN 都不能计成 PASS。 */
export function traceSummary(rows = []) {
  return rows.reduce((acc, row) => ({ ...acc, [row.verdict]: (acc[row.verdict] || 0) + 1 }), {})
}

// Agent 的逐项结果来自 normalizeReport 对浏览器证据的复算。整条用例未完成时不能提升为通过。
function resultForRule(record, caseId, bindings) {
  if (record?.executionMode !== 'agent' || !['PASS', 'FAIL'].includes(record.result)) return record
  const ids = bindings.filter((ref) => ref.startsWith(caseId + '/')).map((ref) => ref.slice(caseId.length + 1))
  const rows = Array.isArray(record.expected) ? record.expected : []
  if (!ids.length) return { result: 'INCONCLUSIVE' }
  const statuses = ids.map((id) => {
    const found = rows.filter((v) => v.expectedId === id)
    return found.length === 1 ? found[0].result : 'INCONCLUSIVE'
  })
  if (statuses.includes('FAIL')) return { result: 'FAIL' }
  if (!statuses.every((status) => status === 'PASS')) return { result: 'INCONCLUSIVE' }
  return { result: record.result === 'PASS' || record.completed === true ? 'PASS' : 'INCONCLUSIVE' }
}

/**
 * 规则级结论：覆盖状态 + 绑定用例 + 真实执行结果 → 每条规则一个结论。
 *
 * 覆盖状态来自 coverage-plan.json（规划阶段的可执行性判断），执行结果来自本批次
 * normalized-results.json。两者缺一都不能下结论：缺覆盖状态就不知道这条规则该不该跑，
 * 缺执行结果就只能记 NOT_RUN。
 */
export function ruleVerdicts({ trace = [], coverage = null, results = {}, accepted = {} } = {}) {
  const coverageOf = new Map(((coverage && coverage.rules) || []).map((row) => [text(row.ruleId), row]))
  return (trace || []).map((row) => {
    const ruleId = text(row.ruleId)
    const coverageRow = coverageOf.get(ruleId) || {}
    const status = text(coverageRow.status) || '缺场景'
    const caseIds = text(row.caseIds) ? text(row.caseIds).split('、').filter(Boolean) : []
    const mappingStatus = text(row.mappingStatus) || 'unmapped'
    const bindings = text(row.expectedIds).split('、')
    const scoped = Object.fromEntries(caseIds.map((id) => [id, resultForRule(results[id], id, bindings)]))
    const verdict = ruleVerdict({
      status, mappingStatus, unresolvedEvidence: Boolean(row.unresolvedEvidence),
      reason: text(coverageRow.reason) || text(row.gapReason),
      caseIds, results: scoped, accepted: Boolean(accepted[ruleId])
    })
    return {
      ruleId, requirementId: text(row.requirementId), condition: text(row.condition), expected: text(row.expected),
      coverageStatus: status, mappingStatus,
      expectedIds: text(row.expectedIds), caseIds: caseIds.join('、'),
      imageDependent: Boolean(row.imageDependent), imageAnalyzed: row.imageAnalyzed !== false,
      evidenceIds: text(row.evidenceIds), evidenceConfidence: row.evidenceConfidence ?? null,
      unresolvedEvidence: Boolean(row.unresolvedEvidence),
      ...verdict
    }
  })
}

/**
 * Action / Ref / Page 归属校验。
 *
 * 能力目录按本批需求的模块页过滤后，模型仍可能写出别的页面的动作——只要它在那份
 * 「全量 catalog」里见过。跨页面引用不会报错，直到执行时点错按钮；在生成阶段就拒绝。
 */
export function validateCapabilityOwnership(cases = [], catalog = {}, { allowedPages = [] } = {}) {
  const problems = []
  const allowed = new Set((allowedPages || []).map(text).filter(Boolean))
  const actions = new Map((catalog.actions || []).map((action) => [text(action.action), action]))
  const refs = new Map((catalog.refs || []).map((ref) => [text(ref.ref), ref]))
  const assertPages = new Set()
  for (const testCase of cases) {
    if (executionModeOf(testCase) !== 'script') continue
    const id = text(testCase.id || testCase.title)
    const assertPage = text(testCase.assert?.page)
    if (assertPage) {
      assertPages.add(assertPage)
      if (allowed.size && !allowed.has(assertPage)) problems.push(`${id}：assert.page=${assertPage} 不在本批允许的页面（${[...allowed].join('、')}）`)
    }
    for (const step of testCase.steps || []) {
      const action = text(step.action)
      if (!action) continue
      const found = actions.get(action)
      if (!found) { problems.push(`${id}：步骤 ${step.id || ''} 使用了本批能力目录之外的 action ${action}`); continue }
      if (allowed.size && found.page && !allowed.has(text(found.page))) {
        problems.push(`${id}：action ${action} 属于页面 ${found.page}，不在本批允许的页面（${[...allowed].join('、')}）`)
      }
    }
    for (const item of testCase.expected || []) {
      const ref = text(item.check?.ref)
      if (!ref || ref === '@page') continue
      const found = refs.get(ref)
      if (!found) { problems.push(`${id}：预期 ${item.id || ''} 使用了本批能力目录之外的 ref ${ref}`); continue }
      if (allowed.size && found.page && !allowed.has(text(found.page))) {
        problems.push(`${id}：ref ${ref} 属于页面 ${found.page}，不在本批允许的页面（${[...allowed].join('、')}）`)
      }
    }
  }
  if (problems.length) throw new Error(`能力归属校验未通过：\n${problems.join('\n')}`)
  return cases
}
