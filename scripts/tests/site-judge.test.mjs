import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide } from '../site/lib/judge.mjs'

/** 基准：一个正常的列表页观察结果 */
const base = {
  pageType: 'list',
  docStatus: 200,
  navError: '',
  loginRedirect: false,
  finalUrl: 'http://example.test/list',
  bodyTextLength: 600,
  tables: 1,
  searchForms: 1,
  forms: 0,
  canvases: 0,
  detailBlocks: 0,
  mainQuery: { configured: true, observed: true, status: 200, code: 0, blocked: false },
  consoleErrors: 0,
  requestFailures: 0
}

const make = (patch) => ({ ...base, ...patch })

test('列表页：表格 + 查询区 + 主查询成功 → PASS', () => {
  assert.equal(decide(base).status, 'PASS')
})

test('列表页：主查询被策略拦截 → BLOCKED，不算产品失败', () => {
  const verdict = decide(make({ mainQuery: { configured: true, observed: false, status: null, code: null, blocked: true } }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.ok(verdict.reasons.some((item) => item.includes('拦截')))
})

test('列表页：主查询业务码非 0 → FAIL', () => {
  assert.equal(decide(make({ mainQuery: { configured: true, observed: true, status: 200, code: 500, blocked: false } })).status, 'FAIL')
})

test('未配置主查询与未观察到主查询必须区分，且都不能 PASS', () => {
  const notConfigured = decide(make({ mainQuery: null }))
  assert.equal(notConfigured.status, 'WARN')
  assert.ok(notConfigured.reasons.some((item) => item.includes('未配置主查询')))

  const notObserved = decide(make({ mainQuery: { configured: true, observed: false, status: null, code: null, blocked: false } }))
  assert.equal(notObserved.status, 'WARN')
  assert.ok(notObserved.reasons.some((item) => item.includes('未观察到')))
  assert.equal(notObserved.reasons.some((item) => item.includes('未配置')), false)
})

test('列表页：缺表格容器 → FAIL；缺查询区 → WARN', () => {
  assert.equal(decide(make({ tables: 0 })).status, 'FAIL')
  const verdict = decide(make({ searchForms: 0 }))
  assert.equal(verdict.status, 'WARN')
})

test('详情页缺详情块 → FAIL；表单页缺表单 → FAIL；看板有图表 + 主查询成功 → PASS', () => {
  assert.equal(decide(make({ pageType: 'detail', detailBlocks: 0, bodyTextLength: 150, tables: 0, searchForms: 0 })).status, 'FAIL')
  assert.equal(decide(make({ pageType: 'form', forms: 0, tables: 0, searchForms: 0 })).status, 'FAIL')
  assert.equal(decide(make({ pageType: 'dashboard', canvases: 2, tables: 0, searchForms: 0 })).status, 'PASS')
})

test('自定义页不能只凭 bodyTextLength 判 PASS', () => {
  const textOnly = decide(make({
    pageType: 'custom', tables: 0, searchForms: 0, forms: 0, canvases: 0, detailBlocks: 0, mainQuery: null
  }))
  assert.equal(textOnly.status, 'WARN')
  assert.ok(textOnly.reasons.some((item) => item.includes('结构证据')))

  // 有主查询成功作为数据证据时，才允许 PASS；这不是「只看文本」
  const withQuery = decide(make({
    pageType: 'custom', tables: 0, searchForms: 0, forms: 0, canvases: 0, detailBlocks: 0,
    mainQuery: { configured: true, observed: true, status: 200, code: 0, blocked: false }
  }))
  assert.equal(withQuery.status, 'PASS')
})

test('登录重定向即使落地页 200 且有文字，也不能判 PASS', () => {
  const verdict = decide(make({
    loginRedirect: true,
    finalUrl: 'http://example.test/login',
    mainQuery: null
  }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.ok(verdict.reasons.some((item) => item.includes('登录页')))
})

test('HTTP 404 / 导航失败 / 页面空白 → FAIL 或 BLOCKED', () => {
  assert.equal(decide(make({ docStatus: 404 })).status, 'FAIL')
  assert.equal(decide(make({ navError: 'timeout' })).status, 'BLOCKED')
  assert.equal(decide(make({ bodyTextLength: 10, tables: 0, searchForms: 0 })).status, 'FAIL')
})

test('控制台报错与请求失败只降级为 WARN，不冒充产品失败', () => {
  assert.equal(decide(make({ consoleErrors: 2 })).status, 'WARN')
  assert.equal(decide(make({ requestFailures: 3 })).status, 'WARN')
})

test('dashboard 多条必需查询全部成功且有图表时 PASS', () => {
  const requiredQueries = [
    { name: 'q1', url: '/q1', observed: true, status: 200, code: 0, blocked: false },
    { name: 'q2', url: '/q2', observed: true, status: 200, code: 0, blocked: false }
  ]
  const verdict = decide(make({
    pageType: 'dashboard',
    tables: 0,
    searchForms: 0,
    canvases: 4,
    mainQuery: null,
    requiredQueries
  }))
  assert.equal(verdict.status, 'PASS')
})

test('dashboard 任一必需查询业务码失败时 FAIL', () => {
  const verdict = decide(make({
    pageType: 'dashboard',
    tables: 0,
    searchForms: 0,
    canvases: 4,
    mainQuery: null,
    requiredQueries: [
      { name: 'q1', url: '/q1', observed: true, status: 200, code: 0, blocked: false },
      { name: 'q2', url: '/q2', observed: true, status: 200, code: 500, blocked: false }
    ]
  }))
  assert.equal(verdict.status, 'FAIL')
  assert.ok(verdict.reasons.some((item) => item.includes('q2') && item.includes('业务码 500')))
})

test('必需查询未触发时 WARN，被守卫拦截时 BLOCKED', () => {
  const missing = decide(make({
    pageType: 'dashboard',
    tables: 0,
    searchForms: 0,
    canvases: 4,
    mainQuery: null,
    requiredQueries: [
      { name: 'q1', url: '/q1', observed: false, status: null, code: null, blocked: false }
    ]
  }))
  assert.equal(missing.status, 'WARN')
  assert.ok(missing.reasons.some((item) => item.includes('未观察到响应')))

  const blocked = decide(make({
    pageType: 'dashboard',
    tables: 0,
    searchForms: 0,
    canvases: 4,
    mainQuery: null,
    requiredQueries: [
      { name: 'q1', url: '/q1', observed: false, status: null, code: null, blocked: true }
    ]
  }))
  assert.equal(blocked.status, 'BLOCKED')
})