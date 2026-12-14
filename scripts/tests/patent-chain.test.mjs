import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PATENT_DETAIL_FIELDS,
  PATENT_FORM_FIELDS,
  aggregatePatentVerdict,
  classifyPatentDetail,
  classifyPatentEdit,
  classifyPatentList,
  compareDetailFields,
  detailBodyIdMatch,
  extractRecordPage,
  isPatentWritePath,
  renderPatentChainMarkdown,
  selectPatentEditable
} from '../site/lib/patent-chain.mjs'

function detailJson(data = {}) {
  return { code: 0, msg: 'success', data }
}

function baseDetailObservation(overrides = {}) {
  return {
    entry: { state: 'allowed', mode: 'dropdown', buttonCount: 1, disabled: false, visible: true },
    navigation: { expectedId: '1001', actualId: '1001', idMatch: true, finalUrl: 'http://x/patentManage/detail/1001' },
    request: { observed: true, blocked: false, bodyId: '1001', bodyIdMatch: true },
    response: { observed: true, httpStatus: 200, code: 0, blocked: false },
    comparison: { fields: [], mismatches: [] },
    safety: { unexpectedWriteCount: 0 },
    ...overrides
  }
}

function baseEditObservation(overrides = {}) {
  return {
    eligibility: { browserEligibleCount: 1, statusCounts: { draft: 1 }, probe: { draft: 20, rejected: 0 } },
    reach: { attempted: true, reached: true, keyword: '测试专利1', reason: '' },
    entry: { state: 'allowed', mode: 'direct', buttonCount: 1, disabled: false, visible: true },
    navigation: { expectedId: '2002', actualId: '2002', idMatch: true, finalUrl: 'http://x/patentManage/edit/2002' },
    request: { observed: true, blocked: false, bodyId: '2002', bodyIdMatch: true },
    response: { observed: true, httpStatus: 200, code: 0, blocked: false },
    comparison: { fields: [], mismatches: [] },
    safety: { unexpectedWriteCount: 0 },
    ...overrides
  }
}

test('专利分页：data 为数组且总数在顶层 totalRecords 时可提取', () => {
  const page = extractRecordPage({
    code: 0,
    totalRecords: 13398,
    data: [
      { id: '1', status: 'pendingReview', patentName: 'A' },
      { id: '2', status: 'draft', patentName: 'B' }
    ]
  })
  assert.equal(page.code, 0)
  assert.equal(page.total, 13398)
  assert.equal(page.records.length, 2)

  const selection = selectPatentEditable(page.records)
  assert.deepEqual(selection.eligible.map((item) => item.id), ['2'])
  assert.equal(selection.selected.statusLabel, '草稿')
})

test('专利分页：兼容 data.records 形态', () => {
  const page = extractRecordPage({ code: 0, data: { total: 3, records: [{ id: 9, status: 'rejected' }] } })
  assert.equal(page.total, 3)
  assert.equal(page.records[0].id, 9)
})

test('详情字段：空值按页面 “-” 占位比较，非空值一致时通过', () => {
  const json = detailJson({
    proposalNumber: 'ZL001',
    patentName: '测试专利',
    applicant: '',
    applicationCountry: '中国'
  })
  const actual = {
    proposalNumber: 'ZL001',
    patentName: '测试专利',
    applicant: '-',
    applicationCountry: '中国'
  }
  const fields = PATENT_DETAIL_FIELDS.filter((f) =>
    ['proposalNumber', 'patentName', 'applicant', 'applicationCountry'].includes(f.key))
  const result = compareDetailFields(json, actual, fields)
  const byKey = Object.fromEntries(result.fields.map((f) => [f.key, f]))
  assert.equal(byKey.applicant.expected, '-')
  assert.equal(byKey.applicant.match, true)
  assert.equal(byKey.patentName.match, true)
  assert.equal(result.mismatches.length, 0)
})

test('详情字段：页面值与接口不一致时定位到具体字段', () => {
  const json = detailJson({ patentName: '真实名称', firstInventor: 'xin' })
  const actual = { patentName: '错误名称', firstInventor: 'xin' }
  const fields = PATENT_DETAIL_FIELDS.filter((f) => ['patentName', 'firstInventor'].includes(f.key))
  const result = compareDetailFields(json, actual, fields)
  assert.equal(result.mismatches.length, 1)
  assert.equal(result.mismatches[0].key, 'patentName')
})

test('编辑表单：空值回填为空字符串，申请国家默认中国', () => {
  const json = detailJson({ patentName: 'P1', applicationCountry: '', applicant: null })
  const result = compareDetailFields(json, { patentName: 'P1', applicationCountry: '中国', applicant: '' }, PATENT_FORM_FIELDS)
  const byKey = Object.fromEntries(result.fields.map((f) => [f.key, f]))
  assert.equal(byKey.applicant.expected, '')
  assert.equal(byKey.applicationCountry.expected, '中国')
  assert.equal(result.mismatches.length, 0)
})

test('详情请求体 ID 校验：缺失/不一致/一致/不可解析', () => {
  assert.equal(detailBodyIdMatch({ id: '1001' }, '1001'), true)
  assert.equal(detailBodyIdMatch({ id: 1001 }, '1001'), true)
  assert.equal(detailBodyIdMatch({ id: '999' }, '1001'), false)
  assert.equal(detailBodyIdMatch({}, '1001'), false)
  assert.equal(detailBodyIdMatch(null, '1001'), null)
})

test('写接口识别：仅 add/edit/delete/revoke 视为业务写，page/detail 是只读 POST', () => {
  assert.equal(isPatentWritePath('/api/sys/outcomemanage/patent/edit'), true)
  assert.equal(isPatentWritePath('/api/sys/outcomemanage/patent/delete'), true)
  assert.equal(isPatentWritePath('/api/sys/outcomemanage/patent/detail'), false)
  assert.equal(isPatentWritePath('/api/sys/outcomemanage/patent/page'), false)
})

test('列表裁决：拦截/未观察/HTTP失败/业务码失败/无记录/通过', () => {
  assert.equal(classifyPatentList({ list: { blocked: true } }).reasonCode, 'policy-blocked')
  assert.equal(classifyPatentList({ list: { observed: false } }).reasonCode, 'list-api-not-observed')
  assert.equal(classifyPatentList({ list: { observed: true, httpStatus: 500, code: null } }).reasonCode, 'list-api-failed')
  assert.equal(classifyPatentList({ list: { observed: true, httpStatus: 200, code: 5001 } }).reasonCode, 'list-api-failed')
  assert.equal(classifyPatentList({ list: { observed: true, httpStatus: 200, code: 0, recordCount: 0 } }).reasonCode, 'no-record')
  assert.equal(classifyPatentList({ list: { observed: true, httpStatus: 200, code: 0, recordCount: 1 } }).status, 'PASS')
})

test('详情裁决：无权限（缺失/禁用）', () => {
  const absent = classifyPatentDetail(baseDetailObservation({ entry: { state: 'absent', mode: null } }))
  assert.equal(absent.status, 'BLOCKED')
  assert.equal(absent.reasonCode, 'no-permission')

  const disabled = classifyPatentDetail(baseDetailObservation({ entry: { state: 'disabled', mode: 'dropdown' } }))
  assert.equal(disabled.reasonCode, 'no-permission')
})

test('详情裁决：URL ID 不一致为 FAIL/id-mismatch', () => {
  const verdict = classifyPatentDetail(baseDetailObservation({
    navigation: { expectedId: '1', actualId: '2', idMatch: false }
  }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'id-mismatch')
})

test('详情裁决：策略拦截优先于接口未观察', () => {
  const verdict = classifyPatentDetail(baseDetailObservation({
    request: { blocked: true },
    response: { observed: false, blocked: true }
  }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'policy-blocked')
})

test('详情裁决：HTTP/业务码/请求体ID/字段不一致/写请求', () => {
  assert.equal(classifyPatentDetail(baseDetailObservation({
    response: { observed: true, httpStatus: 500, code: null }
  })).reasonCode, 'detail-api-failed')

  assert.equal(classifyPatentDetail(baseDetailObservation({
    response: { observed: true, httpStatus: 200, code: 5001 }
  })).reasonCode, 'detail-api-failed')

  const bodyMismatch = classifyPatentDetail(baseDetailObservation({
    request: { observed: true, bodyIdMatch: false, bodyId: '999' }
  }))
  assert.equal(bodyMismatch.reasonCode, 'detail-request-id-mismatch')

  const fieldMismatch = classifyPatentDetail(baseDetailObservation({
    comparison: { fields: [{ label: '专利名称' }], mismatches: [{ key: 'patentName', label: '专利名称' }] }
  }))
  assert.equal(fieldMismatch.reasonCode, 'detail-field-mismatch')

  const write = classifyPatentDetail(baseDetailObservation({
    safety: { unexpectedWriteCount: 1 }
  }))
  assert.equal(write.reasonCode, 'unexpected-write-request')
})

test('详情裁决：全部一致时 PASS/detail-verified', () => {
  const verdict = classifyPatentDetail(baseDetailObservation())
  assert.equal(verdict.status, 'PASS')
  assert.equal(verdict.reasonCode, 'detail-verified')
})

test('编辑裁决：无合格状态（探测也为 0）为 no-eligible-status', () => {
  const verdict = classifyPatentEdit(baseEditObservation({
    eligibility: { browserEligibleCount: 0, statusCounts: { pendingReview: 10 }, probe: { draft: 0, rejected: 0 } },
    reach: { attempted: false, reached: false }
  }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'no-eligible-status')
})

test('编辑裁决：探测到 draft 但真实搜索无法浮出时为 eligible-not-reachable，而不是 no-eligible', () => {
  const verdict = classifyPatentEdit(baseEditObservation({
    eligibility: { browserEligibleCount: 0, statusCounts: {}, probe: { draft: 20, rejected: 0 } },
    reach: { attempted: true, reached: false, reason: '搜索结果未包含目标 ID' }
  }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'eligible-not-reachable')
})

test('编辑裁决：按钮缺失/禁用为 no-permission', () => {
  const absent = classifyPatentEdit(baseEditObservation({ entry: { state: 'absent' } }))
  assert.equal(absent.reasonCode, 'no-permission')
  const disabled = classifyPatentEdit(baseEditObservation({ entry: { state: 'disabled' } }))
  assert.equal(disabled.reasonCode, 'no-permission')
})

test('编辑裁决：回填不一致为 form-backfill-mismatch，通过为 edit-backfill-verified', () => {
  const fail = classifyPatentEdit(baseEditObservation({
    comparison: { fields: [], mismatches: [{ key: 'patentName', label: '专利名称' }] }
  }))
  assert.equal(fail.status, 'FAIL')
  assert.equal(fail.reasonCode, 'form-backfill-mismatch')

  const pass = classifyPatentEdit(baseEditObservation())
  assert.equal(pass.status, 'PASS')
  assert.equal(pass.reasonCode, 'edit-backfill-verified')
})

test('汇总：详情未通过时以详情结论为准', () => {
  const agg = aggregatePatentVerdict({
    listVerdict: { status: 'PASS', reasonCode: 'list-ready' },
    detailVerdict: { status: 'BLOCKED', reasonCode: 'no-permission', reasons: ['无详情入口'], expected: [] },
    editVerdict: null
  })
  assert.equal(agg.status, 'BLOCKED')
  assert.equal(agg.reasonCode, 'no-permission')
})

test('汇总：详情 PASS、编辑因无合格状态 BLOCKED 时总状态 PASS 但保留编辑阻塞结论', () => {
  const detailVerdict = { status: 'PASS', reasonCode: 'detail-verified', reasons: [], expected: [] }
  const editVerdict = { status: 'BLOCKED', reasonCode: 'no-eligible-status', reasons: ['无 draft/rejected'], expected: [] }
  const agg = aggregatePatentVerdict({
    listVerdict: { status: 'PASS', reasonCode: 'list-ready' },
    detailVerdict,
    editVerdict
  })
  assert.equal(agg.status, 'PASS')
  assert.equal(agg.reasonCode, 'detail-verified-edit-skipped')
  assert.equal(agg.editVerdict.reasonCode, 'no-eligible-status')
})

test('汇总：详情与编辑均 PASS 时为 detail-and-edit-verified；编辑 FAIL 时总 FAIL', () => {
  const detailVerdict = { status: 'PASS', reasonCode: 'detail-verified', reasons: [], expected: [] }
  const passEdit = { status: 'PASS', reasonCode: 'edit-backfill-verified', reasons: [], expected: [] }
  assert.equal(aggregatePatentVerdict({ detailVerdict, editVerdict: passEdit }).reasonCode, 'detail-and-edit-verified')

  const failEdit = { status: 'FAIL', reasonCode: 'form-backfill-mismatch', reasons: ['x'], expected: [] }
  const agg = aggregatePatentVerdict({ detailVerdict, editVerdict: failEdit })
  assert.equal(agg.status, 'FAIL')
  assert.equal(agg.reasonCode, 'form-backfill-mismatch')
})

test('报告渲染：包含列表数据、两阶段、请求体 ID 与写请求数', () => {
  const markdown = renderPatentChainMarkdown({
    startedAt: 't0',
    finishedAt: 't1',
    role: 'admin',
    status: 'PASS',
    reasonCode: 'detail-and-edit-verified',
    durationMs: 100,
    navigation: { finalUrl: 'http://x/patentManage/edit/2' },
    list: { observed: true, httpStatus: 200, code: 0, total: 1, recordCount: 1, blocked: false },
    selection: { statusCounts: { draft: 1 } },
    records: [{ id: '2', status: 'draft', patentName: 'P1', proposalNumber: 'Z1', firstInventor: 'xin' }],
    detail: {
      verdict: { status: 'PASS', reasonCode: 'detail-verified', reasons: [] },
      selected: { index: 0, id: '2', title: 'P1', status: 'draft' },
      entry: { state: 'allowed', mode: 'dropdown' },
      navigation: { expectedId: '2', actualId: '2', idMatch: true, finalUrl: 'u' },
      request: { method: 'POST', url: 'detail', bodyId: '2', bodyIdMatch: true },
      response: { observed: true, httpStatus: 200, code: 0 },
      fields: [{ label: '专利名称', expected: 'P1', actual: 'P1', match: true }],
      screenshot: 'shots/p.png'
    },
    edit: null,
    safety: { patentWriteCount: 0, allowedWriteCount: 0, blockedWriteCount: 0, nonGetRequestCount: 3 },
    blockedRequests: [],
    consoleErrors: [],
    screenshots: {}
  })
  assert.match(markdown, /PatentManage/)
  assert.match(markdown, /请求体 id=2/)
  assert.match(markdown, /专利业务写请求数：0/)
  assert.match(markdown, /P1/)
})
