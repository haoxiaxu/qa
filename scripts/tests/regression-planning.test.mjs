/**
 * PR 5C 验收：风险驱动的回归编排。
 *
 * 覆盖 C1 的十条选择规则、C2 风险分级、C3 范围决策、C4 计划审核、
 * C5 计划与结果关联、C6 七个指标，以及 5C 的十个验收场景。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { readVersion } from '../workflow/requirement-versions.mjs'
import { detectChanges } from '../workflow/change-detection.mjs'
import { buildImpactGraph } from '../workflow/impact-graph.mjs'
import { evaluateAssets } from '../workflow/asset-governance.mjs'
import {
  buildRegressionPlan, buildPlanReport, writeRegressionArtifacts, reviewRegressionPlan,
  loadRegressionPlan, assertPlanExecutable, planExecutionCases, recordRegressionRun,
  regressionMetrics
} from '../workflow/regression-planner.mjs'
import { resolvePython } from '../lib/python.mjs'
import { parseArgs } from '../workflow/cli.mjs'
import { buildFixture } from './governance-fixtures.mjs'

const ROOT = path.resolve('.')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'reg5c-'))
process.env.QA_GOVERNANCE_ROOT = path.join(temp, 'governance')

const fixture = buildFixture(process.env.QA_GOVERNANCE_ROOT)
const from = readVersion('1.8.1'), to = readVersion('1.9.0')
const manifest = detectChanges({ from, to })
const graph = buildImpactGraph({ snapshot: to, plan: fixture.plan, cases: fixture.cases,
  coverageMap: fixture.coverageMap, gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })
const oldCase = { id: 'AI-900', title: '活动报名批量导入', reqs: ['REQ-181-321-09'], tier: 'ui', prio: 'P2',
  steps: [{ id: 'S1', action: 'open.detail' }],
  expected: [{ id: 'E1', check: { ref: 'dialog.root', pred: 'visible' } }], assert: { type: 'ui.expect' } }
const store = evaluateAssets({ snapshot: to, graph, cases: fixture.cases, scenarios: fixture.plan.scenarios,
  catalog: fixture.catalog, changeManifest: manifest, gaps: fixture.gaps, previousCases: [oldCase] })

const changeOf = (type, requirementId) => manifest.changes.find((change) => change.type === type
  && (change.requirementId === requirementId || change.newRequirementId === requirementId))

/**
 * 把全部资产置为 ACTIVE 的 store：模拟「已完成人工复核」之后的状态。
 *
 * 为什么需要它：WP5 统一了 NEEDS_REVIEW 的执行资格（只有 ACTIVE 能进回归集），
 * 而夹具里 12 条用例有 7 条是 NEEDS_REVIEW。C1-2/3/6/8 这些用例本来要验证的是
 * 「公共能力变化如何扩大范围」，如果继续用真实 store，选不中用例的原因是资格不足，
 * 而不是范围逻辑错了，两件事会互相掩盖。分开测：
 *   - 范围/选择逻辑 → activeStore()
 *   - 执行资格与覆盖缺口 → 真实 store（见 C1-11）
 */
function activeStore() {
  const cloned = structuredClone(store)
  for (const asset of Object.values(cloned.assets)) {
    if (asset.status !== 'ACTIVE') { asset.status = 'ACTIVE'; asset.reason = '测试夹具：视为已人工复核' }
  }
  cloned.counts = { ACTIVE: Object.keys(cloned.assets).length }
  return cloned
}
const reviewed = activeStore()

function manifestOf(changes, suffix = '') {
  return { ...manifest, changeId: `${manifest.changeId}${suffix ? `-${suffix}` : ''}`, changes }
}

function planFor(changes, { suffix = '', sharedChanges = {}, graphValue = graph, previousCases = [oldCase],
  cases = fixture.cases, storeValue = store } = {}) {
  return buildRegressionPlan({ changeManifest: manifestOf(changes, suffix), graph: graphValue, assetStore: storeValue,
    cases, previousCases, sharedChanges, task: { id: 'task-fixture', tableHash: 'table-hash', version: '1.9.0' } })
}

function sign(workbook, planId, decision, opinion = '') {
  const p = resolvePython()
  const r = spawnSync(p.cmd, [...p.pre, 'scripts/tests/governance-fixture.py', 'sign', workbook, 'plan',
    JSON.stringify({ [planId]: { decision, opinion } })],
  { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  assert.equal(r.status, 0, r.stderr)
}

test('C1-1 单条规则修改：只选对应用例，局部回归', () => {
  // 用已复核（全 ACTIVE）的 store：本条要验证的是「局部回归只选受影响用例」。
  const plan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], { suffix: 'single', storeValue: reviewed })
  assert.equal(plan.scope, 'TARGETED')
  assert.deepEqual(plan.selectedCaseIds, ['AI-002'])
  assert.ok(plan.excludedCaseIds.includes('AI-001'))
  assert.match(plan.exclusionReasons['AI-001'], /未受本次变更影响/)
  assert.ok(plan.selection['AI-002'].some((reason) => /受影响用例/.test(reason)))
  assert.ok(plan.changes[0].rulesApplied.some((rule) => rule.code === 'MODIFIED_SCENARIO'))
  assert.deepEqual(plan.coverageGaps, [], '资产全部 ACTIVE 时不应产生覆盖缺口')
})

test('C1-11 NEEDS_REVIEW 不具备执行资格：受影响也不得静默执行，且必须记为覆盖缺口', () => {
  // WP5 统一 PR5B / PR5C 口径：asset-governance.regressionEligible() 只认 ACTIVE，
  // 这里也必须只认 ACTIVE。AI-002 是本次变更唯一受影响的用例，但它处于 NEEDS_REVIEW
  // （理由「用例依赖的规则需要复核，预期结果可能已失效」）——旧行为会直接选中并执行，
  // 拿一条预期可能已失效的用例判 FAIL，既不是产品缺陷也不是有效回归。
  const plan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], { suffix: 'needsreview' })
  assert.deepEqual(plan.selectedCaseIds, [], 'NEEDS_REVIEW 用例不得被选中执行')
  assert.ok(plan.pendingReviewCaseIds.includes('AI-002'), '必须让人看见它卡在复核')
  assert.ok(plan.excludedCaseIds.includes('AI-002'))
  assert.match(plan.exclusionReasons['AI-002'], /NEEDS_REVIEW/)
  assert.match(plan.exclusionReasons['AI-002'], /复核/, '排除原因必须写清怎么才能恢复资格')
  // 覆盖缺口必须显式记账：受影响却跑不了，不等于「没有影响」。
  const gap = plan.coverageGaps.find((item) => item.caseId === 'AI-002')
  assert.ok(gap, '受影响但不可执行的用例必须进入 coverageGaps')
  assert.equal(gap.status, 'NEEDS_REVIEW')
  assert.equal(plan.counts.coverageGaps, plan.coverageGaps.length)
  // 复核通过后（资产转 ACTIVE）同一条变更就能正常选中，证明这不是永久排除。
  const after = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], { suffix: 'needsreview-done', storeValue: reviewed })
  assert.deepEqual(after.selectedCaseIds, ['AI-002'])
  assert.deepEqual(after.coverageGaps, [])
  // 其它非 ACTIVE 状态同样不得进入正式执行。
  for (const status of ['OBSOLETE', 'DUPLICATE', 'BLOCKED', 'UNMAPPED']) {
    const mutated = structuredClone(store)
    mutated.assets['testCase:AI-003'].status = status
    const p = buildRegressionPlan({ changeManifest: manifestOf([changeOf('MODIFIED', 'REQ-181-321-02')], `s-${status}`),
      graph, assetStore: mutated, cases: fixture.cases, previousCases: [oldCase],
      sharedChanges: { refs: [{ id: 'dialog.root' }] },
      task: { id: 'task-fixture', tableHash: 'table-hash', version: '1.9.0' } })
    assert.ok(!p.selectedCaseIds.includes('AI-003'), `${status} 用例不得被选中`)
    assert.match(p.exclusionReasons['AI-003'] || '', new RegExp(status))
  }
})

test('C1-8 共享 Action / Ref 修改：选择全部引用该能力的用例', () => {
  const actionPlan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], {
    suffix: 'action', sharedChanges: { actions: [{ id: 'click.cancel' }] }, storeValue: reviewed })
  assert.equal(actionPlan.scope, 'EXPANDED')
  assert.ok(actionPlan.selectedCaseIds.includes('AI-002'))
  assert.ok(actionPlan.selectedCaseIds.length > 5)
  const refPlan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], {
    suffix: 'ref', sharedChanges: { refs: [{ id: 'dialog.root' }] }, storeValue: reviewed })
  assert.ok(refPlan.selectedCaseIds.includes('AI-002'))
  assert.ok(refPlan.selectedCaseIds.includes('AI-004'))
  assert.ok(!refPlan.sharedChanges[0].affected.includes('AI-001'), 'dialog.message 用例不应被 dialog.root 变更选中')
})

test('C1-2/3 公共 Page Object 与 Oracle 修改：自动扩大范围，选中全部引用用例', () => {
  const pagePlan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], {
    suffix: 'page', sharedChanges: { pageObjects: [{ id: 'IntentDialog' }] }, storeValue: reviewed })
  assert.equal(pagePlan.scope, 'EXPANDED')
  assert.ok(pagePlan.selectedCaseIds.length >= 10)
  assert.ok(pagePlan.sharedChanges[0].selected.includes('AI-004'))
  const oraclePlan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], {
    suffix: 'oracle', sharedChanges: { oracles: [{ id: 'ui.expect' }] }, storeValue: reviewed })
  assert.equal(oraclePlan.scope, 'EXPANDED')
  assert.equal(oraclePlan.selectedCaseIds.length, 12)
  assert.deepEqual(oraclePlan.assertionReviewCaseIds, oraclePlan.selectedCaseIds)
})

test('C1-6 公共等待函数修改：依赖用例必须全部回归', () => {
  const plan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], {
    suffix: 'wait', sharedChanges: { waitFunctions: [{ id: 'wait.response', caseIds: ['AI-003', 'AI-004'] }] },
    storeValue: reviewed })
  assert.equal(plan.scope, 'EXPANDED')
  assert.ok(plan.selectedCaseIds.includes('AI-003'))
  assert.ok(plan.selectedCaseIds.includes('AI-004'))
  // 公共能力影响面未知时必须判不完整并扩大，而不是「没影响」。
  // PR 5D 后：等待函数没有逐用例映射时按全部 UI 用例保守扩大，不再只选 0 条。
  const unknown = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], {
    suffix: 'wait-unknown', sharedChanges: { waitFunctions: [{ id: 'wait.unknown' }] }, storeValue: reviewed })
  assert.equal(unknown.incomplete, true)
  assert.match(unknown.incompleteReasons.join('；'), /影响面无法确定|保守扩大/)
  const uiIds = fixture.cases.filter((item) => item.tier === 'ui').map((item) => item.id)
  for (const id of uiIds) assert.ok(unknown.selectedCaseIds.includes(id), `等待函数影响面未覆盖 ${id}`)
})

test('C2/C3 权限规则修改：单条用例也必须 P0 与全量回归', () => {
  const base = changeOf('MODIFIED', 'REQ-181-321-02')
  const permission = { ...base, changeId: `${base.changeId}-PERMISSION`, requirementPriority: '高',
    newText: `${base.newText} 仅数据权限管理员可见。` }
  const plan = planFor([permission], { suffix: 'permission' })
  assert.equal(plan.risk.level, 'P0')
  assert.equal(plan.scope, 'FULL')
  assert.match(plan.risk.basis.join('；'), /权限/)
  // 风险不是按受影响用例数量算的：这里只有一条受影响用例。
  assert.equal(plan.changes[0].impactedCaseIds.length, 1)
})

test('C1-9 多模态证据变化：选中依赖该证据的规则及其用例', () => {
  const plan = planFor([changeOf('EVIDENCE_CHANGED', 'REQ-181-321-10')], { suffix: 'evidence', storeValue: reviewed })
  assert.deepEqual(plan.selectedCaseIds, ['AI-009'])
  assert.ok(plan.changes[0].rulesApplied.some((rule) => rule.code === 'EVIDENCE'))
})

test('C1-7 需求删除：旧用例标记废弃，不得进入回归集', () => {
  const plan = planFor([changeOf('DELETED', 'REQ-181-321-09')], { suffix: 'deleted' })
  assert.deepEqual(plan.selectedCaseIds, [])
  assert.ok(plan.excludedCaseIds.includes('AI-900'))
  assert.match(plan.exclusionReasons['AI-900'], /已删除，用例应废弃/)
  assert.equal(plan.incomplete, false)
})

test('C1-10 影响关系断裂：禁止缩小范围，必须扩大并写明原因', () => {
  const brokenCases = fixture.cases.map((testCase) => testCase.id === 'AI-003'
    ? { ...testCase, expected: [...testCase.expected, { id: 'E9', check: { ref: 'dialog.removed', pred: 'visible' } }] }
    : testCase)
  const brokenGraph = buildImpactGraph({ snapshot: to, plan: fixture.plan, cases: brokenCases,
    coverageMap: fixture.coverageMap, gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })
  const brokenStore = evaluateAssets({ snapshot: to, graph: brokenGraph, cases: brokenCases,
    scenarios: fixture.plan.scenarios, catalog: fixture.catalog, changeManifest: manifest, gaps: fixture.gaps,
    previousCases: [oldCase] })
  const plan = buildRegressionPlan({ changeManifest: manifestOf([changeOf('MODIFIED', 'REQ-181-321-02')], 'broken'),
    graph: brokenGraph, assetStore: brokenStore, cases: brokenCases, previousCases: [oldCase],
    task: { id: 'task-fixture', tableHash: 'table-hash', version: '1.9.0' } })
  assert.equal(plan.incomplete, true)
  assert.notEqual(plan.scope, 'TARGETED')
  assert.match(plan.incompleteReasons.join('；'), /断裂|没有断言|无法定位/)
  assert.ok(plan.selectedCaseIds.length > 1)
})

test('C4/C5 计划审核：拒绝不能执行；批准必须说明待复核断言；结果差异必须报告', () => {
  // 审批流本身与资产资格无关，用已复核 store 让计划里确实有一条选中用例。
  const plan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], { suffix: 'approve', storeValue: reviewed })
  const written = writeRegressionArtifacts({ plan, report: buildPlanReport(plan) })
  assert.ok(fs.existsSync(written.workbook))
  // 拒绝：整体不可执行。
  sign(written.workbook, plan.planId, '拒绝', '范围不足，需补公共页面')
  const rejected = reviewRegressionPlan({ planId: plan.planId, role: 'QA-值班', note: '初审' })
  assert.equal(rejected.status, 'rejected')
  assert.throws(() => assertPlanExecutable(loadRegressionPlan(plan.planId)), /未批准/)
  // 批准：本计划没有待复核用例、也没有覆盖缺口，写不写整体意见都能批。
  sign(written.workbook, plan.planId, '批准', '范围核对无误')
  const approved = reviewRegressionPlan({ planId: plan.planId, role: 'QA-值班', note: '范围已核对，先局部回归' })
  assert.equal(approved.plan.approval.status, 'approved')
  assert.deepEqual(planExecutionCases(loadRegressionPlan(plan.planId)).caseIds, ['AI-002'])
  // 用例表变化后审批失效：不能拿旧计划跑新表。
  assert.throws(() => assertPlanExecutable(loadRegressionPlan(plan.planId),
    { task: { version: '1.9.0', approval: { tableHash: 'changed-table' } } }), /用例表发生变化/)
  // 审批后改选中范围 → 审批失效。
  const tampered = loadRegressionPlan(plan.planId)
  tampered.selectedCaseIds = ['AI-002', 'AI-003']
  assert.throws(() => assertPlanExecutable(tampered), /审批后被修改/)
  // 执行结果与计划范围不一致：多跑、跑了被排除的、少跑都要记录。
  const planOnDisk = loadRegressionPlan(plan.planId)
  const mismatch = recordRegressionRun({ planId: plan.planId, runId: 'run-1', traceability: 'runs/run-1/traceability.json',
    results: { cases: { 'AI-002': { result: 'PASS' }, 'AI-003': { result: 'PASS' }, 'AI-900': { result: 'PASS' } } } })
  assert.deepEqual(mismatch.selectedCaseIds, planOnDisk.selectedCaseIds)
  // 计划外执行全部按「执行了被排除的用例」报告：AI-003 未被本次变更影响，AI-900 已废弃。
  assert.deepEqual(mismatch.unexpectedCaseIds, [])
  assert.deepEqual([...mismatch.excludedButExecuted].sort(), ['AI-003', 'AI-900'])
  assert.deepEqual(mismatch.notRunCaseIds, [])
  assert.equal(mismatch.approvalRevision, planOnDisk.approval.revision)
  assert.equal(mismatch.counts.PASS, 3)
  // 少跑：未执行用例记 NOT_RUN，不计 PASS。
  const empty = recordRegressionRun({ planId: plan.planId, runId: 'run-2', results: { cases: {} } })
  assert.deepEqual(empty.notRunCaseIds, ['AI-002'])
  assert.equal(empty.counts.PASS, undefined)
})

test('C4-2 审批门禁：有待复核用例或覆盖缺口时，不写审批意见不得批准', () => {
  // 真实 store 下 AI-002 是 NEEDS_REVIEW：受影响却不可执行，本轮存在覆盖缺口。
  // 这种计划可以被批准（人有权决定这轮先不测它），但必须留下书面说明，
  // 不能一句话不说就把「受影响的需求没有回归」这件事默认过去。
  const plan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], { suffix: 'gate' })
  assert.ok(plan.pendingReviewCaseIds.includes('AI-002'))
  assert.ok(plan.coverageGaps.some((gap) => gap.caseId === 'AI-002'))
  const written = writeRegressionArtifacts({ plan, report: buildPlanReport(plan) })
  sign(written.workbook, plan.planId, '批准', '本轮先不跑待复核用例')
  assert.throws(() => reviewRegressionPlan({ planId: plan.planId, role: 'QA-值班' }),
    /待复核用例/, '有待复核用例时必须写审批意见')
  assert.throws(() => reviewRegressionPlan({ planId: plan.planId, role: 'QA-值班' }),
    /覆盖缺口/, '有覆盖缺口时必须写审批意见')
  const approved = reviewRegressionPlan({ planId: plan.planId, role: 'QA-值班',
    note: 'AI-002 预期结果待产品确认，本轮不执行，下一版复核后补测' })
  assert.equal(approved.plan.approval.status, 'approved')
  // 批准了也不代表 AI-002 能跑：执行清单里不能有它。
  assert.deepEqual(planExecutionCases(loadRegressionPlan(plan.planId)).caseIds, [])
  assert.ok(planExecutionCases(loadRegressionPlan(plan.planId)).pendingReviewCaseIds.includes('AI-002'))
  // 报告必须把缺口说出来，不能只在 JSON 里躺着。
  const report = buildPlanReport(plan)
  assert.ok(report.notes.some((note) => /覆盖缺口/.test(note)))
  assert.equal(report.summary.coverageGaps, plan.coverageGaps.length)
})

test('C4 执行入口：只允许 qa:continue 绑定回归计划，start/revise 不能绕过审批', () => {
  assert.throws(() => parseArgs(['start', '--doc', 'a.docx', '--regression', 'REG-1']), /start 只生成待审核用例/)
  assert.throws(() => parseArgs(['revise', '--task', 'T1', '--regression', 'REG-1']), /修订任务不能绑定回归计划/)
  assert.throws(() => parseArgs(['continue', '--regression', 'REG-1']), /请传 --task|需要同时传 --task/)
  const parsed = parseArgs(['continue', '--task', 'T1', '--regression', 'REG-1', '--approved'])
  assert.equal(parsed.regression, 'REG-1')
  assert.equal(parsed.task, 'T1')
})

test('C6 指标：七个指标有分母/公式，缺人工标注返回 null', () => {
  // 指标算的是「选中集合对不对」，需要一个确实选中了用例的计划。
  const plan = planFor([changeOf('MODIFIED', 'REQ-181-321-02')], { suffix: 'metrics', storeValue: reviewed })
  const metrics = regressionMetrics({ plan, groundTruth: ['AI-002'] })
  assert.deepEqual(metrics.map((metric) => metric.id).sort(), ['changeToTestTraceCompleteness',
    'impactedCaseCoverage', 'missedRegressionRate', 'regressionExecutionCoverage',
    'regressionSelectionPrecision', 'regressionSelectionRecall', 'unnecessaryRegressionRate'].sort())
  const byId = Object.fromEntries(metrics.map((metric) => [metric.id, metric]))
  assert.equal(byId.regressionSelectionPrecision.value, 1)
  assert.equal(byId.regressionSelectionRecall.value, 1)
  assert.equal(byId.impactedCaseCoverage.value, 1)
  assert.equal(byId.unnecessaryRegressionRate.value, 0)
  assert.equal(byId.missedRegressionRate.value, 0)
  assert.equal(byId.regressionExecutionCoverage.value, null)
  assert.equal(byId.changeToTestTraceCompleteness.value, 1)
  const blind = regressionMetrics({ plan })
  assert.equal(blind.find((metric) => metric.id === 'regressionSelectionPrecision').value, null)
  assert.match(blind.find((metric) => metric.id === 'regressionSelectionPrecision').missing, /groundTruth|人工确认/)
  assert.ok(metrics.every((metric) => metric.formula && Number.isFinite(metric.numerator)))
})
