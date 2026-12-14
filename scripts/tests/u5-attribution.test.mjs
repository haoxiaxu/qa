import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { agentVerdict, persistenceEvidenceOf } from '../workflow/agent-verdict.mjs'
import { applyAttribution, main as qualityMain } from '../workflow/quality-cli.mjs'

const root = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(root, { recursive: true })
const temp = () => fs.mkdtempSync(path.join(root, 'u5-'))

const testCase = () => ({
  schemaVersion: 3, executionMode: 'agent', id: 'MARKET-901', title: '收藏刷新后保留',
  expected: [{ id: 'E1', text: '刷新后仍已收藏', verification: { kind: 'textEquals', value: '已收藏', requiresReload: true } }]
})
// 不要求刷新持久化的用例：用于验证「FAIL 与归因分离」本身，不受持久化证据门槛影响。
const plainCase = () => ({
  schemaVersion: 3, executionMode: 'agent', id: 'MARKET-902', title: '收藏按钮状态',
  expected: [{ id: 'E1', text: '显示已收藏', verification: { kind: 'textEquals', value: '已收藏' } }]
})
const review = { stepsAdequate: true, expected: [{ expectedId: 'E1', adequate: true, checkIds: ['check1'] }] }
const check = (over = {}) => ({ expectedId: 'E1', toolCallId: 'check1', observed: true, passed: true,
  seq: 3, pageId: 1, predicate: 'textEquals', value: '已收藏', actual: '已收藏', at: '2026-12-13T00:00:03Z', ...over })
const actions = (over = []) => [
  { name: 'click', ok: true, seq: 1, pageId: 1, at: '2026-12-13T00:00:00.500Z' },
  { name: 'reload', ok: true, seq: 2, pageId: 1, at: '2026-12-13T00:00:02Z' },
  ...over
]
const requests = [{ kind: 'response', method: 'POST', status: 200, at: '2026-12-13T00:00:01Z', path: '/api/market/favorite' }]
const writePaths = ['/api/market/favorite']

test('FAIL 只给 PENDING 归因与 mismatch，不产生 UNATTRIBUTED', () => {
  const result = agentVerdict(plainCase(), { checks: [check({ passed: false, actual: '未收藏' })],
    finished: true, review, actions: actions() })
  assert.equal(result.result, 'FAIL')
  assert.equal(result.attribution.status, 'PENDING')
  assert.equal(result.attribution.classification, null)
  assert.equal(result.attribution.source, null)
  assert.deepEqual(result.expected[0].mismatch, { expectedId: 'E1', expected: '已收藏', actual: '未收藏' })
  assert.deepEqual(result.mismatches, [{ expectedId: 'E1', expected: '已收藏', actual: '未收藏' }])
  assert.ok(!JSON.stringify(result).includes('UNATTRIBUTED'))
  // FAIL 不等于产品缺陷：归因必须等 triage:apply，判定不能预置 PRODUCT。
  assert.equal(result.failureCategory, null)
})

test('PASS 不带归因；缺少实际值不编造', () => {
  const pass = agentVerdict(plainCase(), { checks: [check()], finished: true, review, actions: actions() })
  assert.equal(pass.result, 'PASS')
  assert.equal(pass.attribution, undefined)
  const failed = agentVerdict(plainCase(), { checks: [check({ passed: false, actual: undefined })],
    finished: true, review, actions: actions() })
  assert.equal(failed.result, 'FAIL')
  assert.equal(failed.expected[0].mismatch.actual, null)
})

test('点击失败后刷新：INCONCLUSIVE', () => {
  const state = { checks: [check()], finished: true, review,
    actions: [{ name: 'click', ok: false, seq: 1, pageId: 1, at: '2026-12-13T00:00:00.500Z' },
      { name: 'reload', ok: true, seq: 2, pageId: 1, at: '2026-12-13T00:00:02Z' }] }
  const result = agentVerdict(testCase(), state)
  assert.equal(result.result, 'INCONCLUSIVE')
  assert.match(result.error, /刷新/)
})

test('先刷新后点击：INCONCLUSIVE', () => {
  const result = agentVerdict(testCase(), { checks: [check({ seq: 4 })], finished: true, review,
    actions: [{ name: 'reload', ok: true, seq: 1, pageId: 1, at: '2026-12-13T00:00:01Z' },
      { name: 'click', ok: true, seq: 2, pageId: 1, at: '2026-12-13T00:00:02Z' }] })
  assert.equal(result.result, 'INCONCLUSIVE')
})

test('写请求成功后刷新再读取：PASS，证据等级为 read-after-write-confirmed', () => {
  const result = agentVerdict(testCase(), { checks: [check()], finished: true, review, actions: actions(), requests, writePaths })
  assert.equal(result.result, 'PASS')
  assert.equal(result.expected[0].persistenceEvidence, 'read-after-write-confirmed')
  assert.equal(result.expected[0].persistenceVerified, true)
})

test('缺少网络证据或写接口未批准：不认定服务端持久化，保持 INCONCLUSIVE', () => {
  const noNetwork = agentVerdict(testCase(), { checks: [check()], finished: true, review, actions: actions() })
  assert.equal(noNetwork.expected[0].persistenceEvidence, 'ordering-only')
  assert.equal(noNetwork.expected[0].persistenceVerified, false)
  assert.equal(noNetwork.result, 'INCONCLUSIVE')
  assert.match(noNetwork.error, /持久化|刷新/)
  // 任意成功 POST 不能冒充业务写操作：路径不在已批准白名单内，只能算操作顺序。
  const otherPost = agentVerdict(testCase(), { checks: [check()], finished: true, review, actions: actions(),
    requests: [{ kind: 'response', method: 'POST', status: 200, at: '2026-12-13T00:00:01Z', path: '/api/log/report' }],
    writePaths })
  assert.equal(otherPost.expected[0].persistenceEvidence, 'ordering-only')
  assert.equal(otherPost.result, 'INCONCLUSIVE')
  // 没有配置写路径白名单时不允许「猜一个写接口」当证据。
  assert.equal(persistenceEvidenceOf({ seq: 3, pageId: 1 }, actions(), requests), 'ordering-only')
  assert.equal(persistenceEvidenceOf({ seq: 3, pageId: 1 }, actions(), requests, { writePaths }), 'read-after-write-confirmed')
})

test('持久化用例：证据不足不改判产品 FAIL；证据齐全才保留 FAIL', () => {
  // 断言不符但写请求证据缺失：可能是写操作根本没成功，只能 INCONCLUSIVE，不能当产品缺陷。
  const noEvidence = agentVerdict(testCase(), { checks: [check({ passed: false, actual: '未收藏' })],
    finished: true, review, actions: actions() })
  assert.equal(noEvidence.result, 'INCONCLUSIVE')
  assert.match(noEvidence.error, /持久化/)
  // 写接口响应 + 刷新读取都齐全，断言仍不符：这才是可交给 triage 的 FAIL。
  const failed = agentVerdict(testCase(), { checks: [check({ passed: false, actual: '未收藏' })],
    finished: true, review, actions: actions(), requests, writePaths })
  assert.equal(failed.result, 'FAIL')
  assert.equal(failed.attribution.status, 'PENDING')
  assert.equal(failed.failureCategory, null)
})

test('triage:apply 只写归因，保留结果与 mismatch，且可重复执行', () => {
  const triage = { taskId: 'T1', failures: [
    { failureId: 'RUN-1:AI-001', caseId: 'AI-001', classification: 'PRODUCT', aiClassification: 'AUTOMATION' }
  ] }
  const results = { cases: { 'AI-001': { result: 'FAIL', error: '断言不符',
    mismatch: { expectedId: 'E1', expected: '已收藏', actual: '未收藏' } } } }
  const first = applyAttribution({ triage, results, at: '2026-12-13T01:00:00Z' })
  const case1 = first.results.cases['AI-001']
  assert.equal(case1.result, 'FAIL')
  assert.deepEqual(case1.mismatch, { expectedId: 'E1', expected: '已收藏', actual: '未收藏' })
  assert.equal(case1.attribution.classification, 'PRODUCT')
  assert.equal(case1.attribution.status, 'CLASSIFIED')
  assert.equal(case1.attribution.source, 'failure-triage')
  assert.equal(case1.attribution.version, '1')
  assert.equal(first.applied, 1)
  const second = applyAttribution({ triage, results: first.results, existing: first.attribution, at: '2026-12-13T02:00:00Z' })
  assert.equal(second.applied, 0)
  assert.equal(second.attribution.generatedAt, first.attribution.generatedAt)
  assert.equal(second.attribution.cases['AI-001'].updatedAt, '2026-12-13T01:00:00Z')
  assert.equal(second.results.cases['AI-001'].attribution.updatedAt, '2026-12-13T01:00:00Z')
  assert.throws(() => applyAttribution({ triage: { failures: [{ caseId: 'A', classification: 'SQL' }] }, results }),
    /分类不合法/)
})

test('triage:apply CLI 在真实任务目录落 attribution.json', () => {
  const tasks = temp()
  const dir = path.join(tasks, 'TASK-5')
  fs.mkdirSync(path.join(dir, 'runs', '1'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'task.json'), JSON.stringify({ id: 'TASK-5', runs: [{ runId: '1', runDir: 'runs/1' }] }))
  fs.writeFileSync(path.join(dir, 'failure-triage.json'), JSON.stringify({ taskId: 'TASK-5', failures: [
    { failureId: 'RUN-1:AI-001', caseId: 'AI-001', aiClassification: 'TEST_DATA' }
  ] }))
  fs.writeFileSync(path.join(dir, 'runs/1/normalized-results.json'), JSON.stringify({ cases: {
    'AI-001': { result: 'FAIL', mismatch: { expectedId: 'E1', expected: 1, actual: 2 } } } }))
  const previous = process.env.QA_TASK_ROOT
  process.env.QA_TASK_ROOT = tasks
  try {
    qualityMain(['triage:apply', '--task', 'TASK-5'])
  } finally {
    if (previous === undefined) delete process.env.QA_TASK_ROOT
    else process.env.QA_TASK_ROOT = previous
  }
  const doc = JSON.parse(fs.readFileSync(path.join(dir, 'attribution.json'), 'utf8'))
  assert.equal(doc.cases['AI-001'].classification, 'TEST_DATA')
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'runs/1/normalized-results.json'), 'utf8'))
  assert.equal(saved.cases['AI-001'].result, 'FAIL')
  assert.deepEqual(saved.cases['AI-001'].mismatch, { expectedId: 'E1', expected: 1, actual: 2 })
  assert.equal(saved.cases['AI-001'].attribution.status, 'CLASSIFIED')
})
