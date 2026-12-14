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
  evaluateStatusProbes,
  extractRecordPage,
  isPatentWritePath,
  isSkippablePatentResult,
  menuBootstrapFailure,
  parseJsonLossless,
  parseJsonLosslessOrNull,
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

// ============ Day 4.1 链路可靠性修复回归 ============

test('D4.1-8 执行异常一票否决为 FAIL/execution-error，且不允许 skip', () => {
  const pass = { status: 'PASS', reasonCode: 'detail-verified', reasons: [], expected: [] }
  const agg = aggregatePatentVerdict({
    listVerdict: { status: 'PASS', reasonCode: 'list-ready' },
    detailVerdict: pass,
    editVerdict: pass,
    executionError: 'Timeout 30000ms exceeded while waiting for response'
  })
  assert.equal(agg.status, 'FAIL')
  assert.equal(agg.reasonCode, 'execution-error')
  assert.match(agg.reasons[0], /Timeout/)
  // 各阶段原结论保留，便于定位异常发生位置。
  assert.equal(agg.detailVerdict.reasonCode, 'detail-verified')

  assert.equal(isSkippablePatentResult({
    status: 'FAIL',
    reasonCode: 'execution-error',
    executionError: 'boom',
    detailVerdict: pass
  }), false)

  // 真正的 BLOCKED 仍然允许 skip。
  assert.equal(isSkippablePatentResult({
    status: 'BLOCKED',
    reasonCode: 'no-record',
    detailVerdict: { status: 'BLOCKED', reasonCode: 'no-record' }
  }), true)
})

test('D4.1-9 详情请求体 ID 无法证实时 BLOCKED/detail-request-id-unverified，不能 PASS', () => {
  const detail = classifyPatentDetail(baseDetailObservation({
    request: { observed: true, blocked: false, bodyId: '', bodyIdMatch: null }
  }))
  assert.equal(detail.status, 'BLOCKED')
  assert.equal(detail.reasonCode, 'detail-request-id-unverified')

  const edit = classifyPatentEdit(baseEditObservation({
    request: { observed: true, blocked: false, bodyId: '', bodyIdMatch: null }
  }))
  assert.equal(edit.status, 'BLOCKED')
  assert.equal(edit.reasonCode, 'detail-request-id-unverified')
})

test('D4.1-10 编辑链请求体 ID 不一致必须 FAIL/detail-request-id-mismatch', () => {
  const edit = classifyPatentEdit(baseEditObservation({
    request: { observed: true, bodyId: '999', bodyIdMatch: false }
  }))
  assert.equal(edit.status, 'FAIL')
  assert.equal(edit.reasonCode, 'detail-request-id-mismatch')
})

function probeWith(overrides = {}) {
  return {
    draft: { attempted: true, success: true, observed: true, httpStatus: 200, code: 0, total: 0, error: null },
    rejected: { attempted: true, success: true, observed: true, httpStatus: 200, code: 0, total: 0, error: null },
    ...overrides
  }
}

function zeroBrowserEligibility(probe) {
  return {
    eligibility: { browserEligibleCount: 0, statusCounts: { pendingReview: 3 }, probe },
    reach: { attempted: false, reached: false, keyword: '', reason: '' }
  }
}

test('D4.1-11 draft 探测 HTTP 失败时 BLOCKED/status-probe-failed，不能判无合格数据', () => {
  const verdict = classifyPatentEdit(zeroBrowserEligibility(probeWith({
    draft: { attempted: true, success: false, observed: true, httpStatus: 500, code: null, total: null, error: 'HTTP 500' }
  })))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'status-probe-failed')
  assert.match(verdict.reasons[0], /draft/)

  const evaluated = evaluateStatusProbes(probeWith({
    draft: { attempted: true, success: false, httpStatus: 500, code: null }
  }))
  assert.equal(evaluated.failures.length, 1)
  assert.equal(evaluated.allSucceeded, false)
})

test('D4.1-12 rejected 探测业务码失败时 BLOCKED/status-probe-failed', () => {
  const verdict = classifyPatentEdit(zeroBrowserEligibility(probeWith({
    rejected: { attempted: true, success: false, observed: true, httpStatus: 200, code: 5001, total: null, error: '业务码 5001' }
  })))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'status-probe-failed')
  assert.match(verdict.reasons[0], /rejected/)
  assert.match(verdict.reasons[0], /5001/)
})

test('D4.1-13 两次探测成功且总数为 0 时正常 BLOCKED/no-eligible-status', () => {
  const verdict = classifyPatentEdit(zeroBrowserEligibility(probeWith()))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'no-eligible-status')

  // 兼容旧的数字探测结构（按成功总数解释）。
  const legacy = classifyPatentEdit(zeroBrowserEligibility({ draft: 0, rejected: 0 }))
  assert.equal(legacy.reasonCode, 'no-eligible-status')
})

test('D4.1-14 菜单初始化失败与无权限区分：menu-bootstrap-failed 优先于 no-permission', () => {
  const menuFailed = { attempted: true, observed: false, httpStatus: 200, code: 5001, error: '业务码 5001' }

  const detail = classifyPatentDetail(baseDetailObservation({
    entry: { state: 'absent', mode: null },
    menu: menuFailed
  }))
  assert.equal(detail.status, 'BLOCKED')
  assert.equal(detail.reasonCode, 'menu-bootstrap-failed')
  assert.match(detail.reasons[0], /5001/)

  const edit = classifyPatentEdit(baseEditObservation({
    entry: { state: 'absent', mode: 'direct' },
    menu: menuFailed
  }))
  assert.equal(edit.status, 'BLOCKED')
  assert.equal(edit.reasonCode, 'menu-bootstrap-failed')

  // 菜单正常时，入口缺失仍然是 no-permission（不能一律甩锅给菜单）。
  const menuOk = { attempted: true, observed: true, httpStatus: 200, code: 0 }
  const noPerm = classifyPatentDetail(baseDetailObservation({
    entry: { state: 'absent', mode: null },
    menu: menuOk
  }))
  assert.equal(noPerm.reasonCode, 'no-permission')

  // 未传菜单（旧调用）时 menuBootstrapFailure 不产生结论。
  assert.equal(menuBootstrapFailure(undefined), null)
})

test('D4.1-15 表单控件不存在不能按空值假通过，必须报具体缺失字段', () => {
  const json = detailJson({ patentName: '', applicant: '' })
  // 接口值为空、采集值也为空，但控件实际缺失：旧逻辑会判一致。
  const comparison = compareDetailFields(
    json,
    { patentName: '', applicant: '' },
    PATENT_FORM_FIELDS.filter((f) => ['patentName', 'applicant'].includes(f.key)),
    { presence: { patentName: false, applicant: true } }
  )
  const byKey = Object.fromEntries(comparison.fields.map((f) => [f.key, f]))
  assert.equal(byKey.patentName.present, false)
  assert.equal(byKey.patentName.missing, true)
  assert.equal(byKey.patentName.match, false)
  assert.equal(byKey.applicant.present, true)
  assert.deepEqual(comparison.missingFields.map((f) => f.key), ['patentName'])

  const verdict = classifyPatentEdit(baseEditObservation({
    comparison: {
      fields: comparison.fields,
      mismatches: comparison.mismatches,
      missingFields: comparison.missingFields
    }
  }))
  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'form-control-missing')
  assert.match(verdict.reasons[0], /专利名称/)
})

test('D4.1-16 19 位字符串 ID 全程不丢精度；数字 ID 由无损解析保留', () => {
  const ID = '1901234567890123456'

  // 后端 Patent 实体 id 为 String：原始 JSON 即带引号。
  const page = extractRecordPage({
    code: 0,
    totalRecords: 1,
    data: [{ id: ID, status: 'draft', patentName: '长ID专利' }]
  })
  assert.equal(page.records[0].id, ID)
  const selection = selectPatentEditable(page.records)
  assert.equal(selection.selected.id, ID)
  assert.equal(detailBodyIdMatch({ id: ID }, ID), true)
  assert.equal(detailBodyIdMatch({ id: `${ID} ` }, ID), true)

  // 防御：若个别接口把长 ID 以数字下发，无损词法解析也要还原为完整数字文本。
  const parsed = parseJsonLossless(
    `{"id":${ID},"patentName":"名称里的数字 ${ID} 不应被改动","small":123,"zero":0}`
  )
  assert.equal(parsed.id, ID)
  assert.equal(parsed.patentName, `名称里的数字 ${ID} 不应被改动`)
  assert.equal(parsed.small, 123)
  assert.equal(parsed.zero, 0)

  // 普通 JSON.parse 对该数字确实会丢精度，证明本测试不是无效断言。
  assert.notEqual(JSON.parse(`{"id":${ID}}`).id, ID)

  // 网关 500 HTML / 空响应不能让解析抛错吞掉真实 HTTP 状态分类。
  assert.equal(parseJsonLosslessOrNull('<html>500</html>'), null)
  assert.equal(parseJsonLosslessOrNull(''), null)
})

test('D4.1-6 探测归一化保留 HTTP 状态、业务码与错误，不把异常当 0', () => {
  const probes = evaluateStatusProbes({
    draft: { attempted: true, success: false, httpStatus: 200, code: 401, error: '业务码 401' },
    rejected: { attempted: true, success: true, httpStatus: 200, code: 0, total: 0 }
  })
  assert.equal(probes.draft.success, false)
  assert.equal(probes.draft.code, 401)
  assert.equal(probes.rejected.total, 0)
  assert.equal(probes.failures.map((f) => f.status).join(','), 'draft')

  const network = evaluateStatusProbes({
    draft: { attempted: true, success: false, httpStatus: null, code: null, error: 'socket hang up' },
    rejected: { attempted: true, success: true, httpStatus: 200, code: 0, total: 2 }
  })
  assert.equal(network.failures[0].error, 'socket hang up')
  assert.equal(network.allSucceeded, false)
  assert.equal(network.knownEligible, null)
})
