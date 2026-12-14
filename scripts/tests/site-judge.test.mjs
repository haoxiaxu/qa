import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide } from '../site/lib/judge.mjs'

/** 基准：一个正常的列表页观察结果 */
const base = {
  pageType: 'list', docStatus: 200, navError: '', bodyTextLength: 600,
  tables: 1, searchForms: 1, forms: 0, canvases: 0, detailBlocks: 0,
  mainQuery: { status: 200, code: 0, blocked: false }, consoleErrors: 0, requestFailures: 0
}

const make = (patch) => ({ ...base, ...patch })

test('列表页：表格 + 查询区 + 主查询成功 → PASS', () => {
  assert.equal(decide(base).status, 'PASS')
})

test('列表页：主查询被策略拦截 → BLOCKED，不算产品失败', () => {
  const verdict = decide(make({ mainQuery: { status: null, code: null, blocked: true } }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.ok(verdict.reasons.some((item) => item.includes('拦截')))
})

test('列表页：主查询业务码非 0 → FAIL', () => {
  assert.equal(decide(make({ mainQuery: { status: 200, code: 500, blocked: false } })).status, 'FAIL')
})

test('列表页：缺表格容器 → FAIL；缺查询区 → WARN', () => {
  assert.equal(decide(make({ tables: 0 })).status, 'FAIL')
  const verdict = decide(make({ searchForms: 0 }))
  assert.equal(verdict.status, 'WARN')
})

test('详情页缺详情块 → FAIL；表单页缺表单 → FAIL；看板有图表 → PASS', () => {
  assert.equal(decide(make({ pageType: 'detail', detailBlocks: 0, bodyTextLength: 150, tables: 0, searchForms: 0 })).status, 'FAIL')
  assert.equal(decide(make({ pageType: 'form', forms: 0, tables: 0, searchForms: 0 })).status, 'FAIL')
  assert.equal(decide(make({ pageType: 'dashboard', canvases: 2, tables: 0, searchForms: 0, mainQuery: null })).status, 'PASS')
})

test('HTTP 404 / 导航失败 / 页面空白 → FAIL 或 BLOCKED', () => {
  assert.equal(decide(make({ docStatus: 404 })).status, 'FAIL')
  assert.equal(decide(make({ navError: 'timeout' })).status, 'BLOCKED')
  assert.equal(decide(make({ bodyTextLength: 10, tables: 0, searchForms: 0 })).status, 'FAIL')
})

test('控制台报错只降级为 WARN，不冒充产品失败', () => {
  assert.equal(decide(make({ consoleErrors: 2 })).status, 'WARN')
})
