/**
 * WP5 验收：需求版本基线完整性 + 首次全量基线回归计划 + 影响图诚实性。
 *
 * 为什么单独一个文件：PR5A/5B/5C 原来的单测都围绕「有变更清单」的场景，
 * 夹具也是按变更分析准备的。WP5 补的三块能力（快照完整性与业务基线完整性分开、
 * 基线模式出全量计划、影响图不许把「什么都没有」判成「追溯完整」）在旧夹具里
 * 没有对应的输入形状，混进 change-analysis / regression-planning 会让那些文件
 * 的意图变模糊。这里全部用夹具与临时治理目录，不写正式需求历史。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { readVersion, createVersion, verifyVersion, snapshotIntegrity, baselineCompleteness }
  from '../workflow/requirement-versions.mjs'
import { buildImpactGraph, scenarioIdOf } from '../workflow/impact-graph.mjs'
import { evaluateAssets } from '../workflow/asset-governance.mjs'
import { detectChanges } from '../workflow/change-detection.mjs'
import { buildBaselinePlan, baselinePlanIdOf, buildPlanReport, SELECTION_RULES,
  writeRegressionArtifacts, reviewRegressionPlan, loadRegressionPlan } from '../workflow/regression-planner.mjs'
import { resolvePython } from '../lib/python.mjs'
import { loadTaskAssets, casesSourceNote } from '../workflow/governance-load.mjs'
import { spawnSync } from 'node:child_process'
import { buildFixture, fixtureApproval } from './governance-fixtures.mjs'

const ROOT = path.resolve('.')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'wp5base-'))
process.env.QA_GOVERNANCE_ROOT = path.join(temp, 'governance')

const fixture = buildFixture(process.env.QA_GOVERNANCE_ROOT)
const to = readVersion('1.9.0')
const manifest = detectChanges({ from: readVersion('1.8.1'), to })
const graph = buildImpactGraph({ snapshot: to, plan: fixture.plan, cases: fixture.cases,
  coverageMap: fixture.coverageMap, gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })
const store = evaluateAssets({ snapshot: to, graph, cases: fixture.cases, scenarios: fixture.plan.scenarios,
  catalog: fixture.catalog, changeManifest: manifest, gaps: fixture.gaps })

/** 资产全部置为 ACTIVE：模拟人工已逐条复核完成，用于验证基线计划的正常路径。 */
const reviewedStore = (() => {
  const cloned = structuredClone(store)
  for (const asset of Object.values(cloned.assets)) {
    if (asset.status !== 'ACTIVE') { asset.status = 'ACTIVE'; asset.reason = '测试夹具：视为已人工复核' }
  }
  cloned.counts = { ACTIVE: Object.keys(cloned.assets).length }
  return cloned
})()

const BLOCKS = [
  { id: 'B0001', section: '3.1', text: '点击提交后，系统校验必填项并弹出结果提示。' },
  { id: 'B0002', section: '3.1', text: '结果提示中必须显示审核状态与审核人。' }
]
const REQS = [
  { id: 'REQ-200-31-01', section: '3.1', module: 'AI', text: BLOCKS[0].text, blockId: 'B0001', priority: '高' },
  { id: 'REQ-200-31-02', section: '3.1', module: 'AI', text: BLOCKS[1].text, blockId: 'B0002', priority: '中' }
]
const RULES = REQS.map((req, i) => ({
  id: `RULE-200-0${i + 1}`, requirementId: req.id, sourceBlock: req.blockId, sourceQuote: req.text,
  condition: '点击提交', expected: req.text, basis: '需求原文', status: 'confirmed'
}))
const EVIDENCE = [{ evidenceId: 'EVIDENCE-001', blockId: 'B0001', type: 'image', relationId: 'rId1',
  sourceFile: 'image1.png', status: 'analyzed', ocrText: ['结果提示'], visualDescription: '弹窗',
  confidence: 0.9, elements: ['结果提示'] }]

/** 完整基线：需求有原文块、规则已确认、图片证据已解析、任务已过人工审批。 */
createVersion({ version: '2.0.0', versionId: '2.0.0', documentFormat: 'txt', sourceDocumentHash: 'h-full',
  complete: true, taskId: 'task-full', taskState: 'APPROVED', ...fixtureApproval('2.0.0'),
  document: { blocks: BLOCKS }, index: { requirements: REQS },
  rules: { rules: RULES }, evidence: { items: EVIDENCE } }, { root: process.env.QA_GOVERNANCE_ROOT })

/** 半成品基线：正是 1.8.1 那份人工设计稿的形状——有需求，没规则、没证据、没过审批。 */
createVersion({ version: '2.1.0', versionId: '2.1.0', documentFormat: 'txt', sourceDocumentHash: 'h-half',
  complete: true, taskId: 'task-half', taskState: 'DESIGN_REVIEW',
  document: { blocks: BLOCKS }, index: { requirements: REQS },
  rules: { rules: [] }, evidence: { items: [] } }, { root: process.env.QA_GOVERNANCE_ROOT })

test('B1 快照完整性与业务基线完整性是两件事，不能互相掩盖', () => {
  const half = baselineCompleteness('2.1.0')
  // 文件都在、哈希都对：快照层面是完整的。
  assert.equal(half.snapshotComplete, true)
  assert.deepEqual(half.snapshotProblems, [])
  // 但业务层面完全不能当基线用。
  assert.equal(half.baselineComplete, false)
  const codes = half.gaps.map((gap) => gap.code)
  for (const code of ['NO_RULES', 'REQUIREMENTS_WITHOUT_RULES', 'NOT_HUMAN_APPROVED']) {
    assert.ok(codes.includes(code), `半成品基线应报出 ${code}，实际：${codes.join('、')}`)
  }
  // 这份夹具是纯文字文档（原文块没有图片引用），证据为空属于正常，不算缺口。
  // 带图片引用却没有证据的情况在 B2 里单独验证。
  assert.ok(!codes.includes('NO_EVIDENCE'), '纯文字文档不应报 NO_EVIDENCE')
  assert.ok(!codes.includes('REQUIREMENTS_WITHOUT_BLOCK'), '需求都带 blockId，不应报该项')
  assert.equal(half.counts.requirements, 2)
  assert.equal(half.counts.rules, 0)
  assert.equal(half.counts.evidence, 0)
  assert.equal(half.counts.taskState, 'DESIGN_REVIEW')
  // 每条缺口都必须能直接告诉人「缺什么、缺多少」，不能只给一个 false。
  for (const gap of half.gaps) {
    assert.ok(gap.message && gap.message.length > 4, `${gap.code} 缺少可读说明`)
    assert.ok(Number.isFinite(gap.count) && gap.count > 0, `${gap.code} 计数无效`)
  }

  const full = baselineCompleteness('2.0.0')
  assert.equal(full.snapshotComplete, true)
  assert.equal(full.baselineComplete, true)
  assert.deepEqual(full.gaps, [])
  assert.equal(full.counts.rulesConfirmed, 2)
  assert.equal(full.counts.evidenceAnalyzed, 1)
})

test('B2 纯文字文档没有图片时，证据为空不算缺口', () => {
  // 之前的判据是「evidence 为空就算 NO_EVIDENCE」，会把没有任何图片的需求文档
  // 永久判成不完整基线——那种文档本来就产不出图片证据，缺口永远补不上。
  createVersion({ version: '2.2.0', versionId: '2.2.0', documentFormat: 'txt', sourceDocumentHash: 'h-text',
    complete: true, taskId: 'task-text', taskState: 'APPROVED', ...fixtureApproval('2.2.0'),
    document: { blocks: BLOCKS }, index: { requirements: REQS },
    rules: { rules: RULES }, evidence: { items: [] } }, { root: process.env.QA_GOVERNANCE_ROOT })
  const textOnly = baselineCompleteness('2.2.0')
  assert.equal(textOnly.baselineComplete, true)
  assert.ok(!textOnly.gaps.some((gap) => gap.code === 'NO_EVIDENCE'))

  // 反过来：文档里带图片引用却没有证据，仍然是缺口。
  createVersion({ version: '2.3.0', versionId: '2.3.0', documentFormat: 'docx', sourceDocumentHash: 'h-img',
    complete: true, taskId: 'task-img', taskState: 'APPROVED', ...fixtureApproval('2.3.0'),
    document: { blocks: [{ ...BLOCKS[0], imageRefs: [{ relationId: 'rId1', name: 'image1.png' }] }, BLOCKS[1]] },
    index: { requirements: REQS }, rules: { rules: RULES }, evidence: { items: [] } },
    { root: process.env.QA_GOVERNANCE_ROOT })
  const withImages = baselineCompleteness('2.3.0')
  assert.ok(withImages.gaps.some((gap) => gap.code === 'NO_EVIDENCE'), '带图片引用却无证据必须报 NO_EVIDENCE')

  // 证据存在但没解析成功：依赖图片的规则只能停在待确认，同样是缺口。
  createVersion({ version: '2.4.0', versionId: '2.4.0', documentFormat: 'docx', sourceDocumentHash: 'h-unres',
    complete: true, taskId: 'task-unres', taskState: 'APPROVED', ...fixtureApproval('2.4.0'),
    document: { blocks: BLOCKS }, index: { requirements: REQS }, rules: { rules: RULES },
    evidence: { items: [{ ...EVIDENCE[0], status: 'unresolved', reason: '模型网关 429' }] } },
    { root: process.env.QA_GOVERNANCE_ROOT })
  const unresolved = baselineCompleteness('2.4.0')
  assert.equal(unresolved.baselineComplete, false)
  const gap = unresolved.gaps.find((item) => item.code === 'EVIDENCE_UNRESOLVED')
  assert.ok(gap, '未解析的图片证据必须报 EVIDENCE_UNRESOLVED')
  assert.equal(gap.count, 1)

  // 规则没确认（toConfirm / risk）也不能当基线依据。
  createVersion({ version: '2.5.0', versionId: '2.5.0', documentFormat: 'txt', sourceDocumentHash: 'h-unconf',
    complete: true, taskId: 'task-unconf', taskState: 'APPROVED', ...fixtureApproval('2.5.0'),
    document: { blocks: BLOCKS }, index: { requirements: REQS },
    rules: { rules: [{ ...RULES[0], status: 'toConfirm' }, RULES[1]] }, evidence: { items: [] } },
    { root: process.env.QA_GOVERNANCE_ROOT })
  const unconfirmed = baselineCompleteness('2.5.0')
  assert.equal(unconfirmed.baselineComplete, false)
  assert.equal(unconfirmed.counts.rulesConfirmed, 1)
  assert.ok(unconfirmed.gaps.some((item) => item.code === 'RULES_UNCONFIRMED' && item.count === 1))
})

test('B3 快照被手改：snapshotIntegrity 与 verifyVersion 判据一致', () => {
  const created = createVersion({ version: '2.6.0', versionId: '2.6.0+tamper', label: 'tamper',
    documentFormat: 'txt', sourceDocumentHash: 'h-tamper', complete: true, taskId: 'task-tamper',
    taskState: 'APPROVED', ...fixtureApproval('2.6.0'), document: { blocks: BLOCKS }, index: { requirements: REQS },
    rules: { rules: RULES }, evidence: { items: [] } }, { root: process.env.QA_GOVERNANCE_ROOT })
  const file = path.join(created.dir, 'index.json')
  const original = fs.readFileSync(file, 'utf8')
  const tampered = JSON.parse(original)
  tampered.requirements[0].text = '被偷偷改掉的需求正文'
  fs.writeFileSync(file, JSON.stringify(tampered))

  const integrity = snapshotIntegrity('2.6.0+tamper')
  assert.equal(integrity.complete, false)
  assert.ok(integrity.problems.some((problem) => /index\.json 被改动/.test(problem)))
  // 同一套判据：verifyVersion 必须抛，且错误消息与 integrity 的问题一致。
  assert.throws(() => verifyVersion('2.6.0+tamper'), /index\.json 被改动/)

  fs.writeFileSync(file, original)
  assert.equal(snapshotIntegrity('2.6.0+tamper').complete, true)
  assert.equal(verifyVersion('2.6.0+tamper'), true)

  // 缺文件也必须报出来，而不是当成空内容读过去。
  fs.rmSync(file)
  const missing = snapshotIntegrity('2.6.0+tamper')
  assert.equal(missing.complete, false)
  assert.ok(missing.problems.some((problem) => /index\.json 缺失/.test(problem)))
  assert.throws(() => verifyVersion('2.6.0+tamper'), /index\.json 缺失/)
  fs.writeFileSync(file, original)
})

test('B4 基线不完整时拒绝建立全量基线回归计划', () => {
  // 这是 WP5 的硬门禁：半成品基线上出「全量回归计划」，会让人误以为
  // 这批需求已经被完整回归过。宁可不出计划，也不出假计划。
  const halfCompleteness = baselineCompleteness('2.1.0')
  assert.equal(halfCompleteness.baselineComplete, false)
  assert.throws(() => buildBaselinePlan({ snapshot: to, graph, assetStore: reviewedStore,
    cases: fixture.cases, completeness: halfCompleteness }),
    /不是完整的正式基线/, '基线不完整必须拒绝建计划')
  // 拒绝时要把缺口逐条说出来，人得知道去补什么。
  assert.throws(() => buildBaselinePlan({ snapshot: to, graph, assetStore: reviewedStore,
    cases: fixture.cases, completeness: halfCompleteness }), /NO_RULES/)

  // 缺输入直接报错，不许静默造计划。
  assert.throws(() => buildBaselinePlan({ snapshot: to, assetStore: reviewedStore }), /impact-graph/)
  assert.throws(() => buildBaselinePlan({ graph, assetStore: reviewedStore }), /需求版本快照/)
  // 没有版本号的快照无法命名计划，也不能建。
  assert.throws(() => buildBaselinePlan({ snapshot: { index: { requirements: [] } }, graph,
    assetStore: reviewedStore }), /需求版本号/)
})

test('B5 基线计划：范围 FULL、风险 P0、只选 ACTIVE、不伪造变更编号', () => {
  const plan = buildBaselinePlan({ snapshot: to, graph, assetStore: reviewedStore, cases: fixture.cases,
    task: { id: 'task-baseline', tableHash: 'table-hash', version: '1.9.0' },
    completeness: baselineCompleteness('2.0.0') })

  assert.equal(plan.mode, 'baseline')
  assert.equal(plan.scope, 'FULL')
  assert.equal(plan.risk.level, 'P0')
  assert.match(plan.risk.basis.join('；'), /没有历史版本可比/)
  // 首次基线没有真实变更，就不许有变更编号——凭空编一个 CHG 等于伪造需求历史。
  assert.equal(plan.changeId, '')
  assert.deepEqual(plan.changes, [])
  assert.deepEqual(plan.selectionRules, ['BASELINE_FULL'])
  assert.equal(plan.planId, baselinePlanIdOf(plan.baselineVersionId))

  // 全部 ACTIVE 用例都进计划，每条都有选择原因。
  assert.equal(plan.selectedCaseIds.length, fixture.cases.length)
  for (const caseId of plan.selectedCaseIds) {
    assert.ok(plan.selection[caseId]?.length, `${caseId} 缺少选择原因`)
    assert.deepEqual(plan.selection[caseId], [SELECTION_RULES.BASELINE_FULL],
      `${caseId} 的选中依据必须只有 BASELINE_FULL，不得混入任何增量推断`)
  }
  assert.deepEqual(plan.excludedCaseIds, [])
  assert.deepEqual(plan.pendingReviewCaseIds, [])
  // 基线计划记下完整性快照，事后能查这份计划建立在什么样的基线上。
  assert.equal(plan.baseline.completeness.baselineComplete, true)
  assert.equal(plan.baseline.versionId, plan.baselineVersionId)
})

test('B6 基线计划同样受执行资格约束：NEEDS_REVIEW 排除且记为覆盖缺口', () => {
  const plan = buildBaselinePlan({ snapshot: to, graph, assetStore: store, cases: fixture.cases,
    task: { id: 'task-baseline-nr', tableHash: 'table-hash', version: '1.9.0' },
    completeness: baselineCompleteness('2.0.0') })

  const activeIds = fixture.cases.filter((item) => store.assets[`testCase:${item.id}`]?.status === 'ACTIVE')
    .map((item) => item.id).sort()
  const reviewIds = fixture.cases.filter((item) => store.assets[`testCase:${item.id}`]?.status === 'NEEDS_REVIEW')
    .map((item) => item.id).sort()
  assert.ok(activeIds.length && reviewIds.length, '夹具必须同时有 ACTIVE 与 NEEDS_REVIEW 用例，否则本条测不到东西')

  assert.deepEqual(plan.selectedCaseIds, activeIds, '基线计划只能选 ACTIVE 用例')
  assert.deepEqual(plan.pendingReviewCaseIds, reviewIds)
  for (const caseId of reviewIds) {
    assert.ok(plan.excludedCaseIds.includes(caseId))
    assert.match(plan.exclusionReasons[caseId], /NEEDS_REVIEW/)
    assert.match(plan.exclusionReasons[caseId], /复核/, '排除原因必须写清恢复资格的路径')
    assert.ok(plan.coverageGaps.some((gap) => gap.caseId === caseId && gap.status === 'NEEDS_REVIEW'),
      `${caseId} 必须进入覆盖缺口`)
  }
  assert.equal(plan.counts.coverageGaps, plan.coverageGaps.length)
  assert.ok(plan.counts.coverageGaps >= reviewIds.length)
})

test('B7 没有测试覆盖的需求必须进缺口清单，不能悄悄消失', () => {
  // 只让一条用例覆盖一条需求，剩下的需求应当被如实报为「无测试覆盖」。
  const oneCase = [{ id: 'AI-COVER-1', title: '只覆盖一条需求', reqs: [REQS[0].id], tier: 'ui', prio: 'P1',
    steps: [{ id: 'S1', action: 'open.detail' }],
    expected: [{ id: 'E1', check: { ref: 'dialog.root', pred: 'visible' } }], assert: { type: 'ui.expect' } }]
  const smallStore = { assets: { 'testCase:AI-COVER-1': { status: 'ACTIVE', reason: '夹具' } }, counts: { ACTIVE: 1 } }
  const snapshot = readVersion('2.0.0')
  const plan = buildBaselinePlan({ snapshot, graph: { nodes: [], edges: [], broken: [] },
    assetStore: smallStore, cases: oneCase, completeness: baselineCompleteness('2.0.0') })

  assert.deepEqual(plan.selectedCaseIds, ['AI-COVER-1'])
  assert.equal(plan.counts.requirements, 2)
  assert.equal(plan.counts.uncoveredRequirements, 1)
  assert.deepEqual(plan.uncoveredRequirements.map((item) => item.requirementId), [REQS[1].id])
  assert.ok(plan.uncoveredRequirements[0].text, '缺口需求必须带原文，人才看得懂是哪一条')

  // 选中但断言不可机器校验的用例，也是一种缺口：结果只能人工判读。
  const noAssert = [{ ...oneCase[0], id: 'AI-NOASSERT', assert: {} }]
  const planNoAssert = buildBaselinePlan({ snapshot, graph: { nodes: [], edges: [], broken: [] },
    assetStore: { assets: { 'testCase:AI-NOASSERT': { status: 'ACTIVE', reason: '夹具' } }, counts: { ACTIVE: 1 } },
    cases: noAssert, completeness: baselineCompleteness('2.0.0') })
  assert.ok(planNoAssert.coverageGaps.some((gap) => gap.caseId === 'AI-NOASSERT' && /人工判读/.test(gap.reason)))
})

test('B8 基线审批表：一行可签，且不出现伪造的 CHG 编号', () => {
  const plan = buildBaselinePlan({ snapshot: to, graph, assetStore: store, cases: fixture.cases,
    task: { id: 'task-baseline-report', tableHash: 'table-hash', version: '1.9.0' },
    completeness: baselineCompleteness('2.0.0') })
  const report = buildPlanReport(plan)

  assert.equal(report.rows.length, 1, '基线计划只有一行审批结论')
  const row = report.rows[0]
  assert.equal(row.变更编号, `BASELINE-${plan.baselineVersionId}`)
  assert.ok(!/CHG/.test(row.变更编号), '基线计划不得伪造 CHG 变更编号')
  assert.equal(row.计划编号, plan.planId)
  assert.equal(row.人工审核结论, '', '审批结论必须留给人填，不能预置')
  assert.equal(Number(row.预计执行数量), plan.selectedCaseIds.length)
  assert.ok(Number.isFinite(Number(row.预计执行数量)))

  // 明细行要把覆盖缺口和无覆盖需求都摊开，审批人不能只看一个总数。
  assert.ok(report.detailRows.length >= plan.coverageGaps.length + plan.uncoveredRequirements.length)
  assert.equal(report.summary.coverageGaps, plan.coverageGaps.length)
  assert.equal(report.summary.uncoveredRequirements, plan.counts.uncoveredRequirements)
  assert.equal(report.summary.pendingReview, plan.pendingReviewCaseIds.length)
  assert.ok(report.notes.some((note) => /首次全量基线回归/.test(note)))
  assert.ok(report.notes.some((note) => /覆盖缺口/.test(note)), '有缺口时 notes 必须说出来')
  assert.ok(report.notes.some((note) => /不是执行入口/.test(note)), '必须写明本表不是执行入口')
})

/** 在审批表上代填人工结论：和 regression-planning.test.mjs 用同一套夹具脚本。 */
function sign(workbook, planId, decision, opinion = '') {
  const p = resolvePython()
  const r = spawnSync(p.cmd, [...p.pre, 'scripts/tests/governance-fixture.py', 'sign', workbook, 'plan',
    JSON.stringify({ [planId]: { decision, opinion } })],
  { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  assert.equal(r.status, 0, r.stderr)
}

test('B9 基线计划落盘后仍走同一套审批与执行门禁', () => {
  const plan = buildBaselinePlan({ snapshot: to, graph, assetStore: store, cases: fixture.cases,
    task: { id: 'task-baseline-approve', tableHash: 'table-hash', version: '1.9.0' },
    completeness: baselineCompleteness('2.0.0') })
  const written = writeRegressionArtifacts({ plan, report: buildPlanReport(plan) })
  assert.ok(fs.existsSync(written.workbook), '基线计划必须生成可签的审批表')
  assert.ok(fs.existsSync(path.join(written.dir, 'regression-plan.json')))

  const loaded = loadRegressionPlan(plan.planId)
  assert.equal(loaded.mode, 'baseline')
  assert.equal(loaded.planId, plan.planId)

  // 生成的 Markdown 必须让人一眼看出这是基线模式，且不含伪造的变更编号。
  const markdown = fs.readFileSync(path.join(written.dir, 'regression-plan.md'), 'utf8')
  assert.match(markdown, /首次全量基线回归/)
  assert.match(markdown, new RegExp(plan.planId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.ok(!/CHG-/.test(markdown), 'Markdown 里不得出现伪造的 CHG 变更编号')
  assert.match(markdown, /本轮覆盖缺口/, '有覆盖缺口时 Markdown 必须单列一节')

  // 没签字不能审；签了字但有覆盖缺口时，不写审批意见也不能批。
  assert.throws(() => reviewRegressionPlan({ planId: plan.planId, role: 'QA-负责人' }), /没有可读取的审批行/)
  sign(written.workbook, plan.planId, '批准', '')
  assert.throws(() => reviewRegressionPlan({ planId: plan.planId, role: 'QA-负责人' }), /待复核用例/)
  assert.throws(() => reviewRegressionPlan({ planId: plan.planId, role: 'QA-负责人' }), /覆盖缺口/)
  // 基线模式不因为是「首次全量」就免审：留下书面说明之后才能批。
  const approved = reviewRegressionPlan({ planId: plan.planId, role: 'QA-负责人',
    note: '本轮先跑 ACTIVE 用例，待复核用例下周复核后补测' })
  assert.equal(approved.status, 'approved')
  assert.equal(loadRegressionPlan(plan.planId).approval.status, 'approved')
  assert.equal(loadRegressionPlan(plan.planId).approval.revision, 1)

  // 拒绝路径同样生效：基线计划也能被打回，不能只允许批准。
  sign(written.workbook, plan.planId, '拒绝', '需求基线还没过人工审核，不能开跑')
  const rejected = reviewRegressionPlan({ planId: plan.planId, role: 'QA-负责人', note: '打回' })
  assert.equal(rejected.status, 'rejected')
  assert.equal(loadRegressionPlan(plan.planId).approval.status, 'rejected')
})

test('B10 计划编号：版本标签里的 + 必须落盘成 -', () => {
  // Windows 文件名不允许 +，带修订标签的版本号（1.8.1+rev2）直接当目录名会写盘失败。
  assert.equal(baselinePlanIdOf('1.8.1'), 'REG-BASELINE-1.8.1')
  assert.equal(baselinePlanIdOf('1.8.1+rev2'), 'REG-BASELINE-1.8.1-rev2')
  assert.ok(!baselinePlanIdOf('1.8.1+rev2').includes('+'))
  // 同一版本号必须得到同一编号：基线计划可重复生成、可覆盖更新，不能每次都换新号。
  assert.equal(baselinePlanIdOf('1.8.1+rev2'), baselinePlanIdOf('1.8.1+rev2'))
})

test('B12 用例集加载：可执行清单优先，设计稿差集必须显式暴露', () => {
  // P4：治理与回归计划原先优先读 models.json（设计稿全集），而引擎执行的是
  // task.approval.models。reset181 任务里 165 条设计稿对 37 条可执行，
  // 计划会选中一批根本跑不了的用例，执行前直接抛错；资产指标也被设计稿污染
  // （实测 nearDuplicates 2713 → 360，staleAssertions 128 → 0）。
  const dir = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'wp5load-'))
  const writeJson = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value, null, 2))
  const executable = { id: 'AI-EXEC-1', title: '可执行用例', reqs: ['REQ-1'], tier: 'ui', prio: 'P1',
    steps: [{ id: 'S1', action: 'open.detail' }],
    expected: [{ id: 'E1', check: { ref: 'dialog.root', pred: 'visible' } }], assert: { type: 'ui.expect' } }
  const drafts = [executable,
    { id: 'AI-DRAFT-1', title: '设计稿用例一', reqs: ['REQ-2'], tier: 'ui', prio: 'P2', steps: [], expected: [] },
    { id: 'AI-DRAFT-2', title: '设计稿用例二', reqs: ['REQ-3'], tier: 'ui', prio: 'P2', steps: [], expected: [] }]

  writeJson('task.json', { id: 'task-loader', version: '1.9.0' })
  writeJson('models.json', { models: drafts })
  writeJson('models-executable.json', { models: [executable] })

  const assets = loadTaskAssets(dir)
  assert.equal(assets.casesSource, 'models-executable.json')
  assert.deepEqual(assets.cases.map((item) => item.id), ['AI-EXEC-1'], '治理必须以可执行清单为依据')
  // 设计稿不能被丢掉：差集要能查，报告要能如实说明少算了多少条。
  assert.deepEqual(assets.nonExecutableCaseIds, ['AI-DRAFT-1', 'AI-DRAFT-2'])
  assert.equal(assets.designCases.length, 3)
  assert.equal(assets.casesDiverged, true)
  assert.match(casesSourceNote(assets), /models-executable\.json/)
  assert.match(casesSourceNote(assets), /2 条不可执行用例未纳入/)

  // 没有可执行清单时退回设计稿，但必须显式告警：
  // 这种结论不能当作可执行回归范围，否则会重演 P4。
  fs.rmSync(path.join(dir, 'models-executable.json'))
  const fallback = loadTaskAssets(dir)
  assert.equal(fallback.casesSource, 'models.json')
  assert.equal(fallback.cases.length, 3)
  assert.equal(fallback.casesDiverged, false)
  assert.match(casesSourceNote(fallback), /警告/)
  assert.match(casesSourceNote(fallback), /不能当作可执行回归范围/)

  // 两份都没有：不能抛，也不能编出用例来。
  fs.rmSync(path.join(dir, 'models.json'))
  const none = loadTaskAssets(dir)
  assert.deepEqual(none.cases, [])
  assert.equal(none.casesSource, '')
  assert.equal(casesSourceNote(none), '')

  // 数组形状的 models.json（没有 {models:[...]} 外层）也要能读。
  writeJson('models.json', drafts)
  assert.equal(loadTaskAssets(dir).cases.length, 3)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('B11 影响图诚实性：场景编号归一，追溯空心必须显式记断裂', () => {
  // 人工设计稿 plan.json 用 scenarioId，机器产出用 id。只认一种就会把 22 个场景
  // 全塌成一个 key=undefined 的节点，图看着「干净」，其实什么也没连上。
  assert.equal(scenarioIdOf({ id: 'SCN-1' }), 'SCN-1')
  assert.equal(scenarioIdOf({ scenarioId: 'SCN-2' }), 'SCN-2')
  assert.equal(scenarioIdOf({ id: 'SCN-3', scenarioId: 'SCN-3' }), 'SCN-3')
  assert.equal(scenarioIdOf({}), '')

  // 需求没有 blockId：追不回原文，必须记 blocks 级断裂，不能当作「无影响」。
  const noBlock = { ...to, index: { ...to.index, requirements: to.index.requirements.map((req) => ({ ...req, blockId: '' })) } }
  const noBlockGraph = buildImpactGraph({ snapshot: noBlock, plan: fixture.plan, cases: fixture.cases,
    coverageMap: fixture.coverageMap, gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })
  assert.ok(noBlockGraph.broken.some((item) => item.code === 'MISSING_BLOCK_LINK' && item.severity === 'blocks'),
    '需求缺 blockId 必须记 MISSING_BLOCK_LINK（blocks 级）')
  assert.equal(noBlockGraph.broken.filter((item) => item.code === 'MISSING_BLOCK_LINK').length,
    noBlock.index.requirements.length)

  // 有需求但一条规则都没拆出来：追溯链第一段就断了，同样必须记断裂。
  const noRules = { ...to, rules: { rules: [] } }
  const noRulesGraph = buildImpactGraph({ snapshot: noRules, plan: fixture.plan, cases: fixture.cases,
    coverageMap: fixture.coverageMap, gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })
  assert.ok(noRulesGraph.broken.some((item) => item.code === 'MISSING_RULES' && item.severity === 'blocks'),
    '规则为空必须记 MISSING_RULES（blocks 级）')

  // 旧形状 coverage-map（只有 byRequirement/byCase，没有用例级 cases 映射）
  // 必须被识别为降级，且降级理由参与图哈希——否则「换个旧任务」得到同样的哈希。
  const legacyGraph = buildImpactGraph({ snapshot: to, plan: fixture.plan, cases: fixture.cases,
    coverageMap: { version: '1.9.0', requirementCount: 1, covered: 1, uncovered: [], byRequirement: {}, byCase: {} },
    gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })
  assert.equal(legacyGraph.degraded?.legacyCoverageMap, true)
  assert.ok(legacyGraph.degraded.reasons?.length, '旧形状 coverage-map 必须给出降级理由')

  // 场景编号来自 plan.json 回退时也要记账，不能悄悄当成正常追溯。
  const noScenarioIdPlan = { ...fixture.plan, scenarios: fixture.plan.scenarios.map((s) => ({ scenarioId: s.id ?? s.scenarioId, ...s, id: undefined })) }
  const fromPlanGraph = buildImpactGraph({ snapshot: to, plan: noScenarioIdPlan, cases: fixture.cases,
    coverageMap: fixture.coverageMap, gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })
  assert.ok(fromPlanGraph.degraded?.scenarioFromPlan >= 0)
  const scenarioNodes = fromPlanGraph.nodes.filter((node) => node.type === 'scenario')
  assert.ok(scenarioNodes.length > 1, `场景节点不应塌成一个，实际 ${scenarioNodes.length} 个`)
  assert.ok(!scenarioNodes.some((node) => node.key === 'undefined'), '不允许出现 key=undefined 的场景节点')
})
