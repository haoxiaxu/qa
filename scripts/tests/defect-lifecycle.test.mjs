/**
 * PR 6C 验收：缺陷生命周期与发布质量闭环（12 项规格验收 + 2 项补充）。
 *
 * 全部在临时目录里造真实台账、真实批次证据与真实报告文件：
 *   - 缺陷状态只能由人工/验证结果驱动，AI 不自动关闭；
 *   - 发布判定复用 scripts/lib/gate-core.mjs 的 evaluateGate(quality=…)，不建第二套门禁；
 *   - 证据篡改走 6A 的 verifyRunManifest 实检哈希，不是「标个字段」；
 *   - 报告必须能回溯到需求、规则、用例、断言与证据编号。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { evaluateGate } from '../lib/gate-core.mjs'
import { buildQualityInput } from '../workflow/quality-input.mjs'
import {
  emptyLedger, loadLedger, saveLedger, openDefect, transitionDefect, traceDefects,
  buildVerificationPlan, recordVerification, reopenOnReappearance, addWaiver, unresolvedDefects
} from '../workflow/defect-ledger.mjs'
import { qualityTrends } from '../workflow/quality-trends.mjs'
import { buildQualityReport, writeQualityArtifacts } from '../workflow/quality-report.mjs'
import { finalizeRunManifest, verifyRunManifest, collectRuntimeMetadata } from '../workflow/run-manifest.mjs'

const ROOT = path.resolve('.')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'pr6c-'))
const qualityDir = path.join(temp, 'quality')
fs.mkdirSync(qualityDir, { recursive: true })

const FP_A = 'fp-product-sort-desc'
const FP_B = 'fp-product-market-price'
const at = '2026-12-11T10:00:00.000Z'

const clusterOf = (fingerprint, extra = {}) => ({
  clusterId: `CLUSTER-${fingerprint}`, failureFingerprint: fingerprint, businessKey: `page:${fingerprint}`,
  caseIds: ['AI-001'], runIds: ['r1'], failureIds: ['r1:AI-001'], occurrenceCount: 1,
  classification: 'PRODUCT', requirementIds: ['REQ-181-311-01'], ruleIds: ['RULE-SORT'],
  evidenceIds: ['EVID-1'], ...extra
})
const failureOf = (fingerprint, runId = 'r1') => ({
  failureId: `${runId}:AI-001`, caseId: 'AI-001', runId, failureFingerprint: fingerprint,
  scenarioIds: ['SC-01'], assertionIds: ['E1'], evidenceIds: ['EVID-1'],
  requirementIds: ['REQ-181-311-01'], ruleIds: ['RULE-SORT']
})

/** 最小可用的门禁输入：除 quality 外不产生任何阻断，便于精确断言第六阶段结论。 */
function gateWith(quality = {}) {
  return evaluateGate({
    results: { suites: [], errors: [] },
    manifest: { baseUrl: 'http://app', accounted: 0, version: '',
      stats: { flaky: 0, unexpected: 0, skipped: 0 }, attachments: { missing: 0, total: 0 } },
    knownFailures: { failures: [], knownDefects: [] }, knownSkips: { skips: [] },
    required: { ids: new Set(), warnings: [], problems: [], tag: '' },
    attachments: { declaredPaths: [], realMissing: [], missing: 0, total: 0 },
    baselineGaps: new Set(), quality
  })
}
const hasBlock = (outcome, pattern) => outcome.blocks.some((b) => pattern.test(b))

function freshLedger(name) {
  const dir = path.join(temp, name)
  fs.mkdirSync(dir, { recursive: true })
  return { dir, ledger: emptyLedger() }
}

/** 造一个真实的 6A 批次（含截图/trace/日志），用于证据篡改验收。 */
function fixtureRun(name) {
  const dir = path.join(temp, `task-${name}`)
  const runId = `run-${name}`
  const runDir = path.join(dir, 'runs', runId)
  fs.mkdirSync(path.join(runDir, 'evidence'), { recursive: true })
  const cases = { 'AI-001': { result: 'PASS', runId, evidence: [], error: '', at },
    'AI-002': { result: 'PASS', runId, evidence: [], error: '', at } }
  const results = { runId, errors: [], cases, scope: { kind: 'approved', caseIds: Object.keys(cases) },
    preflight: { blocked: {}, warnings: [], checked: [{ caseId: 'AI-001', dependency: 'sample' }] } }
  fs.writeFileSync(path.join(runDir, 'results.json'), JSON.stringify({ suites: [] }))
  fs.writeFileSync(path.join(runDir, 'normalized-results.json'), JSON.stringify(results))
  fs.writeFileSync(path.join(runDir, 'traceability.json'), JSON.stringify({ runId }))
  const files = { 'evidence/screenshot.png': 'PNG', 'evidence/console.log': 'console ok',
    'evidence/network.log': 'GET / 200', 'evidence/trace.zip': 'ZIP', 'evidence/99-failure.json': '{"error":"assert"}' }
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(runDir, file), content)
  const task = { id: `task-${name}`, version: '1.8.1', changeId: 'CHG-1.8.1-1.9.0',
    approval: { revision: 2, tableHash: 'table-hash', runtimeHash: 'runtime-hash-1', models: [] } }
  const runtimeMetadata = collectRuntimeMetadata({ BASE_URL: 'http://127.0.0.1:3000', APP_VERSION: '1.8.1',
    QA_BROWSER_VERSION: 'chromium-141', QA_AI_MODEL: 'deepseek-flash' })
  const run = { runId, runDir: `runs/${runId}`, results, startedAt: at, completedAt: at }
  finalizeRunManifest({ task, dir, run, cases: Object.keys(cases).map((id) => ({ id })),
    runtimeMetadata, selectedCaseIds: Object.keys(cases) })
  return { dir, runId, runDir, task, results, screenshot: path.join(runDir, 'evidence', 'screenshot.png') }
}

// ---------------- 12 项规格验收 ----------------

test('C-1 同一缺陷跨批次出现可以关联，不重复开单', () => {
  const { ledger } = freshLedger('c1')
  const cluster = clusterOf(FP_A, { runIds: ['r1', 'r2'], failureIds: ['r1:AI-001', 'r2:AI-001'],
    occurrenceCount: 2 })
  const first = openDefect({ ledger, cluster, failures: [failureOf(FP_A, 'r1'), failureOf(FP_A, 'r2')],
    role: 'QA-值班', note: '两个批次同一排序断言失败，证据一致', priority: 'P0', at })
  assert.equal(first.created, true)
  assert.equal(first.defect.occurrenceCount, 2)
  const second = openDefect({ ledger, cluster: clusterOf(FP_A, { runIds: ['r3'], failureIds: ['r3:AI-001'] }),
    failures: [failureOf(FP_A, 'r3')], role: 'QA-值班', note: '第三批次再次出现', at })
  assert.equal(second.created, false)
  assert.equal(second.defect.defectId, first.defect.defectId)
  const reopened = reopenOnReappearance({ ledger, failures: [failureOf(FP_A, 'r3')], at })
  assert.deepEqual(reopened, [])
  assert.equal(ledger.defects[0].occurrenceCount, 3)
  assert.equal(ledger.defects[0].lastSeenRun, 'r3')
})

test('C-2 不同缺陷不被错误合并；需求/规则/页面可反向追溯', () => {
  const { ledger } = freshLedger('c2')
  const a = openDefect({ ledger, cluster: clusterOf(FP_A), failures: [failureOf(FP_A)],
    role: 'QA-值班', note: '排序缺陷', at })
  const b = openDefect({ ledger, cluster: clusterOf(FP_B, { caseIds: ['AI-002'], businessKey: 'page:market',
    requirementIds: ['REQ-181-32-01'], ruleIds: ['RULE-MARKET'], evidenceIds: ['EVID-2'] }),
    failures: [{ ...failureOf(FP_B, 'r2'), caseId: 'AI-002', requirementIds: ['REQ-181-32-01'],
      ruleIds: ['RULE-MARKET'], evidenceIds: ['EVID-2'] }], role: 'QA-值班', note: '集市价格缺陷', at })
  assert.notEqual(a.defect.defectId, b.defect.defectId)
  assert.equal(ledger.defects.length, 2)
  const byRequirement = traceDefects(ledger, { requirementId: 'REQ-181-32-01' })
  assert.deepEqual(byRequirement.map((d) => d.defectId), [b.defect.defectId])
  assert.deepEqual(traceDefects(ledger, { ruleId: 'RULE-SORT' }).map((d) => d.defectId), [a.defect.defectId])
  assert.deepEqual(traceDefects(ledger, { caseId: 'AI-002' }).map((d) => d.defectId), [b.defect.defectId])
  assert.equal(traceDefects(ledger, { pageKey: 'page:market' }).length, 1)
})

test('C-3 开发方声明 FIXED 后不能直接 CLOSED，必须实际验证', () => {
  const { dir, ledger } = freshLedger('c3')
  const { defect } = openDefect({ ledger, cluster: clusterOf(FP_A), failures: [failureOf(FP_A)],
    role: 'QA-值班', note: '确认产品缺陷', at })
  for (const to of ['TRIAGED', 'CONFIRMED', 'IN_PROGRESS', 'FIXED']) {
    transitionDefect({ ledger, defectId: defect.defectId, to, role: 'DEV-张三', note: `推进到 ${to}`, at })
  }
  assert.equal(defect.status, 'FIXED')
  assert.throws(() => transitionDefect({ ledger, defectId: defect.defectId, to: 'CLOSED',
    role: 'DEV-张三', note: '想直接关闭', at }), /CLOSED 只能由修复验证/)
  assert.throws(() => transitionDefect({ ledger, defectId: defect.defectId, to: 'REOPENED',
    role: 'DEV-张三', note: '想手动重开', at }), /REOPENED 只能由/)
  // 缺结果 / 缺人工确认，验证不通过
  const plan = buildVerificationPlan({ defect, cases: [{ id: 'AI-001' }], at })
  const noResult = recordVerification({ ledger, defectId: defect.defectId, plan, runId: 'v1',
    results: {}, evidenceComplete: true, human: { role: 'QA-值班', decision: 'confirmed', note: '看起来好了' }, at })
  assert.equal(noResult.verdict, 'REOPENED')
  assert.ok(noResult.record.problems.some((p) => /未执行/.test(p)))
  saveLedger(ledger, dir)
  assert.equal(loadLedger(dir).defects[0].status, 'REOPENED')
})

test('C-4 验证失败自动重新打开；验证成功才 CLOSED', () => {
  const { ledger } = freshLedger('c4')
  const { defect } = openDefect({ ledger, cluster: clusterOf(FP_A), failures: [failureOf(FP_A)],
    role: 'QA-值班', note: '确认产品缺陷', at })
  for (const to of ['TRIAGED', 'CONFIRMED', 'IN_PROGRESS', 'FIXED']) {
    transitionDefect({ ledger, defectId: defect.defectId, to, role: 'DEV-张三', note: `推进 ${to}`, at })
  }
  const plan = buildVerificationPlan({ defect, cases: [{ id: 'AI-001' }, { id: 'AI-002', reqs: ['REQ-181-311-01'] }], at })
  assert.deepEqual(plan.originalCaseIds, ['AI-001'])
  assert.deepEqual(plan.relatedCaseIds, ['AI-002'])
  assert.match(plan.executionEntry, /qa:continue/)
  const failed = recordVerification({ ledger, defectId: defect.defectId, plan, runId: 'v1',
    results: { cases: { 'AI-001': { result: 'FAIL' }, 'AI-002': { result: 'PASS' } } },
    evidenceComplete: true, human: { role: 'QA-值班', decision: 'confirmed', note: '确认验证' }, at })
  assert.equal(failed.verdict, 'REOPENED')
  assert.deepEqual(failed.record.failedCaseIds, ['AI-001'])
  assert.equal(defect.status, 'REOPENED')
  assert.ok(defect.history.some((h) => h.to === 'REOPENED'))
  // 重开后再次修复、完整通过、证据完整、人工确认 → CLOSED
  transitionDefect({ ledger, defectId: defect.defectId, to: 'IN_PROGRESS', role: 'DEV-张三', note: '继续修复', at })
  transitionDefect({ ledger, defectId: defect.defectId, to: 'FIXED', role: 'DEV-张三', note: '再次声明修复', at })
  const passed = recordVerification({ ledger, defectId: defect.defectId, plan, runId: 'v2',
    results: { cases: { 'AI-001': { result: 'PASS' }, 'AI-002': { result: 'PASS' } } },
    evidenceComplete: true, human: { role: 'QA-值班', decision: 'confirmed', note: '原始与关联用例全部通过，证据完整' }, at })
  assert.equal(passed.verdict, 'CLOSED')
  assert.equal(defect.status, 'CLOSED')
  assert.equal(defect.verificationRuns.length, 2)
  // 关闭后再出现 → 自动重开
  assert.deepEqual(reopenOnReappearance({ ledger, failures: [failureOf(FP_A, 'v3')], at }), [defect.defectId])
  assert.equal(defect.status, 'REOPENED')
})

test('C-5 未解决且未豁免的 P0 缺陷阻止发布', () => {
  const quality = buildQualityInput({ qualityDir, ledger: { defects: [
    { defectId: 'DEF-P0', status: 'CONFIRMED', priority: 'P0' } ], waivers: [], history: [] } })
  assert.deepEqual(quality.defects.unresolvedP0, ['DEF-P0'])
  const outcome = gateWith(quality)
  assert.equal(outcome.verdict, 'BLOCK')
  assert.ok(hasBlock(outcome, /P0 缺陷 1 条阻止发布：DEF-P0/))
  assert.equal(outcome.stats.quality.unresolvedP0, 1)
})

test('C-6 P1 缺陷需要明确审批；审批后不再以该理由阻断', () => {
  const ledger = { defects: [{ defectId: 'DEF-P1', status: 'IN_PROGRESS', priority: 'P1' }], waivers: [], history: [] }
  const blocked = gateWith(buildQualityInput({ qualityDir, ledger }))
  assert.ok(hasBlock(blocked, /P1 缺陷缺少明确发布审批或修复结论：DEF-P1/))
  const manual = path.join(qualityDir, 'p1-approval.json')
  fs.writeFileSync(manual, JSON.stringify({ p1Approvals: [
    { defectId: 'DEF-P1', role: '发布审批人', reason: '已评估影响范围，本版本接受' }] }))
  const approved = gateWith(buildQualityInput({ qualityDir, ledger, qualityFile: manual }))
  assert.equal(approved.blocks.some((b) => /P1 缺陷缺少/.test(b)), false)
  assert.deepEqual(buildQualityInput({ qualityDir, ledger, qualityFile: manual }).defects.p1Approved, ['DEF-P1'])
})

test('C-7 NOT_RUN / BLOCKED 不能计为 PASS，必测用例未执行不能放行', () => {
  const results = { cases: { 'AI-001': { result: 'NOT_RUN' }, 'AI-002': { result: 'BLOCKED' },
    'AI-003': { result: 'SKIP' }, 'AI-004': { result: 'PASS' } } }
  const quality = buildQualityInput({ qualityDir, results })
  assert.deepEqual(quality.regression.notRunCaseIds, ['AI-001'])
  assert.deepEqual(quality.regression.blockedCaseIds, ['AI-002'])
  const outcome = gateWith(quality)
  assert.ok(hasBlock(outcome, /NOT_RUN 1 条，不能计为 PASS/))
  assert.ok(hasBlock(outcome, /BLOCKED 1 条，不能计为 PASS/))
  assert.equal(hasBlock(outcome, /SKIP 1 条.*不计 PASS/), false) // SKIP 是 warn，不是 block
  assert.ok(outcome.warns.some((w) => /SKIP 1 条/.test(w)))
  const mustRun = gateWith({ regression: { bound: true, requiredExecuted: false } })
  assert.ok(hasBlock(mustRun, /必须执行的用例没有全部执行/))
})

test('C-8 Flaky 不能计为稳定通过；计划外执行/计划不一致也阻断', () => {
  const flaky = gateWith({ regression: { flaky: 2, notRun: 0, blocked: 0, skip: 0 } })
  assert.ok(hasBlock(flaky, /FLAKY 2 条，不能计为稳定通过/))
  const unexpected = gateWith({ regression: { planMatchesRun: false,
    unexpectedCaseIds: ['AI-099'], excludedButExecuted: ['AI-002'] } })
  assert.ok(hasBlock(unexpected, /回归计划与执行批次不一致/))
  assert.ok(hasBlock(unexpected, /计划外执行：AI-099/))
  assert.ok(hasBlock(unexpected, /执行了明确排除的用例：AI-002/))
  const notApproved = gateWith({ regression: { bound: true, planApproved: false } })
  assert.ok(hasBlock(notApproved, /回归计划未获批准/))
})

test('C-9 证据文件被篡改后，执行清单校验与发布门禁同时失败', () => {
  const f = fixtureRun('c9')
  const before = verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task })
  assert.equal(before.ok, true, before.problems.join(' | '))
  assert.equal(before.evidenceComplete, true)
  // 篡改截图内容：文件仍在，但哈希变了
  fs.writeFileSync(f.screenshot, 'PNG-TAMPERED')
  const after = verifyRunManifest({ dir: f.dir, runDir: `runs/${f.runId}`, task: f.task })
  assert.equal(after.evidenceComplete, false)
  assert.ok(after.problems.some((p) => /哈希不一致/.test(p)))
  const quality = buildQualityInput({ qualityDir, taskDir: f.dir, runDir: `runs/${f.runId}` })
  assert.equal(quality.evidence.complete, false)
  // 该批次没有回归计划：planSelectedMatchesExecutionSet 为 null，必须保留「缺测」而不是误判不一致
  assert.equal(quality.regression.planMatchesRun, null)
  const outcome = gateWith(quality)
  assert.ok(hasBlock(outcome, /执行证据不完整，不能认定为正式验收通过/))
  assert.equal(hasBlock(outcome, /回归计划与执行批次不一致/), false)
  assert.equal(outcome.stats.quality.evidenceComplete, false)
})

test('C-10 缺陷历史不能被静默覆盖；已关闭缺陷只能经 REOPENED 重新打开', () => {
  const { dir, ledger } = freshLedger('c10')
  const { defect } = openDefect({ ledger, cluster: clusterOf(FP_A), failures: [failureOf(FP_A)],
    role: 'QA-值班', note: '确认产品缺陷', at })
  for (const to of ['TRIAGED', 'CONFIRMED', 'IN_PROGRESS', 'FIXED']) {
    transitionDefect({ ledger, defectId: defect.defectId, to, role: 'DEV-张三', note: `推进 ${to}`, at })
  }
  const plan = buildVerificationPlan({ defect, cases: [{ id: 'AI-001' }], at })
  recordVerification({ ledger, defectId: defect.defectId, plan, runId: 'v1',
    results: { cases: { 'AI-001': { result: 'PASS' } } }, evidenceComplete: true,
    human: { role: 'QA-值班', decision: 'confirmed', note: '验证通过' }, at })
  saveLedger(ledger, dir)
  assert.equal(loadLedger(dir).defects[0].status, 'CLOSED')
  const tampered = loadLedger(dir)
  tampered.history.splice(1, 1) // 删掉中间一条历史结论
  assert.throws(() => saveLedger(tampered, dir), /缺陷历史被删改/)
  const backdoor = loadLedger(dir)
  backdoor.defects[0].status = 'FIXED' // 绕过 REOPENED 直接改回修复中
  assert.throws(() => saveLedger(backdoor, dir), /只能通过 REOPENED/)
  // 报告写出同样守住历史前缀：先在目标目录放一份正常台账，再喂被删改的 history
  const reportDir = path.join(temp, 'c10-report')
  fs.mkdirSync(reportDir, { recursive: true })
  fs.writeFileSync(path.join(reportDir, 'defect-ledger.json'), JSON.stringify(loadLedger(dir)))
  assert.throws(() => writeQualityArtifacts({ qualityDir: reportDir, ledger: tampered, writeLedger: true }),
    /缺陷历史被删改/)
})

test('C-11 人工豁免必须有理由和审批记录；P0 豁免后是 warn 而非静默放行', () => {
  const { ledger } = freshLedger('c11')
  const { defect } = openDefect({ ledger, cluster: clusterOf(FP_A), failures: [failureOf(FP_A)],
    role: 'QA-值班', note: '确认产品缺陷', priority: 'P0', at })
  transitionDefect({ ledger, defectId: defect.defectId, to: 'TRIAGED', role: 'QA-值班', note: '分类完成', at })
  assert.throws(() => addWaiver({ ledger, defectId: defect.defectId, role: '', reason: '', at }), /必须有审批角色与理由/)
  assert.throws(() => addWaiver({ ledger, defectId: defect.defectId, role: '发布审批人', reason: '', at }), /必须有审批角色与理由/)
  const waiver = addWaiver({ ledger, defectId: defect.defectId, role: '发布审批人',
    reason: '客户签字接受本版本带此缺陷发布', runId: 'r1', at })
  assert.equal(waiver.priority, 'P0')
  assert.ok(ledger.history.some((h) => h.action === 'waiver' && h.operator === '发布审批人' && h.reason))
  const quality = buildQualityInput({ qualityDir, ledger })
  assert.deepEqual(quality.defects.waivedP0, [defect.defectId])
  assert.deepEqual(quality.defects.unresolvedP0, []) // 已豁免的不再计入未豁免阻断
  const outcome = gateWith(quality)
  assert.equal(hasBlock(outcome, /P0 缺陷.*阻止发布/), false)
  assert.ok(outcome.warns.some((w) => /P0 豁免 1 条（必须有理由与审批记录）/.test(w)))
  assert.equal(unresolvedDefects(ledger, { priority: 'P0' }).length, 1)
})

test('C-12 发布报告落到 5 份产物，且能回溯到原始需求与测试证据', () => {
  const { ledger } = freshLedger('c12')
  const { defect } = openDefect({ ledger, cluster: clusterOf(FP_A), failures: [failureOf(FP_A)],
    role: 'QA-值班', note: '确认产品缺陷', at })
  transitionDefect({ ledger, defectId: defect.defectId, to: 'TRIAGED', role: 'QA-值班', note: '分类完成', at })
  const runs = [{ runId: 'r1', results: { cases: { 'AI-001': { result: 'FAIL' } } },
    manifest: { requirementVersion: '1.8.1', regressionPlanId: '', approvalRevision: 1,
      linkage: { planSelectedMatchesExecutionSet: true } } }]
  const runChecks = [{ runId: 'r1', evidenceComplete: true, ok: true }]
  const triage = { runIds: ['r1'], failures: [failureOf(FP_A)], clusters: [clusterOf(FP_A)],
    flakyCases: [{ caseId: 'AI-001', flaky: false, runCount: 1, sequence: ['r1:FAIL'], reason: '未达门槛' }] }
  const outDir = path.join(temp, 'c12-report')
  const { report, files } = writeQualityArtifacts({ qualityDir: outDir, ledger, writeLedger: true,
    triage, runs, runChecks, models: [{ id: 'AI-001', module: 'AI助手' }] })
  for (const [key, file] of Object.entries(files)) assert.equal(fs.existsSync(file), true, `缺少产物 ${key}: ${file}`)
  assert.equal(report.traceability.length, 1)
  const chain = report.traceability[0]
  assert.deepEqual(chain.requirementIds, ['REQ-181-311-01'])
  assert.deepEqual(chain.ruleIds, ['RULE-SORT'])
  assert.deepEqual(chain.caseIds, ['AI-001'])
  assert.deepEqual(chain.assertionIds, ['E1'])
  assert.deepEqual(chain.evidenceIds, ['EVID-1'])
  assert.match(chain.chain, /需求 REQ-181-311-01.*规则 RULE-SORT.*断言 E1.*证据 EVID-1/)
  const markdown = fs.readFileSync(files.markdown, 'utf8')
  assert.match(markdown, /REQ-181-311-01/)
  assert.match(markdown, /EVID-1/)
  assert.match(markdown, /本报告只整理事实，不替代/)
  assert.equal(report.byRequirement[0].requirementId, 'REQ-181-311-01')
  assert.equal(report.byModule[0].module, 'AI助手')
  assert.equal(report.byRun[0].evidenceComplete, true)
  // 缺陷仍是 TRIAGED（未关闭）且优先级 P1 → 未解决 P1 使风险等级为 MEDIUM，而非静默显示 LOW
  assert.equal(report.riskTrend[0].riskLevel, 'MEDIUM')
  assert.equal(fs.existsSync(path.join(outDir, 'quality-trends.json')), true)
  assert.equal(fs.existsSync(path.join(outDir, 'defect-history.json')), true)
})

// ---------------- 补充：指标口径与门禁旧行为 ----------------

test('C-13 12 项质量指标都有真实分母、缺测为 null，且带可复算依据', () => {
  const empty = qualityTrends({})
  assert.equal(empty.metrics.length, 12)
  const keys = empty.metrics.map((m) => m.key)
  for (const key of ['failureTriageCoverage', 'failureClassificationAccuracy', 'duplicateDefectPrecision',
    'duplicateDefectRecall', 'flakyRate', 'confirmedDefectRate', 'defectReopenRate', 'meanTimeToResolve',
    'defectVerificationCoverage', 'releaseEvidenceCompleteness', 'unresolvedP0Count', 'unresolvedP1Count']) {
    assert.ok(keys.includes(key), `缺少指标 ${key}`)
  }
  for (const metric of empty.metrics) {
    assert.ok(metric.formula && metric.recompute && metric.missingPolicy, `${metric.key} 缺口径说明`)
    if (metric.denominator !== null) assert.equal(metric.value, null, `${metric.key} 分母为 0 应为 null`)
  }
  const triage = { failures: [{ classification: 'PRODUCT', duplicate: true, failureFingerprint: FP_A,
    relatedDefectIds: ['DEF-1'], humanDecision: { status: 'pending' } }], clusters: [], flakyCases: [],
    runIds: ['r1'] }
  const ledger = { defects: [{ defectId: 'DEF-1', failureFingerprint: FP_A, status: 'CONFIRMED',
    priority: 'P0', createdAt: at, history: [{ at, to: 'CLOSED' }], verificationRuns: [] }],
    history: [{ at, defectId: 'DEF-1', to: 'CLOSED' }] }
  const filled = qualityTrends({ triage, ledger, runChecks: [{ runId: 'r1', evidenceComplete: true }],
    runs: [{ runId: 'r1', results: { cases: { 'AI-001': { result: 'FAIL' } } } }] })
  const byKey = Object.fromEntries(filled.metrics.map((m) => [m.key, m]))
  assert.equal(byKey.failureTriageCoverage.value, 1)
  assert.equal(byKey.releaseEvidenceCompleteness.value, 1)
  assert.equal(byKey.unresolvedP0Count.value, 1)
  assert.equal(byKey.duplicateDefectPrecision.value, 1)
  assert.equal(byKey.flakyRate.denominator, 1)
  assert.equal(byKey.meanTimeToResolve.value, 0)
})

test('C-14 quality 缺省为空时旧门禁行为逐字不变；修复验证失败也阻断发布', () => {
  assert.equal(gateWith({}).verdict, 'PASS')
  assert.equal(gateWith({}).blocks.length, 0)
  const failed = gateWith({ verification: { failed: ['DEF-1'], pending: [] },
    rules: { FAIL: 2, GAP: 1, pendingConfirm: 1, acceptedGaps: 1 } })
  assert.ok(hasBlock(failed, /缺陷修复验证失败（应重新打开）：DEF-1/))
  assert.ok(hasBlock(failed, /规则级结论存在 FAIL 2 条/))
  assert.ok(failed.warns.some((w) => /人工接受缺口只加标记/.test(w)))
  assert.ok(failed.warns.some((w) => /规则级结论存在待确认/.test(w)))
})
