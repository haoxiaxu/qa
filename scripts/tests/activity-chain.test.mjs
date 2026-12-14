import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ACTIVITY_BACKFILL_FIELDS,
  classifyActivityChain,
  compareActivityBackfill,
  extractActivityPage,
  selectEditableRecord
} from '../site/lib/activity-chain.mjs'

function baseObservation(overrides = {}) {
  return {
    menu: { observed: true, httpStatus: 200, code: 0, menuCount: 88 },
    list: {
      observed: true,
      httpStatus: 200,
      code: 0,
      blocked: false,
      total: 2,
      recordCount: 2
    },
    selection: { eligibleCount: 1, statusCounts: { 1: 1, 5: 1 } },
    permission: { state: 'allowed', buttonCount: 1, disabled: false, visible: true },
    navigation: {
      expectedId: '1001',
      actualId: '1001',
      idMatch: true,
      finalUrl: 'http://example/activityListEdit/1001'
    },
    detail: {
      observed: true,
      httpStatus: 200,
      code: 0,
      blocked: false
    },
    form: {
      fields: ACTIVITY_BACKFILL_FIELDS.map((field) => ({
        ...field,
        expected: field.key === 'activityTitle' ? '活动A' : field.key === 'drafterName' ? '张三' : '研发部',
        actual: field.key === 'activityTitle' ? '活动A' : field.key === 'drafterName' ? '张三' : '研发部',
        match: true
      })),
      mismatches: []
    },
    safety: { unexpectedMutationCount: 0 },
    ...overrides
  }
}

test('真实分页响应可提取 records，并兼容数字/字符串状态', () => {
  const page = extractActivityPage({
    code: 0,
    data: {
      total: 3,
      records: [
        { id: 1, activityTitle: '草稿', status: 1 },
        { id: 2, activityTitle: '已发布', status: '5' },
        { id: 3, activityTitle: '驳回', status: '4' }
      ]
    }
  })

  assert.equal(page.total, 3)
  const selection = selectEditableRecord(page.records)
  assert.deepEqual(selection.eligible.map((item) => item.id), ['1', '3'])
  assert.equal(selection.selected.id, '1')
  assert.equal(selection.selected.statusLabel, '草稿')
})

test('没有活动记录时判定 BLOCKED/no-record', () => {
  const verdict = classifyActivityChain(baseObservation({
    list: { observed: true, httpStatus: 200, code: 0, blocked: false, total: 0, recordCount: 0 },
    selection: { eligibleCount: 0, statusCounts: {} }
  }))

  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'no-record')
})

test('有记录但没有草稿/驳回状态时判定 BLOCKED/no-eligible-status', () => {
  const verdict = classifyActivityChain(baseObservation({
    selection: { eligibleCount: 0, statusCounts: { 2: 1, 5: 1 } }
  }))

  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'no-eligible-status')
})

test('合格记录没有编辑按钮时判定 BLOCKED/no-permission', () => {
  const verdict = classifyActivityChain(baseObservation({
    permission: { state: 'absent', buttonCount: 0, disabled: null, visible: false }
  }))

  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'no-permission')
})

test('合格记录编辑按钮禁用时同样判定 no-permission', () => {
  const verdict = classifyActivityChain(baseObservation({
    permission: { state: 'disabled', buttonCount: 1, disabled: true, visible: true }
  }))

  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'no-permission')
})

test('详情请求被策略拦截时判定 BLOCKED/policy-blocked', () => {
  const verdict = classifyActivityChain(baseObservation({
    detail: { observed: false, httpStatus: null, code: null, blocked: true }
  }))

  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'policy-blocked')
})

test('详情 HTTP 失败时判定 FAIL/detail-api-failed 并保留真实状态码', () => {
  const verdict = classifyActivityChain(baseObservation({
    detail: { observed: true, httpStatus: 500, code: null, blocked: false }
  }))

  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'detail-api-failed')
  assert.match(verdict.reasons[0], /HTTP 500/)
})

test('详情业务码失败时判定 FAIL/detail-api-failed 并保留业务码', () => {
  const verdict = classifyActivityChain(baseObservation({
    detail: { observed: true, httpStatus: 200, code: 5001, blocked: false }
  }))

  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'detail-api-failed')
  assert.match(verdict.reasons[0], /业务码 5001/)
})

test('URL 动态 ID 与列表 ID 不一致时判定 FAIL/id-mismatch', () => {
  const verdict = classifyActivityChain(baseObservation({
    navigation: {
      expectedId: '1001',
      actualId: '9999',
      idMatch: false,
      finalUrl: 'http://example/activityListEdit/9999'
    }
  }))

  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'id-mismatch')
})

test('表单字段与详情不一致时判定 FAIL/form-backfill-mismatch', () => {
  const comparison = compareActivityBackfill(
    {
      code: 0,
      data: {
        activityTitle: '真实标题',
        drafterName: '张三',
        draftDeptName: '研发部'
      }
    },
    {
      activityTitle: '被清空或错误回填的标题',
      drafterName: '张三',
      draftDeptName: '研发部'
    }
  )

  assert.equal(comparison.mismatches.length, 1)
  assert.equal(comparison.mismatches[0].key, 'activityTitle')

  const verdict = classifyActivityChain(baseObservation({
    form: { fields: comparison.fields, mismatches: comparison.mismatches }
  }))

  assert.equal(verdict.status, 'FAIL')
  assert.equal(verdict.reasonCode, 'form-backfill-mismatch')
  assert.match(verdict.reasons[0], /活动标题/)
})

test('列表接口被策略拦截时优先判定 policy-blocked', () => {
  const verdict = classifyActivityChain(baseObservation({
    list: { observed: false, httpStatus: null, code: null, blocked: true, total: null, recordCount: 0 },
    selection: { eligibleCount: 0, statusCounts: {} }
  }))

  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'policy-blocked')
})

test('所有观测一致且无变更请求时判定 PASS', () => {
  const verdict = classifyActivityChain(baseObservation())
  assert.equal(verdict.status, 'PASS')
  assert.equal(verdict.reasonCode, 'backfill-verified')
})
