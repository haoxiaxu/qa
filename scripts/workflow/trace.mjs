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

const text = (value) => String(value ?? '').trim()
const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** 规则声明的检查标识是否属于该用例的断言能力。 */
export function checkMatchesAssert(check, testCase) {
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
 * 由「fingerprint → scenarioId」与「fingerprint → 预期检查映射」生成任务级覆盖率映射。
 * 编号在合并阶段才分配，所以入参是**已编号**的用例。
 *
 * 记录的不只是 type：ui.expect 的 ref/pred/value 与具名解释器的 verifies 一并落盘，
 * 后续校验才能发现「映射说验了 hidden，实际断言是 visible」。
 */
export function buildCoverageMap({ cases, mapping = [], checks = [] } = {}) {
  const scenarioOf = new Map((mapping || []).map((item) => [text(item.fingerprint), text(item.scenarioId)]))
  const checksOf = new Map((checks || []).map((item) => [text(item.fingerprint), item.checks || {}]))
  const entries = {}
  for (const testCase of cases || []) {
    const fingerprint = text(testCase.fingerprint)
    const expected = {}
    for (const item of testCase.expected || []) {
      const checkId = text((checksOf.get(fingerprint) || {})[item.id])
      const record = { check: checkId }
      if (item.check && typeof item.check === 'object') {
        record.ref = item.check.ref
        record.pred = item.check.pred
        if (item.check.value !== undefined) record.value = item.check.value
      }
      if (item.verifies) record.verifies = text(item.verifies)
      expected[item.id] = record
    }
    entries[testCase.id] = { scenarioId: scenarioOf.get(fingerprint) || '', assertType: text(testCase.assert?.type), expected }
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
export function validateCoverageMap(map, { cases = [], plan, rules = [], gaps = [], requirements = [] } = {}) {
  const problems = []
  const exported = map && typeof map === 'object' ? map.cases || {} : {}
  const knownScenarios = new Set((plan?.scenarios || []).map((scenario) => text(scenario.id)))
  const knownRequirements = new Set((requirements || []).map((requirement) => text(requirement.id)))
  const byId = new Map((cases || []).map((testCase) => [testCase.id, testCase]))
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
    for (const id of expectedIds) {
      if (!(id in recorded)) problems.push(`${caseId}：预期 ${id} 在 coverage-map 里没有检查映射`)
    }
    for (const id of Object.keys(recorded)) {
      // 4) expected ID 必须真实存在
      if (!expectedIds.includes(id)) { problems.push(`${caseId}：coverage-map 引用了不存在的预期 ${id}`); continue }
      const item = expected.find((expectedItem) => text(expectedItem.id) === id)
      const checkId = text(recorded[id].check)
      if (!checkId) { problems.push(`${caseId}：预期 ${id} 的检查标识为空`); continue }
      const belongs = checkMatchesAssert(checkId, testCase)
      if (!belongs.ok) problems.push(`${caseId}：预期 ${id} 的${belongs.reason}`)
      if (assertType === 'ui.expect') {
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
      for (const check of rule.checks || []) {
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
    if (entry.caseIds.length > 1) problems.push(`场景 ${scenarioId} 生成了 ${entry.caseIds.length} 条用例（${entry.caseIds.join('、')}），应拆场景`)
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
 */
export function ruleTraceRows({ rules = [], plan, coveragePlan, coverageMap, gaps = [], cases = [], requirements = [] } = {}) {
  const requirementOf = new Map((requirements || []).map((requirement) => [text(requirement.id), requirement]))
  const caseById = new Map((cases || []).map((testCase) => [testCase.id, testCase]))
  const byRule = new Map()
  for (const [caseId, entry] of Object.entries(coverageMap?.cases || {})) {
    if (!caseById.has(caseId)) continue
    const scenario = (plan?.scenarios || []).find((item) => text(item.id) === text(entry?.scenarioId))
    for (const ruleId of scenario?.rules || []) {
      const key = text(ruleId)
      if (!byRule.has(key)) byRule.set(key, { scenarios: [], cases: [] })
      const record = byRule.get(key)
      if (!record.scenarios.includes(text(scenario.id))) record.scenarios.push(text(scenario.id))
      record.cases.push({ id: caseId, expected: entry.expected || {} })
    }
  }
  const coverageRow = new Map((coveragePlan?.rules || []).map((row) => [text(row.ruleId), row]))
  const gapOfRule = new Map()
  for (const gap of gaps) for (const ruleId of gap.ruleIds || []) gapOfRule.set(text(ruleId), gap)
  return (rules || []).map((rule) => {
    const record = byRule.get(text(rule.id)) || { scenarios: [], cases: [] }
    const scenarioIds = [...new Set([...record.scenarios, ...((coverageRow.get(text(rule.id))?.scenarioIds) || []).map(text)])]
    const expectedIds = []
    const checks = []
    for (const testCase of record.cases) {
      for (const [expectedId, item] of Object.entries(testCase.expected || {})) {
        if (!text(item.check)) continue
        expectedIds.push(`${testCase.id}/${expectedId}`)
        if (!checks.includes(text(item.check))) checks.push(text(item.check))
      }
    }
    const requirement = requirementOf.get(text(rule.requirementId)) || {}
    const gap = gapOfRule.get(text(rule.id))
    return {
      ruleId: text(rule.id), requirementId: text(rule.requirementId), blockId: text(rule.sourceBlock),
      sourceQuote: text(rule.sourceQuote), condition: text(rule.condition), expected: text(rule.expected),
      basis: text(rule.basis), ruleStatus: text(rule.status),
      scenarioIds: scenarioIds.join('、') || '（缺场景）',
      caseIds: [...new Set(record.cases.map((item) => item.id))].join('、'),
      expectedIds: [...new Set(expectedIds)].join('、'),
      checks: [...new Set(checks)].join('、'),
      gapReason: gap ? `${gap.requiredCapability || ''}${gap.reason ? `：${gap.reason}` : ''}` : '',
      requirementText: text(requirement.text),
      reason: text(rule.reason)
    }
  })
}

/**
 * 单条规则的结论。只有「可执行 + 有映射用例 + 用例 PASS」才算 PASS。
 * 待确认/缺能力/缺环境/缺场景一律 GAP，人工接受也不改实际覆盖状态，只额外记录 accepted。
 */
export function ruleVerdict({ status, reason = '', caseIds = [], results = {}, accepted = false } = {}) {
  if (text(status) !== '可执行') {
    return { verdict: text(status) === '待确认' ? '待确认' : 'GAP', reason: text(reason) || text(status) || '未说明原因', accepted: Boolean(accepted) }
  }
  if (!caseIds.length) return { verdict: 'GAP', reason: '可执行规则没有落到任何用例', accepted: Boolean(accepted) }
  const notPassed = caseIds.filter((id) => text(results?.[id]?.result) !== 'PASS')
  if (notPassed.length) {
    return { verdict: 'FAIL', reason: notPassed.map((id) => `${id}=${text(results?.[id]?.result) || 'NOT_RUN'}`).join('、'), accepted: false }
  }
  return { verdict: 'PASS', reason: '', accepted: Boolean(accepted) }
}

/** 规则结论汇总；GAP/待确认/FAIL 都不能计成 PASS。 */
export function traceSummary(rows = []) {
  return rows.reduce((acc, row) => ({ ...acc, [row.verdict]: (acc[row.verdict] || 0) + 1 }), {})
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
