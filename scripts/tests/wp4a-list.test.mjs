import assert from 'node:assert/strict'
import test from 'node:test'
import {
  aggregateListVerdict,
  classifyListPage,
  naFacet,
  passFacet,
  failFacet,
  blockedFacet,
  pickQueryValue,
  queryResultsMatch,
  renderListMarkdown
} from '../site/lib/wp4a-list.mjs'

const baseProfile = { key: 'demo', routeId: 'platform.Demo', name: '演示', path: '/demo', columns: ['名称'] }

test('classifyListPage: 全部能力 PASS 才是 PASS', () => {
  const verdict = classifyListPage(baseProfile, {
    facets: {
      open: passFacet('page-opened'),
      table: passFacet('table-rendered'),
      query: passFacet('query-verified'),
      reset: passFacet('reset-verified'),
      pagination: naFacet('no-second-page'),
      rowAction: naFacet('no-readonly-row-action')
    }
  })
  assert.equal(verdict.status, 'PASS')
  assert.equal(verdict.reasonCode, 'list-functional-verified')
})

test('classifyListPage: 任意能力 FAIL 优先于 BLOCKED', () => {
  const verdict = classifyListPage(baseProfile, {
    facets: {
      open: passFacet(),
      table: blockedFacet('no-record'),
      query: failFacet('query-result-mismatch', ['值不匹配'])
    }
  })
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'query-failed')
})

test('classifyListPage: 无 FAIL 时有 BLOCKED 则为 BLOCKED', () => {
  const verdict = classifyListPage(baseProfile, {
    facets: { open: passFacet(), table: blockedFacet('no-record', ['0 条']) }
  })
  assert.equal(verdict.status, 'BLOCKED')
  assert.match(verdict.reasonCode, /table-blocked/)
})

test('classifyListPage: 全部 N/A 时不是 PASS', () => {
  const verdict = classifyListPage(baseProfile, {
    facets: {
      open: naFacet(),
      table: naFacet(),
      query: naFacet(),
      reset: naFacet(),
      pagination: naFacet(),
      rowAction: naFacet()
    }
  })
  assert.equal(verdict.status, 'NOT_APPLICABLE')
})

test('classifyListPage: 非列表页直接 N/A', () => {
  const verdict = classifyListPage({ ...baseProfile, notList: true, note: '项目投入详情页' })
  assert.equal(verdict.status, 'NOT_APPLICABLE')
  assert.equal(verdict.reasonCode, 'not-a-list-page')
})

test('classifyListPage: 执行异常为 FAIL', () => {
  const verdict = classifyListPage(baseProfile, { executionError: 'goto timeout' })
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'execution-error')
})

test('classifyListPage: 业务写请求为 FAIL', () => {
  const verdict = classifyListPage(baseProfile, {
    facets: { open: passFacet(), safety: failFacet('unexpected-write-request', ['1 个写请求']) }
  })
  assert.equal(verdict.status, 'FAIL')
})

test('aggregateListVerdict: 任一 FAIL 则整体 FAIL，并统计四态', () => {
  const aggregate = aggregateListVerdict([
    { routeId: 'a', status: 'PASS' },
    { routeId: 'b', status: 'BLOCKED' },
    { routeId: 'c', status: 'NOT_APPLICABLE' },
    { routeId: 'd', status: 'FAIL' }
  ])
  assert.equal(aggregate.status, 'FAIL')
  assert.deepEqual(aggregate.counts, { PASS: 1, FAIL: 1, BLOCKED: 1, NOT_APPLICABLE: 1 })
  assert.deepEqual(aggregate.failedPages, ['d'])
})

test('aggregateListVerdict: 无 FAIL 有 BLOCKED 则 BLOCKED', () => {
  const aggregate = aggregateListVerdict([
    { routeId: 'a', status: 'PASS' },
    { routeId: 'b', status: 'BLOCKED' }
  ])
  assert.equal(aggregate.status, 'BLOCKED')
})

test('aggregateListVerdict: 全部 N/A 则 N/A', () => {
  const aggregate = aggregateListVerdict([{ routeId: 'a', status: 'NOT_APPLICABLE' }])
  assert.equal(aggregate.status, 'NOT_APPLICABLE')
})

test('pickQueryValue: 跳过空值、占位符和超长值', () => {
  const records = [
    { name: '' },
    { name: '-' },
    { name: 'x'.repeat(81) },
    { name: '  真实名称  ' }
  ]
  assert.equal(pickQueryValue(records, 'name'), '真实名称')
})

test('pickQueryValue: 支持数字并转字符串', () => {
  assert.equal(pickQueryValue([{ code: 20261215 }], 'code'), '20261215')
})

test('pickQueryValue: 无可用值返回空串', () => {
  assert.equal(pickQueryValue([{ name: '' }], 'name'), '')
  assert.equal(pickQueryValue(null, 'name'), '')
})

test('queryResultsMatch: 全部结果包含查询值才算匹配', () => {
  const result = queryResultsMatch([{ name: '测试成果A' }, { name: '测试成果B' }], 'name', '测试成果')
  assert.equal(result.matched, true)
  assert.equal(result.checked, 2)
})

test('queryResultsMatch: 任意结果不匹配则 FAIL 证据', () => {
  const result = queryResultsMatch([{ name: '测试成果A' }, { name: '别的成果' }], 'name', '测试成果')
  assert.equal(result.matched, false)
  assert.equal(result.checked, 2)
  assert.equal(result.mismatches.length, 1)
  assert.equal(result.mismatches[0].actual, '别的成果')
})

test('queryResultsMatch: 空结果不算匹配', () => {
  assert.equal(queryResultsMatch([], 'name', '测试').matched, false)
})

test('renderListMarkdown: 输出结论、能力表和查询信息', () => {
  const markdown = renderListMarkdown({
    name: '演示页',
    routeId: 'platform.Demo',
    status: 'PASS',
    reasonCode: 'list-functional-verified',
    path: '/demo',
    mainQuery: { method: 'POST', path: '/api/demo/page', httpStatus: 200, code: 0 },
    table: { rowCount: 2, headers: ['名称'] },
    query: { applicable: true, label: '名称', value: '测试', request: { name: '测试' }, resultCount: 1, matched: true },
    pagination: { applicable: true, total: 30, pageSize: 10, secondPageCount: 10, firstRowChanged: true },
    facets: { open: passFacet(), table: passFacet(), query: passFacet(), reset: passFacet(), pagination: passFacet(), rowAction: naFacet() },
    screenshots: ['/tmp/demo.png'],
    safety: { writeCount: 0, nonGetRequestCount: 3 },
    durationMs: 1234
  })
  assert.match(markdown, /结论：\*\*PASS\*\*/)
  assert.match(markdown, /字段：名称/)
  assert.match(markdown, /值：测试/)
  assert.match(markdown, /第二页：10 条/)
  assert.match(markdown, /业务写请求：0/)
})