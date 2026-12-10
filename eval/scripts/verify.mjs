/**
 * coverage-map 独立复核。
 *
 * 生产链路里 trace.validateCoverageMap 已经做过一遍，但那是**被测系统自己的校验**：
 * 只要改一行代码、加一个默认值，就能让「映射声明」和「真实断言」重新对齐。
 * 评测必须独立复核同一份文件，用的是评测自己的规则，而不是调用被测方的校验函数。
 *
 * 这里逐字段核对九件事，任何一条不成立都升为硬阻断：

 *   1. caseId 存在于 models.json
 *   2. expectedId 存在于该用例的 expected 数组
 *   3. ruleId 存在于 rules.json
 *   4. ruleId 属于该用例映射到的场景
 *   5. ruleId 的需求归属与用例的需求来源一致
 *   6. check 与用例真实断言类型一致
 *   7. ui.expect 的 ref / pred / value 与真实断言逐字段一致
 *   8. 具名 Oracle 的 verifies 与真实预期一致
 *   9. 每条可执行规则至少有一个真实的预期绑定
 *
 * 只凭 coverage-map 自己写「ruleId: RULE-0001-01」不算数：映射必须能落回到
 * models.json 里那条真实存在的预期上。
 */

import { checkBelongsToOracle } from '../../config/oracle-checks.mjs'

const text = (value) => String(value ?? '').trim()
const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * check 与真实断言的关系：
 *   - ui.expect：声明式断言，check 必须就是 assert.type；
 *   - 具名 Oracle：允许 `<assert.type>.<子检查>`，但子检查必须在注册表里真的存在。
 * 只比前缀不查注册表，等于允许模型给解释器编一个「看起来更细」的能力项。
 */
function checkRelation(check, assertType) {
  if (!check) return { ok: true }
  if (!assertType) return { ok: false, reason: '用例没有 assert.type，无法核对检查标识' }
  if (assertType === 'ui.expect') {
    return check === assertType ? { ok: true } : { ok: false, reason: `check=${check}，实际 assert.type=${assertType}` }
  }
  return checkBelongsToOracle(check, assertType)
}

export const MAPPING_CHECKS = Object.freeze([
  'case-missing', 'expected-missing', 'rule-missing', 'rule-out-of-scenario',
  'rule-requirement-mismatch', 'check-mismatch', 'ref-mismatch', 'pred-mismatch',
  'value-mismatch', 'verifies-mismatch', 'executable-unbound'
])

export function verifyAssertionMappings({ candidate = {}, output = {} } = {}) {
  const problems = []
  const codes = new Map(MAPPING_CHECKS.map((code) => [code, 0]))
  const add = (code, detail) => {
    codes.set(code, (codes.get(code) || 0) + 1)
    problems.push({ code, detail })
  }

  const rules = candidate.rules || []
  const ruleById = new Map(rules.map((rule) => [text(rule.id), rule]))
  const scenarioById = new Map((candidate.scenarios || []).map((scene) => [text(scene.id), scene]))
  const models = new Map((candidate.models || []).map((model) => [text(model.id), model]))
  const mapCases = candidate.mapCases && typeof candidate.mapCases === 'object' ? candidate.mapCases : {}
  const bound = new Map()

  for (const [caseId, entry] of Object.entries(mapCases)) {
    const model = models.get(caseId)
    if (!model) { add('case-missing', `coverage-map 引用了 models.json 中不存在的用例 ${caseId}`); continue }
    const scenarioId = text(entry?.scenarioId)
    const scenario = scenarioById.get(scenarioId)
    if (!scenario) { add('rule-out-of-scenario', `${caseId} 映射到不存在的场景 ${scenarioId || '(空)'}`); continue }
    const scenarioRules = (scenario.rules || []).map(text)
    const caseReqs = (model.reqs || []).map(text)
    const expected = Array.isArray(model.expected) ? model.expected : []
    const expectedById = new Map(expected.map((item) => [text(item.id), item]))
    const assertType = text(model.assert?.type)
    const recorded = entry?.expected && typeof entry.expected === 'object' ? entry.expected : {}

    for (const [expectedId, declared] of Object.entries(recorded)) {
      const actual = expectedById.get(expectedId)
      if (!actual) { add('expected-missing', `${caseId} 声明了 models.json 中不存在的预期 ${expectedId}`); continue }
      const ruleId = text(declared?.ruleId)
      const check = text(declared?.check)
      const relation = checkRelation(check, assertType)
      if (!relation.ok) add('check-mismatch', `${caseId}/${expectedId} ${relation.reason}`)
      // 单规则场景允许隐式归属（trace.mjs 的同一口径）；多规则场景必须逐条声明。
      const owner = ruleId || (scenarioRules.length === 1 ? scenarioRules[0] : '')
      if (owner) {
        const rule = ruleById.get(owner)
        if (!rule) { add('rule-missing', `${caseId}/${expectedId} 绑定了 rules.json 中不存在的规则 ${owner}`); continue }
        if (!scenarioRules.includes(owner)) add('rule-out-of-scenario', `${caseId}/${expectedId} 绑定的规则 ${owner} 不在场景 ${scenarioId} 内`)
        if (!ruleId && scenarioRules.length > 1) {
          add('rule-out-of-scenario', `${caseId}/${expectedId} 没有声明 ruleId，场景 ${scenarioId} 有 ${scenarioRules.length} 条规则，无法归属`)
        }
        const ruleReq = text(rule.requirementId)
        if (ruleReq && !caseReqs.includes(ruleReq)) {
          add('rule-requirement-mismatch', `${caseId}/${expectedId} 绑定的规则 ${owner} 属于 ${ruleReq}，用例需求为 ${caseReqs.join('、') || '(空)'}`)
        }
        bound.set(owner, (bound.get(owner) || 0) + 1)
      }
      if (assertType === 'ui.expect') {
        const real = actual?.check && typeof actual.check === 'object' ? actual.check : null
        if (!real) { add('check-mismatch', `${caseId}/${expectedId} 缺少真实可执行 check`); continue }
        if (text(declared?.ref) !== text(real.ref)) add('ref-mismatch', `${caseId}/${expectedId} ref=${declared?.ref || '(空)'}，实际 ${real.ref || '(空)'}`)
        // pred 被换弱（hidden → visible）同样要红：弱断言比写错更隐蔽。
        if (text(declared?.pred) !== text(real.pred)) add('pred-mismatch', `${caseId}/${expectedId} pred=${declared?.pred || '(空)'}，实际 ${real.pred || '(空)'}`)
        if (!sameValue(declared?.value, real.value)) add('value-mismatch', `${caseId}/${expectedId} value 与实际断言不一致`)
      } else {
        if (text(declared?.verifies) !== text(actual.verifies)) {
          add('verifies-mismatch', `${caseId}/${expectedId} verifies=${declared?.verifies || '(空)'}，实际 ${actual.verifies || '(空)'}`)
        }
      }
    }

    // 模型里每条预期都必须在映射里出现：漏写一条就能让「这条规则没验」从表上消失。
    for (const id of expectedById.keys()) {
      if (!(id in recorded)) add('expected-missing', `${caseId} 的预期 ${id} 在 coverage-map 里没有记录`)
    }
  }

  const executable = (output.coverage?.rules || []).filter((row) => row.status === '可执行')
  for (const row of executable) {
    const ruleId = text(row.ruleId)
    if (!(bound.get(ruleId) || 0)) {
      add('executable-unbound', `规则 ${ruleId} 标了可执行，但没有任何真实预期绑定到它`)
    }
  }

  const counts = Object.fromEntries([...codes.entries()].filter(([, count]) => count > 0))
  return {
    ok: problems.length === 0,
    problems,
    counts,
    gates: problems.length ? [{ id: 'coverage-map-unverified', detail: `${problems.length} 处映射与真实断言不一致（${Object.keys(counts).join('、')}）` }] : []
  }
}
