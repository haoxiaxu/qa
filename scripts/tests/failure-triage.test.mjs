/**
 * PR 6B 验收：失败智能归因、重复缺陷聚类与 Flaky 识别（8 项）。
 *
 * 夹具在临时任务目录里造真实证据文件（截图 / 失败证据 / console / network / trace），
 * 保证分类确实读了现场文件，而不是只看错误文本。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { buildTriage, classifyFailure, normalizeError, failureFingerprint, clusterFailures,
  splitCluster, applyHumanDecision, detectFlaky, caseHistory, writeTriageArtifacts } from '../workflow/failure-triage.mjs'
import { read } from '../workflow/model.mjs'

const ROOT = path.resolve('.')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'pr6b-'))

const ASSERT_ERROR = 'Error: expect(received).toBe(expected) 结果列表排序与需求不符'
const LOCATOR_ERROR = 'locator.click: Error: strict mode violation: resolved to 0 elements'
const NETWORK_ERROR = 'page.goto: net::ERR_CONNECTION_REFUSED at http://app/detail'
const DATA_ERROR = '接口返回：记录 ID 不存在，无法完成核验'

/** 造一个任务目录：runs 每项含 cases、error、evidence 文件与环境指纹。 */
function makeTask(name, runs, { coverage = {}, models = null } = {}) {
  const dir = path.join(temp, `task-${name}`)
  fs.mkdirSync(dir, { recursive: true })
  const task = { id: `task-${name}`, version: '1.8.1',
    approval: { revision: 1, tableHash: 't', runtimeHash: 'r', models: models || [] }, runs: [] }
  for (const run of runs) {
    const runDir = path.join(dir, 'runs', run.runId)
    fs.mkdirSync(runDir, { recursive: true })
    const cases = {}
    for (const [id, result] of Object.entries(run.cases)) {
      cases[id] = { result, runId: run.runId, error: result === 'FAIL' ? (run.errors?.[id] || ASSERT_ERROR) : '',
        evidence: [], at: run.at || '2026-12-11T01:00:00.000Z' }
    }
    const results = { runId: run.runId, errors: [], cases,
      preflight: { blocked: run.blocked || {}, checked: [], warnings: [] } }
    fs.writeFileSync(path.join(runDir, 'normalized-results.json'), JSON.stringify(results))
    fs.writeFileSync(path.join(runDir, 'run-manifest.json'), JSON.stringify({
      environmentFingerprint: run.env || 'env-1', testDataReferences: run.data || ['sample-1'],
      linkage: { reason: run.reason || '按已批准用例表全量执行' } }))
    for (const item of run.evidence || []) {
      const target = path.join(runDir, 'evidence', item.caseId, item.name)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, typeof item.content === 'string' ? item.content : JSON.stringify(item.content))
    }
    task.runs.push({ runId: run.runId, runDir: `runs/${run.runId}` })
  }
  fs.writeFileSync(path.join(dir, 'task.json'), JSON.stringify(task))
  if (models) fs.writeFileSync(path.join(dir, 'models.json'), JSON.stringify(models))
  if (Object.keys(coverage).length) fs.writeFileSync(path.join(dir, 'coverage-map.json'), JSON.stringify({ cases: coverage }))
  return dir
}

function productEvidence(caseId, url = 'http://app/detail/1') {
  return [
    { caseId, name: '99-failure.json', content: { url, dom: '成果列表 排序结果', expected: '按评分降序', apiResponse: { code: 0 } } },
    { caseId, name: 'screenshot.png', content: 'PNG' },
    { caseId, name: 'console.log', content: 'info: page loaded' },
    { caseId, name: 'network.log', content: 'GET /api/outcomes 200' },
    { caseId, name: 'trace.zip', content: 'ZIP' }
  ]
}

test('B-1 同一产品缺陷跨批次出现可以关联；不同页面/规则的相似报错不合并', () => {
  const dir = makeTask('b1', [
    { runId: 'r1', cases: { 'AI-001': 'FAIL' }, evidence: productEvidence('AI-001'),
      reason: '按已批准用例表全量执行' },
    { runId: 'r2', cases: { 'AI-001': 'FAIL' }, evidence: productEvidence('AI-001'),
      reason: '按已批准用例表全量执行' },
    { runId: 'r3', cases: { 'AI-002': 'FAIL' }, evidence: productEvidence('AI-002', 'http://app/market/2'),
      reason: '按已批准回归计划 REG-1 执行（局部回归）' }
  ], {
    coverage: { 'AI-001': { ruleIds: ['RULE-SORT'] }, 'AI-002': { ruleIds: ['RULE-MARKET'] } },
    models: [{ id: 'AI-001', reqs: ['REQ-181-311-01'], assert: { type: 'ui.expect' },
      steps: [{ action: 'open.detail' }], expected: [{ id: 'E1' }] },
    { id: 'AI-002', reqs: ['REQ-181-32-01'], assert: { type: 'ui.expect' },
      steps: [{ action: 'open.market' }], expected: [{ id: 'E1' }] }]
  })
  const triage = buildTriage({ dir })
  assert.equal(triage.failures.length, 3)
  const first = triage.failures.find((f) => f.failureId === 'r1:AI-001')
  const second = triage.failures.find((f) => f.failureId === 'r2:AI-001')
  const other = triage.failures.find((f) => f.failureId === 'r3:AI-002')
  assert.equal(first.classification, 'PRODUCT')
  assert.equal(second.classification, 'PRODUCT')
  assert.equal(first.failureFingerprint, second.failureFingerprint)
  assert.equal(first.clusterId, second.clusterId)
  assert.equal(first.duplicate, true)
  assert.notEqual(first.failureFingerprint, other.failureFingerprint, '不同页面/规则不能合并')
  assert.notEqual(first.clusterId, other.clusterId)
  assert.ok(first.evidenceRefs.length >= 5, '分类必须读到现场文件')
  assert.ok(first.requirementIds.includes('REQ-181-311-01'))
  assert.ok(first.ruleIds.includes('RULE-SORT'))
})

test('B-2 产品缺陷与自动化定位问题能够区分', () => {
  const dir = makeTask('b2', [
    { runId: 'r1', cases: { 'AI-001': 'FAIL', 'AI-002': 'FAIL' },
      errors: { 'AI-001': ASSERT_ERROR, 'AI-002': LOCATOR_ERROR },
      evidence: [...productEvidence('AI-001'), ...productEvidence('AI-002')] }
  ])
  const triage = buildTriage({ dir })
  const get = (id) => triage.failures.find((f) => f.caseId === id)
  assert.equal(get('AI-001').classification, 'PRODUCT')
  assert.equal(get('AI-002').classification, 'AUTOMATION')
  assert.match(get('AI-002').reason, /定位器|等待形态/)
})

test('B-3 环境故障与测试数据故障能够区分', () => {
  const dir = makeTask('b3', [
    { runId: 'r1', cases: { 'AI-001': 'FAIL', 'AI-002': 'FAIL' },
      errors: { 'AI-001': NETWORK_ERROR, 'AI-002': DATA_ERROR },
      evidence: [
        ...productEvidence('AI-001'),
        { caseId: 'AI-001', name: 'network.log', content: 'GET /api net::ERR_CONNECTION_REFUSED 502' },
        ...productEvidence('AI-002')
      ] }
  ])
  const triage = buildTriage({ dir })
  const get = (id) => triage.failures.find((f) => f.caseId === id)
  assert.equal(get('AI-001').classification, 'ENVIRONMENT')
  assert.equal(get('AI-002').classification, 'TEST_DATA')
})

test('B-4 证据不足的失败标记 UNKNOWN，且不自动归入已知缺陷', () => {
  const dir = makeTask('b4', [{ runId: 'r1', cases: { 'AI-001': 'FAIL' },
    errors: { 'AI-001': '' }, evidence: [] }])
  const triage = buildTriage({ dir, defects: [{ defectId: 'DEF-1', failureFingerprint: 'whatever' }] })
  const f = triage.failures[0]
  assert.equal(f.classification, 'UNKNOWN')
  assert.equal(f.humanDecision.required, true)
  assert.equal(f.relatedDefectIds.length, 0)
  assert.ok(f.missingEvidence.includes('pageSnapshot'))
  assert.ok(f.confidence < 0.6)
})

test('B-5 单次失败不能自动判定 FLAKY；多次交替 PASS/FAIL 能识别', () => {
  const dir = makeTask('b5', [
    { runId: 'r1', cases: { 'AI-001': 'FAIL', 'AI-003': 'FAIL' }, evidence: productEvidence('AI-001') },
    { runId: 'r2', cases: { 'AI-001': 'PASS' } },
    { runId: 'r3', cases: { 'AI-001': 'FAIL' }, evidence: productEvidence('AI-001') },
    { runId: 'r4', cases: { 'AI-001': 'PASS' } }
  ])
  const triage = buildTriage({ dir })
  const one = triage.flakyCases.find((x) => x.caseId === 'AI-003')
  const mixed = triage.flakyCases.find((x) => x.caseId === 'AI-001')
  assert.equal(one.flaky, false)
  assert.match(one.reason, /未达到 3 次门槛|没有 PASS\/FAIL 混合/)
  assert.equal(mixed.flaky, true)
  assert.equal(mixed.environmentChanged, false)
  assert.equal(mixed.dataChanged, false)
  assert.deepEqual(mixed.sequence, ['r1:FAIL', 'r2:PASS', 'r3:FAIL', 'r4:PASS'])
  assert.equal(triage.failures.find((f) => f.failureId === 'r1:AI-001').flakySuspected, true)
  // 重跑成功不删除第一次失败
  assert.equal(triage.failures.some((f) => f.failureId === 'r1:AI-001'), true)
})

test('B-6 环境或数据变化时不判 Flaky（口径不含糊）', () => {
  const records = new Map([['AI-001', [
    { runId: 'r1', result: 'FAIL', error: 'TimeoutError: 等待回复超时', at: '1', environmentFingerprint: 'e1', testDataHash: 'd1' },
    { runId: 'r2', result: 'PASS', error: '', at: '2', environmentFingerprint: 'e2', testDataHash: 'd1' },
    { runId: 'r3', result: 'FAIL', error: 'TimeoutError', at: '3', environmentFingerprint: 'e1', testDataHash: 'd1' }
  ]]])
  const [flaky] = detectFlaky(records)
  assert.equal(flaky.flaky, false)
  assert.equal(flaky.environmentChanged, true)
  assert.ok(flaky.signals.some((s) => /超时|异步/.test(s)))
  const dataChanged = detectFlaky(new Map([['AI-001', records.get('AI-001').map((r, i) =>
    ({ ...r, environmentFingerprint: 'e1', testDataHash: i === 1 ? 'd2' : 'd1' }))]]))[0]
  assert.equal(dataChanged.flaky, false)
  assert.equal(dataChanged.dataChanged, true)
})

test('B-7 人工修改归因后历史记录保留；聚类可拆分且关系有历史', () => {
  const dir = makeTask('b7', [
    { runId: 'r1', cases: { 'AI-001': 'FAIL' }, evidence: productEvidence('AI-001') },
    { runId: 'r2', cases: { 'AI-001': 'FAIL' }, evidence: productEvidence('AI-001') }
  ])
  const triage = buildTriage({ dir })
  const f = triage.failures[0]
  assert.equal(f.classification, 'PRODUCT')
  applyHumanDecision(triage, { failureId: f.failureId, classification: 'AUTOMATION',
    role: 'QA-值班', note: '现场定位器失效，属于自动化问题' })
  assert.equal(f.classification, 'AUTOMATION')
  assert.equal(f.aiClassification, 'PRODUCT')
  assert.equal(f.aiSuggestion, f.suggestedAction)
  assert.equal(f.decisionHistory.length, 1)
  assert.equal(f.humanDecision.status, 'overridden')
  const cluster = triage.clusters[0]
  assert.equal(cluster.occurrenceCount, 2)
  assert.ok(cluster.history.some((h) => h.action === 'linked'))
  const split = splitCluster(triage.clusters, { clusterId: cluster.clusterId,
    failureIds: ['r2:AI-001'], role: 'QA-值班', note: '第二批实际是不同故障' })
  assert.equal(split.length, 2)
  assert.ok(split.some((c) => c.humanSplit?.movedFailureIds?.includes('r2:AI-001')))
  assert.ok(split.every((c) => (c.history || []).length > 0))
})

test('B-8 四类报告产出：json / clusters / xlsx / md，字段齐全', () => {
  const dir = makeTask('b8', [{ runId: 'r1', cases: { 'AI-001': 'FAIL' }, evidence: productEvidence('AI-001') }])
  const triage = buildTriage({ dir })
  const files = writeTriageArtifacts({ dir, triage })
  for (const file of Object.values(files)) assert.equal(fs.existsSync(file), true, `缺少 ${file}`)
  const doc = read(files.triage)
  assert.equal(doc.failures.length, 1)
  for (const key of ['failureId', 'caseId', 'runId', 'classification', 'confidence', 'reason',
    'evidenceRefs', 'missingEvidence', 'relatedDefectIds', 'suggestedAction', 'humanDecision']) {
    assert.ok(key in doc.failures[0], `缺少字段 ${key}`)
  }
  const clusters = read(files.clusters)
  assert.ok(Array.isArray(clusters.clusters))
  assert.ok(Array.isArray(clusters.history))
  const md = fs.readFileSync(files.markdown, 'utf8')
  for (const column of ['用例编号', '执行批次', '失败分类', '错误摘要', '关联需求', '关联业务规则',
    '证据编号', '历史出现次数', '是否重复缺陷', '是否疑似 Flaky', 'AI 建议', '人工审核结论']) {
    assert.ok(md.includes(column), `报告缺列 ${column}`)
  }
})

test('B-补 指纹口径：归一化错误 + 页面 + 动作 + 规则；聚类不因文本相似误合并', () => {
  const a = failureFingerprint({ error: ASSERT_ERROR, pageKey: '/detail', failedAction: 'click.sort',
    assertionType: 'ui.expect', ruleIds: ['R1'] })
  const b = failureFingerprint({ error: 'Error: expect(received).toBe(expected) 结果列表排序与需求不符',
    pageKey: '/detail', failedAction: 'click.sort', assertionType: 'ui.expect', ruleIds: ['R1'] })
  assert.equal(a, b)
  assert.notEqual(a, failureFingerprint({ error: ASSERT_ERROR, pageKey: '/market', failedAction: 'click.sort',
    assertionType: 'ui.expect', ruleIds: ['R1'] }))
  assert.notEqual(a, failureFingerprint({ error: ASSERT_ERROR, pageKey: '/detail', failedAction: 'click.sort',
    assertionType: 'ui.expect', ruleIds: ['R2'] }))
  assert.equal(normalizeError(ASSERT_ERROR).includes('\u001b'), false)
  const failures = [
    { failureId: 'f1', failureFingerprint: a, businessKey: '/detail|R1', caseId: 'AI-001', runId: 'r1',
      classification: 'PRODUCT', requirementIds: [], ruleIds: ['R1'], evidenceIds: [] },
    { failureId: 'f2', failureFingerprint: 'other', businessKey: '/detail|R1', caseId: 'AI-001', runId: 'r2',
      classification: 'PRODUCT', requirementIds: [], ruleIds: ['R1'], evidenceIds: [] }
  ]
  const clusters = clusterFailures(failures)
  assert.equal(clusters.length, 2, '同一用例的不同故障不能全部归为一个缺陷')
})
