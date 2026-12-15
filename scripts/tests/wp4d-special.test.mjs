import test from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregateSpecialVerdict,
  checkApiResults,
  checkCharts,
  checkComponents,
  checkContent,
  checkFlow,
  checkMetricCorrespondence,
  classifySpecialPage,
  renderSpecialMarkdown
} from '../site/lib/wp4d-special.mjs'

const customCfg = {
  key: 'demo', routeId: 'web.Demo', name: '示例页', specialType: 'custom', path: '/demo',
  expectedTexts: ['成果卡片', '搜索'],
  minTextLength: 100,
  buttons: ['查询'],
  components: [{ name: '成果卡片', selector: '.outcome-card', min: 2 }],
  apis: [{ method: 'POST', path: '/api/demo/page', match: 'exact' }]
}

const dashboardCfg = {
  key: 'board', routeId: 'platform.Board', name: '看板', specialType: 'dashboard', path: '/board',
  expectedTexts: ['成果总数'],
  charts: { min: 2 },
  metricCorrespondence: true,
  apis: [{ method: 'POST', path: '/api/board/core', match: 'exact' }]
}

const flowCfg = {
  key: 'flow', routeId: 'platform.Flow', name: '流程页', specialType: 'business', path: '/flow',
  expectedTexts: ['分润信息'],
  flow: { minNodes: 2, requireActions: true, statusTexts: ['待审批'] }
}

function obs(overrides = {}) {
  return {
    menuBootstrap: { outcome: 'success' },
    open: { ok: true, loginRedirect: false, finalUrl: 'http://x/demo', textLength: 500 },
    content: { ok: true },
    components: { failures: [] },
    apis: { results: [], missing: [], httpFailures: [], bizFailures: [], emptyData: [] },
    charts: { applicable: false, ok: true },
    metric: { applicable: false },
    flow: { applicable: false, ok: true },
    jsErrors: [],
    safety: { writeCount: 0 },
    ...overrides
  }
}

test('checkContent：核心文案、长度、表格行、按钮分别校验', () => {
  const result = checkContent({ ...customCfg, tables: 1, minRows: 2 }, {
    bodyText: '成果卡片 搜索', textLength: 500, tables: 1, rows: 3,
    buttons: [{ text: '查询' }, { text: '重置' }]
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.missingTexts, [])
})

test('checkContent：内容缺失时给出具体缺项而非笼统失败', () => {
  const result = checkContent(customCfg, { bodyText: '成果卡片', textLength: 50, buttons: [] })
  assert.equal(result.ok, false)
  assert.deepEqual(result.missingTexts, ['搜索'])
  assert.equal(result.tooShort, true)
  assert.deepEqual(result.missingButtons, ['查询'])
})

test('checkComponents：按选择器统计真实 DOM 数量', () => {
  assert.equal(checkComponents(customCfg, { componentCounts: { '.outcome-card': 5 } }).failures.length, 0)
  const failed = checkComponents(customCfg, { componentCounts: { '.outcome-card': 1 } })
  assert.equal(failed.failures[0].name, '成果卡片')
  assert.equal(failed.failures[0].count, 1)
})

test('checkApiResults：命中、缺失、HTTP 异常、业务 code 异常分开记录', () => {
  const expected = [
    { method: 'POST', path: '/api/a', match: 'exact' },
    { method: 'POST', path: '/api/b', match: 'exact' },
    { method: 'GET', path: '/api/c', match: 'prefix' }
  ]
  const result = checkApiResults(expected, [
    { method: 'POST', url: 'http://x/api/a', httpStatus: 200, code: 0, data: { total: 1 } },
    { method: 'POST', url: 'http://x/api/b', httpStatus: 500, code: 500, data: null },
    { method: 'GET', url: 'http://x/api/c/1', httpStatus: 200, code: 7, data: null }
  ])
  assert.equal(result.missing.length, 0)
  assert.equal(result.httpFailures.length, 1)
  assert.equal(result.bizFailures.length, 1)
  assert.equal(result.results[2].observed, true)
})

test('checkApiResults：空数据单独暴露，不混同接口失败', () => {
  const result = checkApiResults(
    [{ method: 'POST', path: '/api/a', match: 'exact' }],
    [{ method: 'POST', url: 'http://x/api/a', httpStatus: 200, code: 0, dataEmpty: true }]
  )
  assert.equal(result.emptyData.length, 1)
  assert.equal(result.httpFailures.length, 0)
})

test('checkCharts：Canvas 有尺寸才算渲染', () => {
  const result = checkCharts(dashboardCfg, { canvases: 3, canvasesRendered: 2, svgsRendered: 0 })
  assert.equal(result.chartCount, 3)
  assert.equal(result.rendered, 2)
  assert.equal(result.ok, true)
  assert.equal(checkCharts(dashboardCfg, { canvases: 3, canvasesRendered: 1 }).ok, false)
})

test('checkMetricCorrespondence：接口数值能在页面正文中对应', () => {
  const hit = checkMetricCorrespondence({ total: 46, amount: 4555 }, '成果总数 46 对外创收 4,555 元')
  assert.equal(hit.applicable, true)
  assert.ok(hit.matched >= 1)
  const miss = checkMetricCorrespondence({ total: 46 }, '成果总数 --')
  assert.equal(miss.matched, 0)
})

test('checkFlow：节点数与操作按钮共同决定流程页结论', () => {
  const ok = checkFlow(flowCfg, { flowNodes: 3, flowActions: [{ text: '提交', disabled: false }], bodyText: '分润信息 待审批' })
  assert.equal(ok.ok, true)
  const failed = checkFlow(flowCfg, { flowNodes: 1, flowActions: [], bodyText: '' })
  assert.equal(failed.ok, false)
  assert.equal(failed.failures.length, 3)
})

test('classifySpecialPage：正常自定义页 PASS', () => {
  const verdict = classifySpecialPage(customCfg, obs())
  assert.equal(verdict.status, 'PASS')
})

test('classifySpecialPage：登录重定向优先判 FAIL', () => {
  const verdict = classifySpecialPage(customCfg, obs({ open: { ok: false, loginRedirect: true, finalUrl: 'http://x/login' } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'login-redirect')
})

test('classifySpecialPage：业务写请求直接判 FAIL', () => {
  const verdict = classifySpecialPage(customCfg, obs({ safety: { writeCount: 1 } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'unexpected-write-request')
})

test('classifySpecialPage：看板图表未渲染判 FAIL，指标可对应才 PASS', () => {
  const charts = classifySpecialPage(dashboardCfg, obs({ charts: { applicable: true, ok: false, chartCount: 3, rendered: 1, expected: 2 } }))
  assert.equal(charts.reasonCode, 'chart-not-rendered')
  const metric = classifySpecialPage(dashboardCfg, obs({
    charts: { applicable: true, ok: true, chartCount: 3, rendered: 3, expected: 2 },
    metric: { applicable: true, matched: 0, checked: 10 }
  }))
  assert.equal(metric.reasonCode, 'metric-not-corresponding')
  const ok = classifySpecialPage(dashboardCfg, obs({
    charts: { applicable: true, ok: true, chartCount: 3, rendered: 3, expected: 2 },
    metric: { applicable: true, matched: 2, checked: 10 }
  }))
  assert.equal(ok.status, 'PASS')
})

test('classifySpecialPage：流程页缺少操作按钮判 FAIL', () => {
  const verdict = classifySpecialPage(flowCfg, obs({ flow: { applicable: true, ok: false, failures: ['页面没有渲染流程操作按钮'] } }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'flow-not-rendered')
})

test('classifySpecialPage：JS 异常判 FAIL，BLOCKED 原样保留', () => {
  assert.equal(classifySpecialPage(customCfg, obs({ jsErrors: ['boom'] })).reasonCode, 'page-js-error')
  const blocked = classifySpecialPage(customCfg, obs({ blocked: { reasonCode: 'no-flow-record', reasons: ['无流程记录'] } }))
  assert.equal(blocked.status, 'BLOCKED')
  assert.equal(blocked.reasonCode, 'no-flow-record')
})

test('aggregateSpecialVerdict：按类型统计，FAIL 优先于 BLOCKED', () => {
  const result = aggregateSpecialVerdict([
    { routeId: 'a', specialType: 'custom', status: 'PASS' },
    { routeId: 'b', specialType: 'dashboard', status: 'FAIL' },
    { routeId: 'c', specialType: 'business', status: 'BLOCKED' }
  ])
  assert.equal(result.status, 'FAIL')
  assert.deepEqual(result.counts, { PASS: 1, FAIL: 1, BLOCKED: 1, NOT_APPLICABLE: 0 })
  assert.equal(result.byType.dashboard.FAIL, 1)
  assert.deepEqual(result.blockedPages, ['c'])
})

test('renderSpecialMarkdown：写入结论、原因与接口表', () => {
  const md = renderSpecialMarkdown({
    key: 'demo', name: '示例页', routeId: 'web.Demo', status: 'PASS', reasonCode: 'custom-verified',
    specialType: 'custom', open: { finalUrl: 'http://x/demo', textLength: 500 },
    entry: { mode: 'direct' }, apis: { results: [{ method: 'POST', path: '/api/a', observed: true, httpStatus: 200, code: 0, dataEmpty: false }] },
    charts: { applicable: false }, flow: { applicable: false }, safety: { writeCount: 0 }, durationMs: 12,
    reasons: [], components: { checks: [] }, screenshots: []
  })
  assert.match(md, /结论：\*\*PASS\*\*/)
  assert.match(md, /POST \/api\/a/)
})