/**
 * 风险分级（PR 5A / A4 与 PR 5C / C2 共用）。
 *
 * 目的不是给每条变更打一个好看的分数，而是**阻止「用例少 = 风险低」**：
 *   - 权限、安全、数据一致性、核心流程直接 P0，不看受影响用例数量；
 *   - 跨模块、公共能力、共享页面对象至少 P1；
 *   - 写操作与历史失败记录会抬高风险；
 *   - 只有「一般展示 / 辅助功能 / 文案」才允许 P2。
 *
 * 每个结论都带 factors 与 basis，审核表可以逐项追问「为什么是 P0」。
 */
import { assertionRequiresWrite } from '../../config/assert-contract.mjs'
import { UI_WRITE_ACTIONS } from '../../config/ui-contract.mjs'

export const RISK_LEVELS = Object.freeze(['P0', 'P1', 'P2'])

const CRITICAL_WORDS = Object.freeze([
  '权限', '角色', '数据范围', '数据权限', '安全', '登录', '认证', '鉴权', '审计', '数据一致性',
  '事务', '并发', '幂等', '加密', '脱敏', '越权'
])
const CORE_WORDS = Object.freeze(['核心', '主流程', '支付', '结算', '意向', '转化', '审批', '发布', '删除'])

const shared = (text) => CRITICAL_WORDS.filter((word) => String(text || '').includes(word))
const core = (text) => CORE_WORDS.filter((word) => String(text || '').includes(word))

/**
 * @param {object} options
 * @param {object} options.change       change-manifest 里的一条变化
 * @param {object} [options.impact]    impactOfChanges() 的单条结果
 * @param {object} [options.requirement] 旧/新需求（取优先级与正文）
 * @param {Array}  [options.cases]     受影响用例（用于写操作与页面共享度）
 * @param {object} [options.history]   { [caseId]: { failCount, lastResult } }
 * @param {object} [options.pageUsage] { [pageId]: caseCount }
 * @param {string[]} [options.sharedCapabilities] 本次变更涉及的公共能力（等待函数/Oracle/Action/Ref）
 * @param {number} [options.sharedThreshold=6] 页面被多少条用例引用算公共
 */
export function assessRisk({ change, impact = {}, requirement = null, cases = [], history = {},
  pageUsage = {}, sharedCapabilities = [], sharedThreshold = 6 } = {}) {
  if (!change) throw new Error('assessRisk 需要一条变化记录')
  const text = `${change.oldText || ''} ${change.newText || ''} ${requirement?.text || ''}`
  const ruleCount = (impact.ruleIds || []).length
  const caseCount = (impact.caseIds || []).length
  const priority = requirement?.priority || change.requirementPriority || '中'
  const critical = shared(text)
  const coreHits = core(text)
  const crossModule = Boolean(change.oldModule && change.newModule && change.oldModule !== change.newModule)
  // 纯位置/编号变化没有改变业务规则，共享页面不能把它抬成 P1。
  const structural = ['MOVED', 'REORDERED'].includes(change.type)
    || (change.type === 'RENAMED' && change.businessChange === 'no')
  const pages = [...new Set((impact.pageIds || []))]
  const pageShared = pages.filter((page) => (pageUsage[page] || 0) >= sharedThreshold)
  const writes = cases.filter((testCase) => {
    if (assertionRequiresWrite(testCase.assert)) return true
    return (testCase.steps || []).some((step) => UI_WRITE_ACTIONS.includes(step.action))
  }).map((testCase) => testCase.id)
  const failures = cases.map((testCase) => ({ id: testCase.id, failCount: history[testCase.id]?.failCount || 0 }))
    .filter((item) => item.failCount > 0)
  const factors = {
    requirementPriority: priority, ruleCount, caseCount, crossModule,
    sharedPageObjects: pageShared, sharedCapabilities: [...new Set(sharedCapabilities)],
    writeCaseIds: writes, historicalFailureCaseIds: failures,
    permissionOrSecurity: critical, coreFlowWords: coreHits,
    graphComplete: impact.complete !== false
  }
  const basis = []
  if (critical.length) basis.push(`命中权限/安全/一致性关键词：${critical.join('、')}`)
  if (coreHits.length) basis.push(`命中核心流程关键词：${coreHits.join('、')}`)
  if (crossModule) basis.push(`变化跨模块：${change.oldModule} → ${change.newModule}`)
  if (pageShared.length) basis.push(`涉及公共页面对象：${pageShared.join('、')}`)
  if (factors.sharedCapabilities.length) basis.push(`涉及公共能力：${factors.sharedCapabilities.join('、')}`)
  if (ruleCount) basis.push(`受影响规则 ${ruleCount} 条`)
  if (caseCount) basis.push(`受影响用例 ${caseCount} 条`)
  if (writes.length) basis.push(`包含写操作用例：${writes.slice(0, 5).join('、')}${writes.length > 5 ? ' 等' : ''}`)
  if (failures.length) basis.push(`有历史失败记录：${failures.map((item) => `${item.id}×${item.failCount}`).join('、')}`)
  if (impact.complete === false) basis.push(`追溯不完整：${(impact.reasons || []).join('；') || '关系断裂'}`)

  // 分级：硬条件优先，分数只用于同级排序，不参与降级。
  let level = 'P2'
  let score = 10
  if (critical.length || (priority === '高' && coreHits.length >= 1)) {
    level = 'P0'; score = 100
  } else if (!structural && (crossModule || factors.sharedCapabilities.length || ruleCount >= 3
    || caseCount >= 8 || writes.length || failures.some((item) => item.failCount >= 2) || impact.complete === false)
    // 实质业务变化本身就该至少 P1：改业务条件/预期结果，不能因为「只影响一条用例」被当成 P2。
    || (!structural && change.businessChange === 'yes' && change.changeLevel === 'business')
    || (!structural && change.changeLevel === 'evidence')
    || ['MERGED', 'SPLIT'].includes(change.type)) {
    level = 'P1'; score = 50
  }
  score += Math.min(ruleCount, 10) + Math.min(caseCount, 10) * 0.5
  if (priority === '高') score += 5
  return { level, score: Number(score.toFixed(1)), factors, basis,
    // 高风险不能因为「历史都通过」而降级；这个标记供回归编排直接引用。
    cannotSkipByHistory: level === 'P0' }
}

/** 一组变化的整体风险：取最高级，并保留触发者，便于审核表解释。 */
export function combineRisk(assessments = []) {
  const order = { P0: 0, P1: 1, P2: 2 }
  if (!assessments.length) return { level: 'P2', score: 0, drivers: [], basis: ['没有可评估的变化'] }
  const level = [...assessments].sort((a, b) => order[a.level] - order[b.level] || b.score - a.score)[0].level
  const drivers = assessments.filter((item) => item.level === level)
  return {
    level,
    score: Math.max(...assessments.map((item) => item.score)),
    drivers,
    basis: [...new Set(drivers.flatMap((item) => item.basis))]
  }
}
