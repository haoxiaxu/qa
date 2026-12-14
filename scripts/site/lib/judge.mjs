/**
 * L2 通过条件的判定器（纯函数，便于单测）。
 *
 * 口径：主查询被只读策略拦截记 BLOCKED，不是产品 FAIL；
 * 页面能打开但容器缺失记 WARN/FAIL，绝不把「页面可用率」当成业务通过率。
 */

const TEXT_MOUNT = 120

/**
 * @param {{
 *   pageType: 'list'|'detail'|'form'|'dashboard'|'custom'|'layout',
 *   docStatus: number|null, navError: string, bodyTextLength: number,
 *   tables: number, searchForms: number, forms: number, canvases: number, detailBlocks: number,
 *   mainQuery: {status: number|null, code: number|null, blocked: boolean}|null,
 *   consoleErrors: number, requestFailures: number
 * }} observation
 * @returns {{status: 'PASS'|'WARN'|'FAIL'|'BLOCKED', reasons: string[], expected: string[]}}
 */
export function decide(observation) {
  const reasons = []
  const expected = []

  if (observation.pageType === 'layout') return { status: 'BLOCKED', reasons: ['布局容器路由，不是业务页面'], expected: [] }
  if (observation.navError) return { status: 'BLOCKED', reasons: [`导航失败：${observation.navError}`], expected: [] }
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

  if (observation.mainQuery?.blocked) return { status: 'BLOCKED', reasons: [...reasons, '主查询被只读策略拦截'], expected }
  let apiFailed = false
  if (observation.mainQuery && !observation.mainQuery.blocked) {
    expected.push('主查询成功')
    if (observation.mainQuery.status !== 200) { reasons.push(`主查询 HTTP ${observation.mainQuery.status}`); apiFailed = true }
    else if (observation.mainQuery.code !== 0) { reasons.push(`主查询业务码 ${observation.mainQuery.code}（非 0）`); apiFailed = true }
  }

  if (observation.consoleErrors > 0) reasons.push(`控制台报错 ${observation.consoleErrors} 条`)
  if (observation.requestFailures > 0) reasons.push(`请求失败 ${observation.requestFailures} 条`)

  if (apiFailed) return { status: 'FAIL', reasons, expected }
  if (!mounted || reasons.some((item) => /表格容器|详情区域|表单容器|图表|未渲染/.test(item))) return { status: 'FAIL', reasons, expected }
  if (reasons.length) return { status: 'WARN', reasons, expected }
  return { status: 'PASS', reasons, expected }
}
