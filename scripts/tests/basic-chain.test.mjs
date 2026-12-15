import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BASIC_MODULES,
  aggregateBasicVerdict,
  classifyBasicDetail,
  classifyBasicEdit,
  classifyBasicList,
  isBasicWritePath,
  isSkippableBasicResult,
  selectBasicEditable
} from '../site/lib/basic-chain.mjs'

test('基础资料模块差异表：7 个模块、路由与接口唯一', () => {
  assert.equal(BASIC_MODULES.length, 7)
  assert.equal(new Set(BASIC_MODULES.map((item) => item.key)).size, 7)
  assert.equal(new Set(BASIC_MODULES.map((item) => item.route)).size, 7)
  assert.equal(new Set(BASIC_MODULES.map((item) => item.apiKey)).size, 7)

  for (const profile of BASIC_MODULES) {
    assert.match(profile.api.page, /^\/api\/sys\/outcomemanage\/[^/]+\/page$/)
    assert.match(profile.api.detail, /^\/api\/sys\/outcomemanage\/[^/]+\/detail$/)
    assert.ok(profile.detailFields.length >= 2, `${profile.key} 详情字段过少`)
    assert.ok(profile.formFields.length >= 2, `${profile.key} 表单字段过少`)
    assert.equal(new Set(profile.detailFields.map((item) => item.label)).size, profile.detailFields.length)
    assert.ok(profile.detailFields.every((item) => item.label && item.key))
    assert.ok(profile.formFields.every((item) => item.label && item.key))
    assert.ok(profile.statuses.includes('draft') && profile.statuses.includes('rejected'))
  }
})

test('列表裁决：无记录 BLOCKED、接口失败 FAIL、成功 PASS', () => {
  const profile = BASIC_MODULES[0]
  assert.equal(classifyBasicList(profile, { list: { blocked: true } }).status, 'BLOCKED')
  assert.equal(classifyBasicList(profile, { list: { observed: false } }).status, 'FAIL')
  assert.equal(
    classifyBasicList(profile, { list: { observed: true, httpStatus: 200, code: 0, recordCount: 0 } }).status,
    'BLOCKED'
  )
  assert.equal(
    classifyBasicList(profile, { list: { observed: true, httpStatus: 200, code: 0, recordCount: 3 } }).status,
    'PASS'
  )
})

test('编辑候选：只取 draft/rejected，优先最短且非空标题', () => {
  const selection = selectBasicEditable([
    { id: '1', status: 'completed', thesisName: '完成' },
    { id: '2', status: 'draft', thesisName: '很长的名称'.repeat(30) },
    { id: '3', status: 'draft', thesisName: '短名' },
    { id: '4', status: 'draft', thesisName: '' },
    { id: '5', status: 'rejected', thesisName: '退回记录' }
  ], ['draft', 'rejected'], 'thesisName')

  assert.equal(selection.eligibleCount, 4)
  assert.equal(selection.searchableCount, 3)
  assert.equal(selection.selected.id, '3')
})

test('编辑候选：同状态优先字段区分度高、标题可搜索的记录', () => {
  const selection = selectBasicEditable([
    { id: '1', status: 'draft', thesisName: '短', thesisNumber: '同值', mainCompleter: '同值' },
    { id: '2', status: 'draft', thesisName: '略长一点的名称', thesisNumber: 'A-001', mainCompleter: '张三' }
  ], ['draft', 'rejected'], 'thesisName', ['thesisNumber', 'mainCompleter'])

  assert.equal(selection.selected.id, '2')
  assert.equal(selection.selected.distinctFieldCount, 2)
})

test('详情裁决：ID 不一致/字段不一致 FAIL，请求体 id 不可验证 BLOCKED', () => {
  const profile = BASIC_MODULES[0]
  const base = {
    entry: { state: 'allowed' },
    menu: { attempted: true, observed: true },
    navigation: { expectedId: '1', actualId: '1', idMatch: true },
    request: { bodyIdMatch: true },
    response: { observed: true, httpStatus: 200, code: 0 },
    comparison: { fields: [], mismatches: [], missingFields: [] },
    safety: { unexpectedWriteCount: 0 }
  }

  assert.equal(classifyBasicDetail(profile, base).status, 'PASS')
  assert.equal(
    classifyBasicDetail(profile, { ...base, navigation: { expectedId: '1', actualId: '2', idMatch: false } }).reasonCode,
    'id-mismatch'
  )
  assert.equal(
    classifyBasicDetail(profile, {
      ...base,
      comparison: { fields: [{ label: '论文名称', match: false }], mismatches: [{ label: '论文名称' }], missingFields: [] }
    }).reasonCode,
    'detail-field-mismatch'
  )
  assert.equal(
    classifyBasicDetail(profile, { ...base, request: { bodyIdMatch: null } }).reasonCode,
    'detail-request-id-unverified'
  )
  assert.equal(
    classifyBasicDetail(profile, { ...base, safety: { unexpectedWriteCount: 1 } }).reasonCode,
    'unexpected-write-request'
  )
})

test('编辑裁决：无合格数据/无标题/扫描失败均 BLOCKED，完整回填 PASS', () => {
  const profile = BASIC_MODULES[0]
  assert.equal(
    classifyBasicEdit(profile, {
      eligibility: { eligibleCount: 0, searchableCount: 0, scanFailedCount: 0, statusCounts: {} },
      reach: { attempted: false }
    }).reasonCode,
    'no-eligible-status'
  )
  assert.equal(
    classifyBasicEdit(profile, {
      eligibility: { eligibleCount: 2, searchableCount: 0, scanFailedCount: 0, statusCounts: {} },
      reach: { attempted: false }
    }).reasonCode,
    'eligible-without-title'
  )
  assert.equal(
    classifyBasicEdit(profile, {
      eligibility: { eligibleCount: 0, searchableCount: 0, scanFailedCount: 1, statusCounts: {} },
      reach: { attempted: false }
    }).reasonCode,
    'eligible-scan-failed'
  )

  const pass = classifyBasicEdit(profile, {
    eligibility: { eligibleCount: 1, searchableCount: 1, scanFailedCount: 0, statusCounts: { draft: 1 } },
    reach: { attempted: true, reached: true },
    entry: { state: 'allowed' },
    menu: { attempted: true, observed: true },
    navigation: { expectedId: '1', actualId: '1', idMatch: true },
    request: { bodyIdMatch: true },
    response: { observed: true, httpStatus: 200, code: 0 },
    comparison: { fields: [], mismatches: [], missingFields: [] },
    safety: { unexpectedWriteCount: 0 }
  })
  assert.equal(pass.status, 'PASS')
  assert.equal(pass.reasonCode, 'edit-backfill-verified')
})

test('汇总：详情 PASS + 编辑 BLOCKED 仍 PASS；执行异常一票否决 FAIL', () => {
  const detail = { status: 'PASS', reasonCode: 'detail-verified', reasons: [], expected: [] }
  const list = { status: 'PASS', reasonCode: 'list-ready', reasons: [], expected: [] }
  const editBlocked = { status: 'BLOCKED', reasonCode: 'no-eligible-status', reasons: ['无数据'], expected: [] }
  const editFailed = { status: 'FAIL', reasonCode: 'form-backfill-mismatch', reasons: ['不一致'], expected: [] }

  const skipped = aggregateBasicVerdict({ listVerdict: list, detailVerdict: detail, editVerdict: editBlocked })
  assert.equal(skipped.status, 'PASS')
  assert.equal(skipped.reasonCode, 'detail-verified-edit-skipped')

  const failed = aggregateBasicVerdict({ listVerdict: list, detailVerdict: detail, editVerdict: editFailed })
  assert.equal(failed.status, 'FAIL')

  const execution = aggregateBasicVerdict({
    listVerdict: list,
    detailVerdict: detail,
    editVerdict: editBlocked,
    executionError: 'boom'
  })
  assert.equal(execution.status, 'FAIL')
  assert.equal(execution.reasonCode, 'execution-error')
})

test('写接口判定与跳过规则', () => {
  const profile = BASIC_MODULES[0]
  assert.equal(isBasicWritePath(profile, '/api/sys/outcomemanage/thesis/add'), true)
  assert.equal(isBasicWritePath(profile, '/api/sys/outcomemanage/thesis/edit'), true)
  assert.equal(isBasicWritePath(profile, '/api/sys/outcomemanage/thesis/detail'), false)
  assert.equal(isBasicWritePath(profile, '/api/sys/outcomemanage/thesis/page'), false)

  assert.equal(isSkippableBasicResult({ status: 'BLOCKED', detailVerdict: null }), true)
  assert.equal(isSkippableBasicResult({ status: 'BLOCKED', detailVerdict: { status: 'PASS' } }), false)
  assert.equal(isSkippableBasicResult({ status: 'FAIL', executionError: 'boom', detailVerdict: null }), false)
})