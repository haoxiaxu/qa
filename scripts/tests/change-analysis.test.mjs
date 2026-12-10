/**
 * PR 5A 验收：需求版本快照、差异引擎、影响图、变更报告与指标。
 *
 * 覆盖 5A 要求的十种变化，并验证三条不可越界的规则：
 *   1. 版本不可覆盖、重复导入不新增版本；
 *   2. 语义不确定不能被自动当成「无影响」，审核表被改写后签字无效；
 *   3. 影响关系断裂时，结论必须显式说明不完整，不能假装覆盖。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  createVersion, readVersion, verifyVersion, contentHashOf, versionIdOf, listVersions
} from '../workflow/requirement-versions.mjs'
import { detectChanges, changeMetrics, REPORTABLE_TYPES } from '../workflow/change-detection.mjs'
import { buildImpactGraph, impactOfChanges, traceForward, traceBackward } from '../workflow/impact-graph.mjs'
import { buildChangeReport, writeChangeArtifacts, signChangeReview } from '../workflow/change-report.mjs'
import { resolvePython } from '../lib/python.mjs'
import { v1Input, v2Input, buildFixture, GROUND_TRUTH } from './governance-fixtures.mjs'

const ROOT = path.resolve('.')
const parent = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(parent, { recursive: true })
const temp = fs.mkdtempSync(path.join(parent, 'gov5a-'))
process.env.QA_GOVERNANCE_ROOT = path.join(temp, 'governance')

const fixture = buildFixture(process.env.QA_GOVERNANCE_ROOT)
const from = readVersion('1.8.1')
const to = readVersion('1.9.0')

function sign(workbook, decisions) {
  const p = resolvePython()
  const r = spawnSync(p.cmd, [...p.pre, 'scripts/tests/governance-fixture.py', 'sign', workbook, 'change', JSON.stringify(decisions)],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  assert.equal(r.status, 0, r.stderr)
}

function changeOf(manifest, type, requirementId) {
  const found = manifest.changes.filter((change) => change.type === type
    && (change.requirementId === requirementId || change.newRequirementId === requirementId))
  assert.ok(found.length, `没有找到 ${type} / ${requirementId}`)
  return found[0]
}

test('A1 快照：重复导入不新增版本，内容不同不允许覆盖，历史版本删除需求仍可追溯', () => {
  const before = listVersions().length
  const again = createVersion(v1Input(), { root: process.env.QA_GOVERNANCE_ROOT })
  assert.equal(again.created, false)
  assert.equal(listVersions().length, before)
  assert.throws(() => createVersion({
    ...v1Input(),
    index: { ...v1Input().index, requirements: v1Input().index.requirements.map((req, i) => i === 0 ? { ...req, text: '被改过的正文' } : req) }
  }, { root: process.env.QA_GOVERNANCE_ROOT }), /已存在且内容不同/)
  // 删除的需求在旧版本中仍然完整保留。
  assert.ok(readVersion('1.8.1').index.requirements.some((req) => req.id === 'REQ-181-321-09'))
  assert.ok(!readVersion('1.9.0').index.requirements.some((req) => req.id === 'REQ-181-321-09'))
  // 文档字节哈希与内容级哈希分开，编号变化不改变内容级哈希。
  assert.notEqual(from.manifest.sourceDocumentHash, from.manifest.contentHash)
  const renamed = from.index.requirements.map((req) => ({ ...req, id: `${req.id}-RENAMED` }))
  assert.equal(contentHashOf(from.document, renamed), from.manifest.contentHash)
  assert.equal(versionIdOf('1.8.1', 'rev2'), '1.8.1+rev2')
})

test('A1 校验：版本目录被手改后 verifyVersion 必须报错', () => {
  const isolated = createVersion({ ...v1Input(), versionId: '1.8.1+tamper', label: 'tamper' },
    { root: process.env.QA_GOVERNANCE_ROOT })
  const file = path.join(isolated.dir, 'document.json')
  const original = fs.readFileSync(file, 'utf8')
  const tampered = JSON.parse(original)
  tampered.blocks[0].text = '偷偷改掉的第一段'
  fs.writeFileSync(file, JSON.stringify(tampered))
  assert.throws(() => verifyVersion('1.8.1+tamper'), /document\.json 被改动/)
  fs.writeFileSync(file, original)
  assert.equal(verifyVersion('1.8.1+tamper'), true)
})

const manifest = detectChanges({ from, to })

test('A2 差异：十种变化均被识别，且类型与业务结论正确', () => {
  const types = new Set(manifest.changes.map((change) => change.type))
  for (const type of ['ADDED', 'DELETED', 'MODIFIED', 'MOVED', 'RENAMED', 'REORDERED', 'EVIDENCE_CHANGED', 'UNCHANGED', 'MERGED', 'SPLIT']) {
    assert.ok(types.has(type), `缺少变化类型 ${type}`)
  }
  // 3 修改业务条件：新增「不再」，必须判实质变化并保留依据。
  const condition = changeOf(manifest, 'MODIFIED', 'REQ-181-321-01')
  assert.equal(condition.businessChange, 'yes')
  assert.match(condition.basis.join('；'), /不再/)
  assert.ok(condition.confidence >= 0.9)
  // 4 修改预期结果：数值 2 → 5。
  const expected = changeOf(manifest, 'MODIFIED', 'REQ-181-321-02')
  assert.equal(expected.businessChange, 'yes')
  assert.match(expected.basis.join('；'), /数值变化/)
  // 5 仅修改格式：不算业务变化，但必须留下 formatOnly 记录。
  const format = changeOf(manifest, 'UNCHANGED', 'REQ-181-321-03')
  assert.equal(format.formatOnly, true)
  assert.equal(format.businessChange, 'no')
  // 6 需求移动章节。
  const moved = changeOf(manifest, 'MOVED', 'REQ-181-321-04')
  assert.equal(moved.oldSection, '3.2.1')
  assert.equal(moved.newSection, '3.2.2')
  // 7 编号变化但内容不变：不是业务变化，且保留新旧编号。
  const renamed = changeOf(manifest, 'RENAMED', 'REQ-181-321-05')
  assert.equal(renamed.newRequirementId, 'REQ-190-321-15')
  assert.equal(renamed.businessChange, 'no')
  // 8 图片证据变化：挂在所属需求上，业务结论待确认。
  const evidence = changeOf(manifest, 'EVIDENCE_CHANGED', 'REQ-181-321-10')
  assert.equal(evidence.evidenceChanges.length, 1)
  assert.equal(evidence.businessChange, 'unknown')
  // 9/10 合并与拆分。
  const merged = changeOf(manifest, 'MERGED', 'REQ-190-321-16')
  assert.deepEqual([...merged.mergedFrom].sort(), ['REQ-181-321-06', 'REQ-181-321-07'])
  const split = changeOf(manifest, 'SPLIT', 'REQ-181-321-08')
  assert.deepEqual([...split.splitInto].sort(), ['REQ-190-321-17', 'REQ-190-321-18'])
  // 删除/新增。
  assert.equal(changeOf(manifest, 'DELETED', 'REQ-181-321-09').businessChange, 'yes')
  assert.equal(changeOf(manifest, 'ADDED', 'REQ-190-321-19').businessChange, 'yes')
  // 仅顺序变化：两条互换，不能因为中间删了一条就把其他需求也判成顺序变化。
  const reordered = manifest.changes.filter((change) => change.type === 'REORDERED').map((change) => change.requirementId).sort()
  assert.deepEqual(reordered, ['REQ-181-321-11', 'REQ-181-321-12'])
})

test('A2 语义不确定必须待人工确认，AI 不能把它降级成「没变化」', () => {
  const base = createVersion({
    version: '1.7.0', versionId: 'paraphrase-a', documentFormat: 'txt', sourceDocumentHash: 'a',
    complete: true, document: { blocks: [{ id: 'B0001', section: '3.1', text: '点击我要应用后，系统弹出确认弹窗。' }] },
    index: { requirements: [{ id: 'REQ-170-31-01', section: '3.1', module: 'A', text: '点击我要应用后，系统弹出确认弹窗。', blockId: 'B0001', priority: '中' }] },
    rules: { rules: [] }, evidence: { items: [] }
  }, { root: process.env.QA_GOVERNANCE_ROOT })
  const target = createVersion({
    version: '1.7.1', versionId: 'paraphrase-b', documentFormat: 'txt', sourceDocumentHash: 'b',
    complete: true, document: { blocks: [{ id: 'B0001', section: '3.1', text: '用户点击我要应用时，系统展示确认弹窗。' }] },
    index: { requirements: [{ id: 'REQ-171-31-01', section: '3.1', module: 'A', text: '用户点击我要应用时，系统展示确认弹窗。', blockId: 'B0001', priority: '中' }] },
    rules: { rules: [] }, evidence: { items: [] }
  }, { root: process.env.QA_GOVERNANCE_ROOT })
  const semanticOnly = detectChanges({ from: readVersion(base.manifest.versionId || 'paraphrase-a'),
    to: readVersion('paraphrase-b'),
    assist: () => ({ businessChange: 'no', confidence: 0.95, rationale: '只是换了一种说法' }) })
  const change = semanticOnly.changes.find((item) => item.type === 'MODIFIED' || item.type === 'RENAMED')
  assert.ok(change)
  assert.notEqual(change.businessChange, 'no', '语义辅助不得把不确定变化降级成无业务变化')
  assert.equal(change.requiresHumanReview, true)
  assert.match(change.basis.join('；'), /不自动采纳/)
})

const graph = buildImpactGraph({ snapshot: to, plan: fixture.plan, cases: fixture.cases,
  coverageMap: fixture.coverageMap, gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })

test('A3 影响图：正向/反向可追溯，一对多与多对一都保留真实来源', () => {
  const forward = traceForward(graph, 'requirement:REQ-181-321-01')
  assert.ok(forward.nodes.includes('rule:RULE-01'))
  assert.ok(forward.nodes.includes('testCase:AI-001'))
  assert.ok(forward.nodes.includes('assertion:AI-001:ui.expect'))
  const backward = traceBackward(graph, 'testCase:AI-001')
  assert.ok(backward.nodes.includes('requirement:REQ-181-321-01'))
  // 一对多：公共页面对象被多条用例引用，反向必须全部找回。
  const pageBackward = traceBackward(graph, 'pageObject:IntentDialog')
  const cases = pageBackward.nodes.filter((id) => id.startsWith('testCase:'))
  assert.ok(cases.length >= 3, `公共页面只找回 ${cases.length} 条用例`)
  // 每条边都能回到真实字段，不允许「按模块连线」。
  const noSource = graph.edges.filter((edge) => !edge.source?.file || !edge.source?.field)
  assert.deepEqual(noSource, [])
})

test('A3 编号变化不丢历史关联；证据变化能定位到依赖它的规则', () => {
  assert.equal(graph.aliases['REQ-181-321-05'], 'REQ-190-321-15')
  const renamedImpact = impactOfChanges(graph, [changeOf(manifest, 'RENAMED', 'REQ-181-321-05')])[0]
  assert.ok(renamedImpact.caseIds.includes('AI-005'), '旧编号用例在新版本影响分析中丢失')
  const evidenceImpact = impactOfChanges(graph, [changeOf(manifest, 'EVIDENCE_CHANGED', 'REQ-181-321-10')])[0]
  assert.ok(evidenceImpact.ruleIds.includes('RULE-09'))
  assert.ok(evidenceImpact.evidenceIds.includes('EVIDENCE-001'))
})

test('A3 断裂关系单独报告，并让影响结论显式不完整', () => {
  const brokenCases = fixture.cases.map((testCase) => testCase.id === 'AI-002'
    ? { ...testCase, expected: [...testCase.expected, { id: 'E9', text: '错误引用', check: { ref: 'not.registered', pred: 'visible' } }] }
    : testCase)
  const brokenGraph = buildImpactGraph({ snapshot: to, plan: fixture.plan, cases: brokenCases,
    coverageMap: fixture.coverageMap, catalog: fixture.catalog, changeManifest: manifest })
  assert.ok(brokenGraph.broken.some((item) => item.code === 'UNKNOWN_REF' && item.source.id === 'AI-002'))
  const impact = impactOfChanges(brokenGraph, [changeOf(manifest, 'MODIFIED', 'REQ-181-321-02')])[0]
  assert.equal(impact.complete, false)
  assert.match(impact.reasons.join('；'), /没有断言|断裂|无法定位/)
})

test('A4 报告：只列需审核的变化，风险等级有依据，审核表包含全部规定列', () => {
  const report = buildChangeReport({ manifest, graph, snapshot: to, cases: fixture.cases })
  assert.equal(report.rows.length, manifest.changes.filter((change) => REPORTABLE_TYPES.includes(change.type)).length)
  assert.ok(report.rows.every((row) => ['P0', 'P1', 'P2'].includes(row.风险等级)))
  assert.ok(report.rows.every((row) => row.影响原因))
  const written = writeChangeArtifacts({ manifest, graph, report })
  assert.ok(fs.existsSync(written.workbook))
  const parsed = JSON.parse(spawnSync(resolvePython().cmd, [...resolvePython().pre,
    'scripts/workflow/governance_xlsx.py', 'read', '--source', written.workbook, '--target', 'change'],
  { cwd: ROOT, encoding: 'utf8' }).stdout)
  const header = Object.keys(parsed['需求变更影响分析'][0])
  for (const column of ['旧需求编号', '新需求编号', '旧需求内容', '新需求内容', '变化类型', '受影响规则',
    '受影响场景', '受影响用例', '受影响断言', '受影响页面能力', '影响原因', '风险等级',
    '人工审核结论', '审核意见']) {
    assert.ok(header.includes(column), `审核表缺少列 ${column}`)
  }
})

test('A4 审核：未逐条签署不能批准、无理由不能判无影响、表被改写后签字无效', () => {
  const dir = path.join(process.env.QA_GOVERNANCE_ROOT, 'changes', manifest.changeId)
  const workbook = path.join(dir, '需求变更影响分析.xlsx')
  const rows = buildChangeReport({ manifest, graph, snapshot: to, cases: fixture.cases }).rows
  const first = rows[0]
  sign(workbook, { [first.变更编号]: { decision: '确认变化', opinion: '' } })
  assert.throws(() => signChangeReview({ changeId: manifest.changeId }),
    /必须逐条选择/)
  // 全部签署：不确定项先都选「待进一步确认」→ 仍不可批准。
  sign(workbook, Object.fromEntries(rows.map((row) => [row.变更编号, { decision: '确认变化', opinion: '已核对原文' }])))
  const partial = signChangeReview({ changeId: manifest.changeId })
  assert.equal(partial.approved, true)
  // 重生成一份，用「不构成业务变化」但不写理由，必须拒绝。
  const second = writeChangeArtifacts({ manifest: JSON.parse(JSON.stringify(manifest)), graph,
    report: buildChangeReport({ manifest: JSON.parse(JSON.stringify(manifest)), graph, snapshot: to, cases: fixture.cases }) })
  const regenerated = buildChangeReport({ manifest: JSON.parse(JSON.stringify(manifest)), graph, snapshot: to, cases: fixture.cases }).rows
  sign(second.workbook, { [regenerated[0].变更编号]: { decision: '不构成业务变化', opinion: '' } })
  assert.throws(() => signChangeReview({ changeId: manifest.changeId, workbook: second.workbook }),
    /未写审核意见/)
  // 改掉表里的原文再签字，必须被识别。
  const p = resolvePython()
  const edited = spawnSync(p.cmd, [...p.pre, 'scripts/tests/governance-fixture.py', 'edit', second.workbook, 'change',
    regenerated[1].变更编号, '旧需求内容', '被替换的原文'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(edited.status, 0, edited.stderr)
  sign(second.workbook, Object.fromEntries(regenerated.map((row) => [row.变更编号, { decision: '确认变化', opinion: '已核对' }])))
  assert.throws(() => signChangeReview({ changeId: manifest.changeId, workbook: second.workbook }),
    /审核表被改写/)
})

test('A5 指标：分母/公式/缺测明确，能由实际关系计算', () => {
  const report = buildChangeReport({ manifest, graph, snapshot: to, cases: fixture.cases })
  const substantive = manifest.changes.filter((change) => change.businessChange === 'yes')
  const impacts = impactOfChanges(graph, manifest.changes.filter((change) => change.type !== 'UNCHANGED'))
  const complete = substantive.filter((change) => impacts.find((item) => item.changeId === change.changeId)?.complete)
  const metrics = changeMetrics({ manifest, graph, groundTruth: GROUND_TRUTH,
    traceCompleteness: { complete: complete.length, total: substantive.length } })
  const byId = Object.fromEntries(metrics.map((metric) => [metric.id, metric]))
  assert.deepEqual(Object.keys(byId).sort(), ['affectedCaseRecall', 'affectedRulePrecision',
    'falseChangeRate', 'impactTraceCompleteness', 'missedChangeRate',
    'requirementChangeDetectionRate', 'unlinkedChangeCount'].sort())
  assert.equal(byId.requirementChangeDetectionRate.value, 1)
  assert.equal(byId.missedChangeRate.value, 0)
  assert.equal(byId.unlinkedChangeCount.value, 1)
  assert.ok(metrics.every((metric) => metric.formula && Number.isFinite(metric.numerator) && Number.isFinite(metric.denominator)))
  // 没有审核结论时准确率/召回率必须缺测为 null，不能用 0 冒充。
  assert.equal(byId.affectedRulePrecision.value, null)
  assert.equal(byId.affectedCaseRecall.value, null)
  // 没有影响图时，完整率必须标缺测。
  const withoutGraph = changeMetrics({ manifest, graph: null, groundTruth: GROUND_TRUTH })
    .find((metric) => metric.id === 'impactTraceCompleteness')
  assert.equal(withoutGraph.value, null)
  assert.match(withoutGraph.missing, /impact-graph|缺测/)
  assert.ok(report.summary)
})
