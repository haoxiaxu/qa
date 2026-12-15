import assert from 'node:assert/strict'
import test from 'node:test'
import {
  WP3_ROUTES,
  aggregateWp3Verdict,
  classifyWp3,
  getWp3Route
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
    assert.equal(getWp3Route(route.key)?.routeId, route.routeId)
  }
})

function passEvidence() {
  return {
    entry: { attempted: true, observed: true, rowCount: 10 },
    navigation: { attempted: true, patternMatched: true, actualId: '1', expectedId: '1', idMatch: true, finalUrl: 'http://x/detail/1' },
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

test('WP3 裁决：ID 不一致、接口缺失、业务码异常、内容缺失均 FAIL', () => {
  const profile = getWp3Route('detailOutcome')
  assert.equal(
    classifyWp3(profile, { ...passEvidence(), navigation: { ...passEvidence().navigation, idMatch: false } }).reasonCode,
    'id-mismatch'
  )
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

test('WP3 汇总：FAIL 优先，部分 BLOCKED 仍保留 PASS 覆盖', () => {
  const pass = { name: 'A', status: 'PASS' }
  const blocked = { name: 'B', status: 'BLOCKED' }
  const fail = { name: 'C', status: 'FAIL' }

  assert.equal(aggregateWp3Verdict([pass, blocked]).status, 'PASS')
  assert.equal(aggregateWp3Verdict([pass, blocked]).blocked, 1)
  assert.equal(aggregateWp3Verdict([pass, fail]).status, 'FAIL')
  assert.equal(aggregateWp3Verdict([blocked]).status, 'BLOCKED')
})