/**
 * L2 通过条件的判定器（纯函数，便于单测）。
 *
 * 口径：
 * - 主查询被只读策略拦截记 BLOCKED，不是产品 FAIL；
 * - 「未配置主查询」与「配置了但没观察到响应」必须分开：两者都不能给 PASS；
 * - 登录重定向是会话问题，记 BLOCKED，不能因为落地页 200 + 有文字就判 PASS；
 * - 自定义页面不能只凭 bodyTextLength 判定 PASS，必须有结构证据或主查询成功；
 * - 页面能打开但容器缺失记 WARN/FAIL，绝不把「页面可用率」当成业务通过率。
 */

const TEXT_MOUNT = 120
const STRUCTURE_KEYS = ['tables', 'searchForms', 'forms', 'canvases', 'detailBlocks']

/**
 * @param {{
 *   pageType: 'list'|'detail'|'form'|'dashboard'|'custom'|'layout',
 *   docStatus: number|null, navError: string, bodyTextLength: number,
 *   tables: number, searchForms: number, forms: number, canvases: number, detailBlocks: number,
 *   mainQuery: {configured?: boolean, observed?: boolean, status: number|null, code: number|null, blocked: boolean}|null,
 *   requiredQueries?: Array<{name?: string, url: string, method?: string, observed?: boolean, status: number|null, code: number|null, blocked: boolean, expectedStatus?: number, expectedCode?: number}>,
 *   consoleErrors: number, requestFailures: number, loginRedirect?: boolean, finalUrl?: string
 * }} observation
 * @returns {{status: 'PASS'|'WARN'|'FAIL'|'BLOCKED', reasons: string[], expected: string[]}}
 */
export function decide(observation) {
  const reasons = []
  const expected = []

  if (observation.pageType === 'layout') return { status: 'BLOCKED', reasons: ['布局容器路由，不是业务页面'], expected: [] }
  if (observation.navError) return { status: 'BLOCKED', reasons: [`导航失败：${observation.navError}`], expected: [] }
  if (observation.loginRedirect) {
    const target = observation.finalUrl ? `（最终地址 ${observation.finalUrl}）` : ''
    return { status: 'BLOCKED', reasons: [`被重定向到登录页，会话无效${target}`], expected: [] }
  }
  if (observation.docStatus !== null && observation.docStatus >= 400) {
    return { status: 'FAIL', reasons: [`页面文档返回 ${observation.docStatus}`], expected: [] }
  }

  const mounted = observation.bodyTextLength >= TEXT_MOUNT || observation.tables > 0 || observation.forms > 0 || observation.canvases > 0
  if (!mounted) reasons.push('页面未渲染出可读内容（文本过短且无表格/表单/图表）')

  switch (observation.pageType) {
    case 'list':
      expected.push('表格容器')
      if (observation.tables === 0) reasons.push('列表页没有表格容器')
      if (observation.searchForms === 0) reasons.push('列表页没有查询区（可能是查询条件内联或页面结构不同，需人工确认）')
      break
    case 'detail':
      expected.push('详情区域')
      if (observation.detailBlocks === 0 && observation.bodyTextLength < 300) reasons.push('详情页缺少详情区域')
      break
    case 'form':
      expected.push('表单区域')
      if (observation.forms === 0) reasons.push('表单页没有表单容器')
      break
    case 'dashboard':
      expected.push('核心展示区域')
      if (observation.canvases === 0 && observation.bodyTextLength < 300) reasons.push('看板页没有图表或足够数据展示')
      break
    default:
      expected.push('页面挂载')
  }

  const mainQuery = observation.mainQuery || null
  const configured = Boolean(mainQuery && mainQuery.configured !== false)
  const observed = Boolean(mainQuery && (mainQuery.observed ?? mainQuery.status !== null))
  const blocked = Boolean(mainQuery?.blocked)

  if (blocked) return { status: 'BLOCKED', reasons: [...reasons, '主查询被只读策略拦截'], expected }

  const requiredQueries = Array.isArray(observation.requiredQueries) ? observation.requiredQueries : []

  let apiFailed = false
  let apiProven = false
  if (!configured) {
    if (requiredQueries.length === 0) reasons.push('未配置主查询，仅按页面结构判定')
  } else if (!observed) {
    reasons.push('主查询未观察到响应（可能未发出、被导航取消或超出等待时间）')
  } else {
    expected.push('主查询成功')
    if (mainQuery.status !== 200) { reasons.push(`主查询 HTTP ${mainQuery.status}`); apiFailed = true }
    else if (mainQuery.code !== 0) { reasons.push(`主查询业务码 ${mainQuery.code}（非 0）`); apiFailed = true }
    else apiProven = true
  }

  let requiredBlocked = false
  let requiredProven = requiredQueries.length > 0

  for (const query of requiredQueries) {
    const label = query.name || query.url
    const expectedStatus = query.expectedStatus ?? 200
    const expectedCode = query.expectedCode ?? 0
    expected.push(`必需查询成功：${label}`)

    if (query.blocked) {
      requiredBlocked = true
      requiredProven = false
      reasons.push(`必需查询被只读策略拦截：${label}`)
      continue
    }

    const queryObserved = Boolean(query.observed ?? query.status !== null)
    if (!queryObserved) {
      requiredProven = false
      reasons.push(`必需查询未观察到响应：${label}（可能需要交互触发、被导航取消或超出等待时间）`)
      continue
    }

    if (query.status !== expectedStatus) {
      requiredProven = false
      apiFailed = true
      reasons.push(`必需查询 HTTP ${query.status}（期望 ${expectedStatus}）：${label}`)
    } else if (query.code !== expectedCode) {
      requiredProven = false
      apiFailed = true
      reasons.push(`必需查询业务码 ${query.code}（期望 ${expectedCode}）：${label}`)
    }
  }

  if (requiredBlocked) return { status: 'BLOCKED', reasons, expected }
  if (requiredQueries.length > 0 && requiredProven) apiProven = true

  const structure = STRUCTURE_KEYS.reduce((sum, key) => sum + Number(observation[key] || 0), 0)
  if (observation.pageType === 'custom' && structure === 0 && !apiProven) {
    reasons.push('自定义页只有文本，缺少表格/表单/画布/详情块等结构证据')
  }

  if (observation.consoleErrors > 0) reasons.push(`控制台报错 ${observation.consoleErrors} 条`)
  if (observation.requestFailures > 0) reasons.push(`请求失败 ${observation.requestFailures} 条`)

  if (apiFailed) return { status: 'FAIL', reasons, expected }
  if (!mounted || reasons.some((item) => /列表页没有表格容器|详情页缺少详情区域|表单页没有表单容器|看板页没有图表|页面未渲染/.test(item))) return { status: 'FAIL', reasons, expected }
  if (reasons.length) return { status: 'WARN', reasons, expected }
  return { status: 'PASS', reasons, expected }
}