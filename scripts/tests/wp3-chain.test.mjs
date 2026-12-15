import assert from 'node:assert/strict'
import test from 'node:test'
import {
  WP3_ROUTES,
  aggregateWp3Verdict,
  benefitCounts,
  classifyWp3,
  extractResponseId,
  getWp3Route,
  isWp3BusinessWritePath,
  isWp3ReadOnlyPost,
  isWp3WritePath,
  pickActionRow,
  selectBenefitCandidates,
  selectBusinessFinishRecord,
  summarizeApplicationScan,
  validateFlowTrackRecord,
  validateIdEvidence
} from '../site/lib/wp3-chain.mjs'

test('WP3 路由表：9 条路由、routeId 与入口唯一', () => {
  assert.equal(WP3_ROUTES.length, 9)
  assert.equal(new Set(WP3_ROUTES.map((item) => item.key)).size, 9)
  assert.equal(new Set(WP3_ROUTES.map((item) => item.routeId)).size, 9)

  for (const route of WP3_ROUTES) {
    assert.ok(route.parentRoute.startsWith('/'))
    assert.ok(route.navigationPattern instanceof RegExp)
    assert.ok(route.apiPattern instanceof RegExp)
    assert.ok(route.requiredTexts.length >= 2, `${route.key} 缺少页面关键内容`)
    assert.ok(['card', 'row', 'search-row', 'profit-track'].includes(route.mode))
    assert.ok(['url', 'body', 'none'].includes(route.requestIdSource), `${route.key} 未声明 ID 来源`)
    assert.equal(getWp3Route(route.key)?.routeId, route.routeId)
  }

  const flowTrack = getWp3Route('flowTrack')
  assert.equal(flowTrack.apiMethod, 'POST', '流程跟踪详情接口是 POST')
  assert.equal(flowTrack.requestIdSource, 'body', '流程跟踪 ID 在请求体，不在 URL 末段')
})

function passEvidence() {
  return {
    menu: { outcome: 'success', source: 'api' },
    entry: { attempted: true, observed: true, rowCount: 10 },
    navigation: {
      attempted: true,
      patternMatched: true,
      actualId: '1',
      expectedId: '1',
      idMatch: true,
      finalUrl: 'http://x/detail/1'
    },
    response: { observed: true, httpStatus: 200, code: 0, url: 'http://x/api/outcome/detail/1' },
    page: {
      requiredTexts: [
        { text: '成果编号', present: true },
        { text: '成果名称', present: true }
      ],
      failedChecks: [],
      subTableRows: 1
    },
    safety: { writeCount: 0 }
  }
}

test('WP3 裁决：完整只读详情 PASS', () => {
  const profile = getWp3Route('detailOutcome')
  assert.equal(classifyWp3(profile, passEvidence()).status, 'PASS')
})

test('WP3 裁决：入口无数据 BLOCKED，页面不可用 FAIL', () => {
  const profile = getWp3Route('detailOutcome')
  assert.equal(
    classifyWp3(profile, { ...passEvidence(), blocked: { reasonCode: 'no-row-data', reasons: ['无数据'] } }).status,
    'BLOCKED'
  )
  assert.equal(
    classifyWp3(profile, { ...passEvidence(), entry: { attempted: true, observed: false } }).reasonCode,
    'parent-page-not-ready'
  )
})

test('WP3.1 菜单初始化失败：不得 PASS，统一 BLOCKED', () => {
  const profile = getWp3Route('detailOutcome')
  const verdict = classifyWp3(profile, {
    ...passEvidence(),
    menu: { outcome: 'failed', source: 'api', reason: 'HTTP 500' }
  })
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'menu-bootstrap-failed')
})

test('WP3.1 ID 三态：true 继续、false FAIL、null/undefined BLOCKED', () => {
  const profile = getWp3Route('detailOutcome')
  assert.equal(classifyWp3(profile, { ...passEvidence(), navigation: { ...passEvidence().navigation, idMatch: true } }).status, 'PASS')

  const mismatch = classifyWp3(profile, { ...passEvidence(), navigation: { ...passEvidence().navigation, idMatch: false } })
  assert.equal(mismatch.status, 'FAIL')
  assert.equal(mismatch.reasonCode, 'id-mismatch')

  for (const value of [null, undefined]) {
    const unverified = classifyWp3(profile, { ...passEvidence(), navigation: { ...passEvidence().navigation, idMatch: value } })
    assert.equal(unverified.status, 'BLOCKED')
    assert.equal(unverified.reasonCode, 'id-unverified')
  }
})

test('WP3.1 ID 提取：使用捕获组，不再把 detail 当 ID', () => {
  assert.equal(
    extractResponseId('http://x/api/sys/application/externalRevenue/detail', /\/api\/sys\/application\/([^/]+)\/detail/),
    'externalRevenue'
  )
  assert.equal(extractResponseId('http://x/api/outcome/detail/123', /\/api\/outcome\/detail\/([^/?#]+)/), '123')
  assert.equal(extractResponseId('http://x/api/outcome/detail', /\/api\/outcome\/detail\/([^/?#]+)/), '')
  assert.equal(
    extractResponseId('http://x/api/sys/application/externalRevenue/detail', /\/api\/sys\/application\/[^/]+\/detail/),
    '',
    '没有捕获组时必须返回空，禁止用 URL 末段猜测'
  )
})

test('WP3.1 URL ID 缺失/接口 ID 缺失：false vs null', () => {
  const profile = getWp3Route('detailOutcome')
  const missingPageId = validateIdEvidence(profile, {
    pageUrl: 'http://x/detailOutcome',
    responseUrl: 'http://x/api/outcome/detail/123'
  })
  assert.equal(missingPageId.idMatch, false)

  const missingApiId = validateIdEvidence(profile, {
    pageUrl: 'http://x/detailOutcome/123',
    responseUrl: 'http://x/api/outcome/detail'
  })
  assert.equal(missingApiId.idMatch, null)

  const ok = validateIdEvidence(profile, {
    pageUrl: 'http://x/detailOutcome/123',
    responseUrl: 'http://x/api/outcome/detail/123'
  })
  assert.equal(ok.idMatch, true)
})

test('WP3.1 流程跟踪：recordId 与请求体 id 一致才 true，缺请求体 id 为 null', () => {
  assert.equal(validateFlowTrackRecord('abc', { id: 'abc' }).idMatch, true)
  assert.equal(validateFlowTrackRecord('abc', { id: 'def' }).idMatch, false)
  assert.equal(validateFlowTrackRecord('abc', {}).idMatch, null)
  assert.equal(validateFlowTrackRecord('', { id: 'abc' }).idMatch, false)
})

test('WP3.1 商机结项：必须 true 才合格，false 不选，缺记录返回空', () => {
  const records = [
    { opportunityCode: 'KCSJ20260831001', canProjectCompletion: false, opportunityStatus: 'FOLLOWING' },
    { opportunityCode: 'KCSJ20260831001', canProjectCompletion: true, opportunityStatus: 'FOLLOWING' }
  ]
  const selected = selectBusinessFinishRecord(records, ['KCSJ20260831001'])
  assert.equal(selected.record?.canProjectCompletion, true)
  assert.equal(selected.checked.length, 2)

  const none = selectBusinessFinishRecord(
    [{ opportunityCode: 'KCSJ20260831001', canProjectCompletion: false }],
    ['KCSJ20260831001']
  )
  assert.equal(none.record, null)

  const absent = selectBusinessFinishRecord([], ['KCSJ20260831001'])
  assert.equal(absent.record, null)
  assert.equal(absent.matchedCount, 0)
})

test('WP3.1 行操作：跳过无权限首行，选择真实可用行', () => {
  assert.deepEqual(
    pickActionRow([
      { index: 0, directEnabled: false, dropdownEnabled: false },
      { index: 1, directEnabled: false, dropdownEnabled: true }
    ]),
    { index: 1, mode: 'dropdown' }
  )
  assert.deepEqual(
    pickActionRow([
      { index: 0, directEnabled: false, dropdownEnabled: false },
      { index: 1, directEnabled: true, dropdownEnabled: false }
    ]),
    { index: 1, mode: 'direct' }
  )
  assert.equal(pickActionRow([{ index: 0, directEnabled: false, dropdownEnabled: false }]), null)
})

test('WP3.1 流程跟踪：三类效益计数与候选筛选', () => {
  const empty = benefitCounts({})
  assert.equal(empty.total, 0)
  const counts = benefitCounts({
    sysExternalRevenues: [{ id: 1 }],
    sysCostReductions: [{ id: 2 }, { id: 3 }],
    sysMarketBenefitList: [{ id: 4 }],
    sysOtherBenefits: []
  })
  assert.deepEqual(counts, {
    counts: { externalRevenue: 1, costReduction: 2, market: 1, other: 0 },
    total: 4
  })
  assert.equal(benefitCounts({ sysMarketBenefits: [{ id: 9 }] }).counts.market, 1, '兼容旧字段名')

  const candidates = selectBenefitCandidates([
    { code: 'A', total: 0 },
    { code: 'B', total: 2 },
    { code: 'C', total: 1 }
  ])
  assert.deepEqual(candidates.map((item) => item.code), ['B', 'C'], '无效益记录的应用不进入 UI 检查')
})

test('WP3.1 流程跟踪：分页扫描摘要覆盖全部页', () => {
  const summary = summarizeApplicationScan(
    [{ pageNo: 1, records: 10 }, { pageNo: 2, records: 10 }, { pageNo: 3, records: 9 }],
    [{ outcomeCode: 'A' }, { outcomeCode: 'B' }]
  )
  assert.equal(summary.pages, 3)
  assert.equal(summary.records, 2)
  assert.deepEqual(summary.pageNumbers, [1, 2, 3])
  assert.equal(summary.lastPageRecords, 9)
})

test('WP3.1 只读路径：完整匹配，未分类 POST 一律视为写', () => {
  assert.equal(isWp3ReadOnlyPost('/api/outcome/page'), true)
  assert.equal(isWp3ReadOnlyPost('/api/outcome/pageDelete'), false)
  assert.equal(isWp3WritePath('/api/outcome/pageDelete', 'POST'), true)
  assert.equal(isWp3WritePath('/api/sys/application/externalRevenue/detail', 'POST'), true)
  assert.equal(isWp3WritePath('/api/sys/analytics/page-view', 'POST'), true, '埋点不是业务只读接口')
  assert.equal(isWp3BusinessWritePath('/api/sys/analytics/page-view', 'POST'), false, '埋点不计入业务写')
  assert.equal(isWp3BusinessWritePath('/api/outcome/outcomeList', 'POST'), false)
  assert.equal(isWp3BusinessWritePath('/api/businessOpportunity/queryBusinessOpportunityPage', 'POST'), false)
  assert.equal(isWp3BusinessWritePath('/api/sys/role/delete', 'POST'), true)
  assert.equal(isWp3BusinessWritePath('/api/sys/outcomemanage/patent/detail', 'POST'), false, '成果详情 POST 是只读')
  assert.equal(isWp3BusinessWritePath('/api/sys/achievementpromotion/comment/getCommentList', 'POST'), false, '评论列表 POST 是只读')
  assert.equal(isWp3BusinessWritePath('/api/sys/achievementpromotion/comment/getCommentPage', 'POST'), false, '评论分页 POST 是只读')
  assert.equal(isWp3BusinessWritePath('/api/sys/outcomemanage/patent/pageDelete', 'POST'), true, '删除仍然算写')
  assert.equal(isWp3WritePath('/api/outcome/page', 'GET'), false)
  assert.equal(isWp3WritePath('/api/outcome/page', 'POST'), false)
})

test('WP3 裁决：接口缺失、业务码异常、内容缺失均 FAIL', () => {
  const profile = getWp3Route('detailOutcome')
  assert.equal(
    classifyWp3(profile, { ...passEvidence(), response: { observed: false } }).reasonCode,
    'detail-api-missing'
  )
  assert.equal(
    classifyWp3(profile, { ...passEvidence(), response: { observed: true, httpStatus: 200, code: 500 } }).reasonCode,
    'detail-api-biz'
  )
  assert.equal(
    classifyWp3(profile, {
      ...passEvidence(),
      page: { ...passEvidence().page, requiredTexts: [{ text: '成果编号', present: false }, { text: '成果名称', present: true }] }
    }).reasonCode,
    'required-content-missing'
  )
  assert.equal(
    classifyWp3(profile, { ...passEvidence(), safety: { writeCount: 1 } }).reasonCode,
    'unexpected-write-request'
  )
})

test('WP3 产品详情：子产品表为空 FAIL，query 缺失 FAIL', () => {
  const profile = getWp3Route('productDetail')
  assert.equal(
    classifyWp3(profile, {
      ...passEvidence(),
      page: { ...passEvidence().page, requiredTexts: [{ text: '产品信息', present: true }, { text: '子产品信息', present: true }], subTableRows: 0 }
    }).reasonCode,
    'sub-table-empty'
  )
  assert.equal(
    classifyWp3(profile, {
      ...passEvidence(),
      page: { ...passEvidence().page, requiredTexts: [{ text: '产品信息', present: true }, { text: '子产品信息', present: true }], failedChecks: ['URL 缺少 query 参数 productId'] }
    }).reasonCode,
    'page-check-failed'
  )
})

test('WP3 裁决：关键业务名称未回显 FAIL', () => {
  const profile = getWp3Route('productDetail')
  assert.equal(
    classifyWp3(profile, {
      ...passEvidence(),
      page: {
        ...passEvidence().page,
        requiredTexts: [{ text: '产品信息', present: true }, { text: '子产品信息', present: true }],
        keyValue: { field: 'productName', value: '5G新通话-DC基础功能', present: false }
      }
    }).reasonCode,
    'key-value-not-rendered'
  )
})

test('WP3 汇总：FAIL 优先；任一 BLOCKED 时汇总不得 PASS', () => {
  const pass = { name: 'A', status: 'PASS' }
  const blocked = { name: 'B', status: 'BLOCKED' }
  const fail = { name: 'C', status: 'FAIL' }

  assert.equal(aggregateWp3Verdict([pass, blocked]).status, 'BLOCKED')
  assert.equal(aggregateWp3Verdict([pass, blocked]).blocked, 1)
  assert.equal(aggregateWp3Verdict([pass, fail]).status, 'FAIL')
  assert.equal(aggregateWp3Verdict([blocked]).status, 'BLOCKED')
  assert.equal(aggregateWp3Verdict([pass]).status, 'PASS')
})