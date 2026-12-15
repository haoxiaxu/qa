import assert from 'node:assert/strict'
import test from 'node:test'
import {
  aggregateListVerdict,
  classifyListPage,
  naFacet,
  passFacet,
  failFacet,
  blockedFacet,
  paginationRequestCheck,
  pickQueryValue,
  queryResultsMatch,
  resetRestored,
  secondPageChanged,
  tableRowCountConsistent,
  uiQueryResultsMatch,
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

test('uiQueryResultsMatch: 页面每一行都必须包含查询值', () => {
  const ok = uiQueryResultsMatch(['测试成果A', '测试成果B'], '测试成果')
  assert.equal(ok.matched, true)
  const bad = uiQueryResultsMatch(['测试成果A', '', '别的成果'], '测试成果')
  assert.equal(bad.matched, false)
  assert.equal(bad.mismatches.length, 2)
})

test('uiQueryResultsMatch: 页面没有行时不算匹配', () => {
  assert.equal(uiQueryResultsMatch([], '测试').matched, false)
})

test('tableRowCountConsistent: 普通列表行数必须与接口当前页一致', () => {
  assert.equal(tableRowCountConsistent({ uiRowCount: 10, apiRecordCount: 10 }).consistent, true)
  assert.equal(tableRowCountConsistent({ uiRowCount: 0, apiRecordCount: 10 }).consistent, false)
  assert.equal(tableRowCountConsistent({ uiRowCount: 9, apiRecordCount: 10 }).consistent, false)
})

test('tableRowCountConsistent: 树表允许子节点展开成更多行', () => {
  assert.equal(tableRowCountConsistent({ uiRowCount: 291, apiRecordCount: 40, treeTable: true }).consistent, true)
  assert.equal(tableRowCountConsistent({ uiRowCount: 0, apiRecordCount: 40, treeTable: true }).consistent, false)
})

test('resetRestored: 行数、首行、总数都恢复才算恢复', () => {
  const baseline = { rowCount: 10, firstRowText: 'A 1', total: 100 }
  assert.equal(resetRestored({ baseline, after: { rowCount: 10, firstRowText: 'A 1', total: 100 } }).restored, true)
  const fewer = resetRestored({ baseline, after: { rowCount: 1, firstRowText: 'A 1', total: 100 } })
  assert.equal(fewer.restored, false)
  assert.match(fewer.mismatches[0], /行数未恢复/)
  assert.equal(resetRestored({ baseline, after: { rowCount: 10, firstRowText: 'B 2', total: 100 } }).restored, false)
})

test('paginationRequestCheck: 第二页必须显式携带 page=2 且页大小一致', () => {
  assert.equal(paginationRequestCheck({ request: { pageNumber: 2, pageSize: 10 }, firstPageSize: 10 }).ok, true)
  const missing = paginationRequestCheck({ request: { pageSize: 10 }, firstPageSize: 10 })
  assert.equal(missing.ok, false)
  assert.match(missing.reasons[0], /未携带/)
  const wrongSize = paginationRequestCheck({ request: { pageNumber: 2, pageSize: 20 }, firstPageSize: 10 })
  assert.equal(wrongSize.ok, false)
})

test('secondPageChanged: 首行变化且非整页重复才算真实翻页', () => {
  assert.equal(secondPageChanged({ firstRows: ['A', 'B'], secondRows: ['C', 'D'] }).changed, true)
  assert.equal(secondPageChanged({ firstRows: ['A', 'B'], secondRows: ['A', 'B'] }).changed, false)
  assert.equal(secondPageChanged({ firstRows: ['A', 'B'], secondRows: ['A', 'C'] }).firstRowChanged, false)
})

test('renderListMarkdown: 输出结论、能力表和查询信息', () => {
  const markdown = renderListMarkdown({
    name: '演示页',
    routeId: 'platform.Demo',
    status: 'PASS',
    reasonCode: 'list-functional-verified',
    path: '/demo',
    mainQuery: { method: 'POST', path: '/api/demo/page', httpStatus: 200, code: 0, resultCount: 2 },
    table: { rowCount: 2, headers: ['名称'], rowCountConsistent: true },
    baseline: { rowCount: 2, firstRowText: '测试 A', total: 30 },
    query: { applicable: true, label: '名称', value: '测试', request: { name: '测试' }, resultCount: 1, matched: true, uiRowCount: 1, uiMatched: true },
    reset: { applicable: true, baselineRowCount: 2, afterRowCount: 2, requestCount: 1, duplicateSubmitCount: 0, restored: true, mismatches: [] },
    pagination: { applicable: true, total: 30, pageSize: 10, secondPageCount: 10, secondPageRowCount: 10, requestPage: 2, requestPageSize: 10, firstRowChanged: true, overlapCount: 0 },
    facets: { open: passFacet(), table: passFacet(), query: passFacet(), reset: passFacet(), pagination: passFacet(), rowAction: naFacet() },
    screenshots: ['/tmp/demo.png'],
    safety: { writeCount: 0, nonGetRequestCount: 3 },
    durationMs: 1234
  })
  assert.match(markdown, /结论：\*\*PASS\*\*/)
  assert.match(markdown, /字段：名称/)
  assert.match(markdown, /值：测试/)
  assert.match(markdown, /第二页接口\/页面：10 \/ 10 条/)
  assert.match(markdown, /列表恢复：是/)
  assert.match(markdown, /业务写请求：0/)
})