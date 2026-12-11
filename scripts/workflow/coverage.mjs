/**
 * 任务级规则覆盖：把 rules.json 的每条规则，落到「场景 + 可执行检查」上。
 *
 * 为什么不用 scripts/lib/coverage.mjs：那份算的是全局用例表的设计关联率/实现率/执行率/通过率，
 * 数据源是 docs/requirements/index.json 与正式用例表；这里算的是**本任务**「规则有没有被验证」，
 * 两者分母不同，混用会让「需求编号被引用」再次冒充「规则被验证」。
 *
 * 一条规则的状态只有五种，且必须能说清原因：
 *   可执行   —— 有场景，且至少一个绑定检查可执行
 *   缺能力   —— 现有解释器/适配器表达不了这条规则
 *   缺环境   —— 缺账号、样本、邮件通道或数据创建能力
 *   待确认   —— 原文未规定（inference），需产品确认后才能当验收标准
 *   缺场景   —— 规划阶段漏掉了这条规则
 */

export const COVERAGE_STATUS = Object.freeze(['可执行', '缺能力', '缺环境', '待确认', '缺场景'])
const CHECK_RE = /^(ui|api|agent|manual)\.[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)?$/

function checkEntries(scenario, ruleId) {
  return (Array.isArray(scenario.checks) ? scenario.checks : [])
    .filter((item) => item && item.ruleId === ruleId)
}

export function buildCoverage(plan, rules) {
  const scenarios = Array.isArray(plan?.scenarios) ? plan.scenarios : []
  // 规划阶段显式登记的规则缺口：缺场景不能只写一句「规划漏了」，
  // 要把 planner 给出的真实原因带进覆盖表，否则审核时看不出到底为什么没场景。
  const declared = new Map((Array.isArray(plan?.ruleGaps) ? plan.ruleGaps : [])
    .map((gap) => [String(gap.ruleId || gap.rule || ''), String(gap.reason || '').trim()]))
  const rows = rules.map((rule) => {
    const related = scenarios.filter((scenario) =>
      (Array.isArray(scenario.rules) ? scenario.rules : []).includes(rule.id))
    const checks = related.flatMap((scenario) => checkEntries(scenario, rule.id))
    const executable = checks.filter((item) => item.status === '可执行' && CHECK_RE.test(String(item.check || '')))
    const gap = checks.find((item) => ['缺能力', '缺环境', '待确认'].includes(item.status))
    let status = '缺场景'
    let reason = declared.get(String(rule.id)) || '规划阶段没有为这条规则生成场景'
    if (executable.length) {
      status = '可执行'
      reason = ''
    } else if (gap) {
      status = gap.status
      reason = String(gap.reason || '').trim() || `${gap.status}，未说明原因`
    } else if (related.length) {
      status = '缺能力'
      reason = '场景没有绑定可执行检查'
    }
    // 规则本身未确认时，不能被场景“提升”为可执行；必须等产品或需求侧确认。
    if (rule.status !== 'confirmed' && status === '可执行') {
      status = '待确认'
      reason = rule.reason || '规则原文未确认'
    }
    return {
      ruleId: rule.id, requirementId: rule.requirementId || '', sourceBlock: rule.sourceBlock || '',
      condition: rule.condition, expected: rule.expected, ruleStatus: rule.status,
      scenarioIds: related.map((scenario) => scenario.id).filter(Boolean),
      checks: [...new Set(executable.map((item) => String(item.check)))],
      status, reason
    }
  })
  const summary = COVERAGE_STATUS.reduce((acc, status) => ({ ...acc, [status]: rows.filter((row) => row.status === status).length }), {})
  return { schemaVersion: 1, rules: rows, summary }
}

// 这些谓词只能证明「页面上看得见」，不能证明「业务结果落地」。规则预期涉及
// 创建/记录/字段/状态这类结果时，整条用例只用弱谓词就是降级断言。
const WEAK_PREDICATES = new Set(['visible', 'hidden', 'textContains', 'hasText', 'urlContains'])
const BUSINESS_RESULT = /(创建|新增|生成|记录|类型|字段|保存|持久化|一致|编号|ID|金额|状态|权限|删除|更新|落地)/

/** 返回降级原因；没有降级返回空串。named oracle 的 expected 没有 check，不参与该判定。 */
export function weakAssertion(rule, testCase) {
  if (!BUSINESS_RESULT.test(String(rule?.expected || ''))) return ''
  const predicates = (testCase?.expected || []).map((item) => item?.check?.pred).filter(Boolean)
  if (!predicates.length) return ''
  if (predicates.every((pred) => WEAK_PREDICATES.has(pred))) {
    return `规则 ${rule.ruleId} 要求「${rule.expected}」，用例只用了 ${predicates.join('/')} 这类弱检查`
  }
  return ''
}

export function validateCoverage(coverage, rules, plan) {
  const problems = []
  const knownRules = new Set(rules.map((rule) => rule.id))
  const rows = Array.isArray(coverage?.rules) ? coverage.rules : []
  const seen = new Set()
  for (const row of rows) {
    if (!knownRules.has(row.ruleId)) problems.push(`覆盖表引用了不存在的规则 ${row.ruleId}`)
    if (seen.has(row.ruleId)) problems.push(`规则 ${row.ruleId} 在覆盖表里重复出现`)
    seen.add(row.ruleId)
    if (!COVERAGE_STATUS.includes(row.status)) problems.push(`规则 ${row.ruleId} 的覆盖状态非法：${row.status}`)
    if (row.status === '可执行' && !(row.checks || []).length) problems.push(`规则 ${row.ruleId} 标了可执行但没有检查`)
    if (row.status !== '可执行' && !String(row.reason || '').trim()) problems.push(`规则 ${row.ruleId} 状态为 ${row.status} 但没写原因`)
  }
  for (const rule of rules) if (!seen.has(rule.id)) problems.push(`规则 ${rule.id} 没有出现在覆盖表里`)
  for (const scenario of plan?.scenarios || []) {
    for (const ruleId of scenario.rules || []) {
      if (!knownRules.has(ruleId)) problems.push(`场景 ${scenario.id || scenario.title} 引用了不存在的规则 ${ruleId}`)
    }
    for (const check of scenario.checks || []) {
      if (!knownRules.has(check.ruleId)) problems.push(`场景 ${scenario.id || scenario.title} 的检查绑定了不存在的规则 ${check.ruleId}`)
      if (!CHECK_RE.test(String(check.check || ''))) problems.push(`场景 ${scenario.id || scenario.title} 的检查名不合法：${check.check}`)
      if (!COVERAGE_STATUS.includes(check.status)) problems.push(`场景 ${scenario.id || scenario.title} 的检查状态非法：${check.status}`)
    }
  }
  if (problems.length) throw new Error(`规则覆盖校验未通过：\n${problems.join('\n')}`)
  return coverage
}
