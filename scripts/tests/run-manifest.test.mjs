/**
 * PR 6A 验收：执行批次可信度与证据快照（8 项）。
 *
 * 全部用临时任务目录构造真实文件，验证「文件真的存在、哈希真的算过、改动真的能发现」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { collectRuntimeMetadata, environmentFingerprint, buildRunManifest, finalizeRunManifest,
  verifyRunManifest, planConsistency, requiredEvidenceCategories, buildEvidenceEntries,
  RUN_MANIFEST_FILE, EVIDENCE_MANIFEST_FILE } from '../workflow/run-manifest.mjs'

const ROOT = path.resolve('.')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'pr6a-'))

const normalCases = {
  'AI-001': { result: 'PASS', runId: 'r1', evidence: [], error: '', at: new Date().toISOString() },
  'AI-002': { result: 'PASS', runId: 'r1', evidence: [], error: '', at: new Date().toISOString() }
}

function fixtureRun({ name, cases = normalCases, files = ['results', 'normalized', 'traceability', 'screenshot', 'console', 'network', 'trace'],
  taskOverride = {}, selected = null, excluded = [], errors = [] } = {}) {
  const dir = path.join(temp, `task-${name}`)
  const runId = `run-${name}`
  const runDir = path.join(dir, 'runs', runId)
  fs.mkdirSync(path.join(runDir, 'evidence'), { recursive: true })
  const task = {
    id: `task-${name}`, version: '1.8.1', changeId: 'CHG-1.8.1-1.9.0',
    approval: { revision: 2, tableHash: 'table-hash', runtimeHash: 'runtime-hash-1',
      models: Object.keys(cases).map((id) => ({ id })) },
    ...taskOverride
  }
  const results = { runId, errors, cases, scope: { kind: 'approved', caseIds: Object.keys(cases) },
    preflight: { blocked: {}, warnings: [], checked: [{ caseId: 'AI-001', dependency: 'sample' }] } }
  if (files.includes('results')) fs.writeFileSync(path.join(runDir, 'results.json'), JSON.stringify({ suites: [] }))
  if (files.includes('normalized')) fs.writeFileSync(path.join(runDir, 'normalized-results.json'), JSON.stringify(results))
  if (files.includes('traceability')) fs.writeFileSync(path.join(runDir, 'traceability.json'), JSON.stringify({ runId }))
  const evidenceFiles = {
    screenshot: ['evidence/screenshot.png', 'PNG'],
    console: ['evidence/console.log', 'console ok'],
    network: ['evidence/network.log', 'GET / 200'],
    trace: ['evidence/trace.zip', 'ZIP'],
    failure: ['evidence/99-failure.json', '{"error":"assert"}'],
    mismatch: ['regression-mismatch.json', '{"notRun":[]}'],
    plan: ['regression-plan-snapshot.json', '{"planId":"REG-1"}']
  }
  for (const key of files) {
    if (!evidenceFiles[key]) continue
    const [file, content] = evidenceFiles[key]
    const target = path.join(runDir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (!fs.existsSync(target)) fs.writeFileSync(target, content)
  }
  const runtimeMetadata = collectRuntimeMetadata({ BASE_URL: 'http://127.0.0.1:3000', APP_VERSION: '1.8.1',
    QA_AI_MODEL: 'deepseek-flash', QA_BROWSER_VERSION: 'chromium-141', QA_AI_API_KEY: 'SUPER_SECRET',
    SOURCE_COMMIT: 'abc123' })
  const run = { runId, runDir: `runs/${runId}`, results, startedAt: '2026-12-11T01:00:00.000Z',
    completedAt: '2026-12-11T01:05:00.000Z', runtimeMetadata }
  return { dir, runDir, runId, task, run, results, runtimeMetadata,
    cases: Object.keys(cases).map((id) => ({ id })), selected, excluded }
}

test('A-1 正常执行产生完整清单：字段齐全、证据逐文件记哈希、无 incomplete 伪造', () => {
  const f = fixtureRun({ name: 'a1' })
  const { manifest, evidence } = finalizeRunManifest({ task: f.task, dir: f.dir, run: f.run,
    cases: f.cases, runtimeMetadata: f.runtimeMetadata, selectedCaseIds: f.cases.map((c) => c.id) })
  for (const key of ['runId', 'taskId', 'requirementVersion', 'changeId', 'approvalRevision', 'testTableHash',
    'runtimeHash', 'selectedCaseIds', 'excludedCaseIds', 'executedCaseIds', 'applicationVersion',
    'sourceCommit', 'browserVersion', 'playwrightVersion', 'nodeVersion', 'operatingSystem',
    'environmentFingerprint', 'testDataReferences', 'preflightResult', 'startedAt', 'completedAt',
    'executionStatus']) assert.ok(manifest[key] !== undefined, `清单缺少字段 ${key}`)
  assert.equal(manifest.incomplete.length, 0)
  assert.ok(manifest.notApplicable.some((item) => item.includes('regressionPlanId')))
  assert.equal(manifest.executionStatus, 'COMPLETED')
  assert.ok(evidence.entries.length >= 7)
  for (const entry of evidence.entries) {
    assert.match(entry.sha256, /^[a-f0-9]{64}$/)
    assert.ok(entry.size > 0)
    assert.ok(entry.type && entry.generatedAt && entry.relativePath.startsWith('runs/'))
    assert.equal(fs.existsSync(path.join(f.dir, entry.relativePath)), true)
  }
  assert.equal(fs.existsSync(path.join(f.runDir, RUN_MANIFEST_FILE)), true)
  assert.equal(fs.existsSync(path.join(f.runDir, EVIDENCE_MANIFEST_FILE)), true)
  const checked = verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task })
  assert.equal(checked.ok, true, checked.problems.join(' | '))
  assert.equal(checked.evidenceComplete, true)
})

test('A-2 局部回归清单与批准计划一致：选中集等于批准计划，联动链可追溯', () => {
  const plan = { planId: 'REG-1', changeId: 'CHG-1.8.1-1.9.0', scopeLabel: '局部回归',
    selectedCaseIds: ['AI-001'], excludedCaseIds: ['AI-002'],
    approval: { status: 'approved', revision: 2, planHash: 'h' } }
  const consistency = planConsistency({ selectedCaseIds: ['AI-001'], excludedCaseIds: ['AI-002'],
    executedCaseIds: ['AI-001'], plan })
  assert.equal(consistency.hasApprovedPlan, true)
  assert.equal(consistency.planSelectedMatchesExecutionSet, true)
  assert.deepEqual(consistency.unexpectedCaseIds, [])
  assert.deepEqual(consistency.notRunCaseIds, [])
  const f = fixtureRun({ name: 'a2', cases: { 'AI-001': normalCases['AI-001'] },
    selected: ['AI-001'], files: ['results', 'normalized', 'traceability', 'screenshot', 'console', 'network', 'trace', 'plan'] })
  const manifest = buildRunManifest({ task: { ...f.task, regression: { planId: 'REG-1' } }, dir: f.dir,
    run: f.run, cases: f.cases, runtimeMetadata: f.runtimeMetadata,
    selectedCaseIds: ['AI-001'], excludedCaseIds: ['AI-002'], plan })
  assert.equal(manifest.linkage.reason.includes('REG-1'), true)
  assert.equal(manifest.linkage.planSelectedMatchesExecutionSet, true)
  assert.equal(manifest.linkage.chain.includes('回归计划'), true)
  const req = requiredEvidenceCategories({ regressionPlanId: 'REG-1' })
  assert.ok(req.includes('regression-plan-snapshot'))
})

test('A-3 计划外执行可以被识别', () => {
  const f = fixtureRun({ name: 'a3' })
  const manifest = buildRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: ['AI-001'] })
  assert.deepEqual(manifest.linkage.unexpectedCaseIds, ['AI-002'])
  finalizeRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: ['AI-001'] })
  const checked = verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task })
  assert.equal(checked.ok, false)
  assert.ok(checked.problems.some((p) => /计划外执行/.test(p)))
})

test('A-4 选中用例未执行可以被识别（NOT_RUN / BLOCKED 不算执行）', () => {
  const cases = { 'AI-001': normalCases['AI-001'],
    'AI-002': { result: 'NOT_RUN', runId: 'r1', evidence: [], error: '报告缺少该审核用例' },
    'AI-003': { result: 'BLOCKED', runId: 'r1', evidence: [], error: '前置缺失' } }
  const f = fixtureRun({ name: 'a4', cases })
  const manifest = buildRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: ['AI-001', 'AI-002', 'AI-003'] })
  assert.deepEqual(manifest.executedCaseIds, ['AI-001'])
  assert.deepEqual(manifest.linkage.notRunCaseIds, ['AI-002', 'AI-003'])
  finalizeRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: ['AI-001', 'AI-002', 'AI-003'] })
  const checked = verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task })
  assert.ok(checked.problems.some((p) => /选中用例未执行/.test(p)))
})

test('A-5 缺少截图或 trace 时标记证据不完整', () => {
  const f = fixtureRun({ name: 'a5', files: ['results', 'normalized', 'traceability', 'console', 'network'] })
  finalizeRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: f.cases.map((c) => c.id) })
  const checked = verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task })
  assert.equal(checked.evidenceComplete, false)
  assert.equal(checked.ok, false)
  assert.deepEqual(checked.checks.missingCategories.sort(), ['playwright-trace', 'screenshot'])
  assert.equal(checked.categories.screenshot, false)
  assert.equal(checked.categories['playwright-trace'], false)
})

test('A-6 修改历史结果文件后校验失败；改证据清单同样能发现', () => {
  const f = fixtureRun({ name: 'a6' })
  finalizeRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: f.cases.map((c) => c.id) })
  fs.appendFileSync(path.join(f.runDir, 'results.json'), '\n{"tampered":true}')
  const checked = verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task })
  assert.equal(checked.ok, false)
  assert.equal(checked.checks.hashMismatch.length, 1)
  assert.ok(checked.problems.some((p) => /哈希不一致/.test(p)))
  const f2 = fixtureRun({ name: 'a6-evidence' })
  finalizeRunManifest({ task: f2.task, dir: f2.dir, run: f2.run, cases: f2.cases,
    runtimeMetadata: f2.runtimeMetadata, selectedCaseIds: f2.cases.map((c) => c.id) })
  const evidence = JSON.parse(fs.readFileSync(path.join(f2.runDir, EVIDENCE_MANIFEST_FILE), 'utf8'))
  evidence.entries.pop()
  fs.writeFileSync(path.join(f2.runDir, EVIDENCE_MANIFEST_FILE), JSON.stringify(evidence))
  const checked2 = verifyRunManifest({ dir: f2.dir, runDir: `runs/${f2.runId}`, task: f2.task })
  assert.ok(checked2.problems.some((p) => /证据清单哈希不一致/.test(p)))
})

test('A-7 修改测试环境或代码后产生不同的环境/代码指纹；指纹不含密钥', () => {
  const m1 = collectRuntimeMetadata({ BASE_URL: 'http://a', APP_VERSION: '1.8.1',
    QA_AI_MODEL: 'deepseek-flash', QA_AI_API_KEY: 'SUPER_SECRET', SOURCE_COMMIT: 'commit-a' })
  const m2 = collectRuntimeMetadata({ BASE_URL: 'http://b', APP_VERSION: '1.8.1',
    QA_AI_MODEL: 'deepseek-flash', QA_AI_API_KEY: 'SUPER_SECRET', SOURCE_COMMIT: 'commit-a' })
  const m3 = collectRuntimeMetadata({ BASE_URL: 'http://a', APP_VERSION: '1.8.1',
    QA_AI_MODEL: 'deepseek-flash', QA_AI_API_KEY: 'SUPER_SECRET', SOURCE_COMMIT: 'commit-b' })
  const f1 = environmentFingerprint(m1, 'runtime-hash-1')
  assert.notEqual(f1, environmentFingerprint(m2, 'runtime-hash-1'), '环境变了指纹必须变')
  assert.notEqual(f1, environmentFingerprint(m3, 'runtime-hash-1'), '代码提交变了指纹必须变')
  assert.notEqual(f1, environmentFingerprint(m1, 'runtime-hash-2'), '执行代码变了指纹必须变')
  assert.equal(f1, environmentFingerprint(m1, 'runtime-hash-1'))
  assert.equal(JSON.stringify(m1._safe).includes('SUPER_SECRET'), false)
  assert.equal(JSON.stringify({ ...m1 }).includes('SUPER_SECRET'), false)
  const f = fixtureRun({ name: 'a7' })
  const { manifest } = finalizeRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: f.cases.map((c) => c.id) })
  assert.equal(JSON.stringify(manifest).includes('SUPER_SECRET'), false)
})

test('A-8 历史批次不被后续执行覆盖；清单不得静默改写', () => {
  const f = fixtureRun({ name: 'a8' })
  const first = finalizeRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: f.cases.map((c) => c.id) })
  const before = fs.readFileSync(path.join(f.runDir, RUN_MANIFEST_FILE), 'utf8')
  assert.throws(() => finalizeRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: f.cases.map((c) => c.id) }), /历史批次已归档/)
  assert.equal(fs.readFileSync(path.join(f.runDir, RUN_MANIFEST_FILE), 'utf8'), before)
  // 新批次有自己的 runId/目录，不影响旧批次
  const second = fixtureRun({ name: 'a8-next' })
  const secondResult = finalizeRunManifest({ task: second.task, dir: second.dir, run: second.run,
    cases: second.cases, runtimeMetadata: second.runtimeMetadata, selectedCaseIds: second.cases.map((c) => c.id) })
  assert.notEqual(secondResult.manifest.runId, first.manifest.runId)
  assert.equal(verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task }).ok, true)
  // 清单自身被改一个字符也必须发现
  const altered = JSON.parse(before)
  altered.executionStatus = 'COMPLETED_WITH_FAILURES'
  fs.writeFileSync(path.join(f.runDir, RUN_MANIFEST_FILE), JSON.stringify(altered))
  const checked = verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task })
  assert.ok(checked.problems.some((p) => /自哈希不一致/.test(p)))
})

test('A-补 证据条目按相对路径实检：引用路径失效会被标出', () => {
  const f = fixtureRun({ name: 'a9' })
  finalizeRunManifest({ task: f.task, dir: f.dir, run: f.run, cases: f.cases,
    runtimeMetadata: f.runtimeMetadata, selectedCaseIds: f.cases.map((c) => c.id) })
  const evidence = JSON.parse(fs.readFileSync(path.join(f.runDir, EVIDENCE_MANIFEST_FILE), 'utf8'))
  evidence.entries.push({ relativePath: '../../outside.json', sha256: '0'.repeat(64), size: 1,
    type: 'json', category: 'other', generatedAt: new Date().toISOString() })
  fs.writeFileSync(path.join(f.runDir, EVIDENCE_MANIFEST_FILE), JSON.stringify(evidence))
  const checked = verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task })
  // 证据清单哈希变了 + 引用路径失效，两者都要被报出
  assert.ok(checked.problems.some((p) => /证据清单哈希不一致/.test(p)))
  assert.equal(checked.checks.invalidPaths.length, 1)
  assert.equal(buildEvidenceEntries({ taskDir: f.dir, runDir: f.runDir }).length > 0, true)
})
