/**
 * 官方 Playwright Test Agents（Planner / Generator / Healer）的边界契约。
 *
 * ## 为什么单独一个模块
 *
 * 这三个 Agent 是**可选的辅助开发工具**，不属于正式测试生产流程：
 *   - 正式入口只有 `qa:start` / `qa:continue` / `qa:revise`，AI 阶段走 DeepSeek 直连；
 *   - 正式流程里唯一的自动失败修复是 Diagnosis Engine + `directRepair`；
 *   - 三个官方 Agent 只在人工触发时使用，产出必须人工确认，不能自动进入审核表。
 *
 * 把「能用什么、必须带什么证据、什么时候禁止用」写成纯函数，是因为这些约束
 * 必须能被单测覆盖：文档容易和代码走散，而门禁只认断言。
 */

/** 规划场景必须显式声明的测试维度（与用例表 dimension 取值域一致）。 */
export const PLAN_DIMENSIONS = ['positive', 'boundary', 'exception', 'permission',
  'idempotent', 'consistency', 'tracking', 'visual']

/** 正式工作流仍在修复/执行的状态。官方 Agent 在这些状态下不得介入同一批失败用例。 */
export const ACTIVE_WORKFLOW_STATES = ['EXECUTING', 'REPAIRING', 'RETESTING']

/**
 * 校验 Planner 产出的 plan.json。
 *
 * Planner 只做页面探索和流程摸底：它可以写观察事实，但不能凭标题猜预期，
 * 所以「observed 必须有真实观察」是硬条件——没有观察就进不了 Generator。
 *
 * @param {object} plan Planner 写回的 plan.json
 * @param {Iterable<string>} requirementIds 本任务冻结的需求编号
 * @returns {object} 校验通过的 plan
 */
export function validatePlan(plan, requirementIds) {
  const known = new Set(requirementIds)
  if (!known.size) throw new Error('任务包没有冻结任何需求编号，Planner 任务不成立')
  if (plan?.schemaVersion !== 1 || !Array.isArray(plan?.scenarios) || !plan.scenarios.length) {
    throw new Error('Planner 未提供有效 plan.json')
  }
  for (const scenario of plan.scenarios) {
    if (typeof scenario.title !== 'string' || !scenario.title.trim()) throw new Error('场景缺少标题')
    if (!Array.isArray(scenario.reqs) || !scenario.reqs.length || scenario.reqs.some((id) => !known.has(id))) {
      throw new Error('规划场景使用未知需求')
    }
    for (const key of ['steps', 'expected', 'observed']) {
      if (!Array.isArray(scenario[key]) || !scenario[key].length) throw new Error('场景缺少步骤、预期或真实观察证据')
      if (scenario[key].some((item) => typeof item !== 'string' || !item.trim())) throw new Error('规划步骤、预期和观察必须为非空字符串')
    }
    if (!PLAN_DIMENSIONS.includes(scenario.dimension)) throw new Error('场景缺少显式测试维度')
  }
  for (const req of known) if (!plan.scenarios.some((scenario) => scenario.reqs.includes(req))) throw new Error(`规划遗漏需求 ${req}`)
  return plan
}

/**
 * Healer 的使用前置条件。
 *
 * 规则来自「Healer 默认不参与正式流程」：它只能在人工确认属于脚本问题后使用，
 * 且不能绕过原有的审批与断言机制。这里只做机器可判定的部分：
 *   1. 被修复的批次必须是已经产生结果的正式批次；
 *   2. 含写操作的批次必须有 write 审批记录（审批过的才谈得上「修复」）；
 *   3. 修复后批次必须是另一个批次，并且同样完成审批与回写（在 verify 阶段检查）。
 *
 * 「这是脚本问题不是产品缺陷」属于人的判断，由调用方通过 `--reason` 记录，
 * 机器只检查它有没有被记录。
 *
 * @param {{ plan: object, run: object, triage?: string }} input
 * @returns {string[]} 阻止 Healer 启动的原因；空数组表示可以继续
 */
export function healerPreconditions({ plan, run, triage = '' } = {}) {
  const errors = []
  if (!plan?.runId && !plan?.mode) errors.push('被修复批次缺少 plan.json，无法确认它是正式执行批次')
  if (!run || typeof run !== 'object') errors.push('被修复批次缺少 run.json，无法确认批次状态')
  else {
    const mode = plan?.mode || ''
    if (mode === 'write' && run.approvals?.write?.decision !== 'approved') {
      errors.push('该批次含写操作但没有 write 审批记录，不能进入 Healer')
    }
    if (['PLANNED', 'AWAITING_APPROVAL'].includes(run.state)) {
      errors.push(`该批次仍处于 ${run.state}，尚未执行出结果，没有可修复的失败`)
    }
  }
  if (!String(triage || '').trim()) errors.push('缺少人工判定（--reason）：只有确认属于脚本/定位问题后才允许使用 Healer')
  return errors
}

/**
 * 官方 Agent 与 directRepair 不得并行修复同一失败任务。
 *
 * 判断依据是「同一份用例集合」：正式工作流正在执行/修复的批次覆盖到的用例，
 * 官方 Healer 不能同时接手——两边各改一套定位器，谁改对了无法归因。
 *
 * @param {Array<{id: string, state: string, caseIds: string[]}>} tasks 工作流任务摘要
 * @param {string[]} failedIds Healer 打算修复的失败用例编号
 * @returns {Array<{id: string, state: string, overlap: string[]}>} 冲突任务
 */
export function conflictingWorkflowTasks(tasks = [], failedIds = []) {
  const target = new Set(failedIds)
  if (!target.size) return []
  return tasks
    .filter((task) => ACTIVE_WORKFLOW_STATES.includes(task.state))
    .map((task) => ({ id: task.id, state: task.state, overlap: (task.caseIds || []).filter((id) => target.has(id)) }))
    .filter((task) => task.overlap.length)
}
