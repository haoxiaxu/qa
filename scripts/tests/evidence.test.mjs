/**
 * 多模态证据层自测（PR 4B）。
 *
 * 这一组测试要证明的不是「能解析图片」，而是：
 *   - 不支持图片输入的模型会被明确拒绝，而不是编一段描述；
 *   - 标记 analyzed 必须有内容，内容必须能在 OCR / 视觉描述里找到出处；
 *   - 图片未解析时，规则不能 confirmed，也不能判 PASS；
 *   - 证据变更会让审批哈希失效；
 *   - 九个多模态指标的公式与分母在夹具上可复算。
 *
 * 全部离线：视觉模型调用用夹具注入，CI 不需要密钥。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectImageCapability, analyzeImage, imageHash } from '../workflow/evidence/image-extractor.mjs'
import { extractTableEvidence } from '../workflow/evidence/table-extractor.mjs'
import { extractPdfPageEvidence } from '../workflow/evidence/pdf-extractor.mjs'
import { buildEvidence } from '../workflow/evidence/extractor.mjs'
import { validateEvidenceDocument, validateEvidenceRefs, hasExtractedContent } from '../workflow/evidence/evidence-validator.mjs'
import { imageDependencyOf, normalizeRuleBatch } from '../workflow/rules.mjs'
import { ruleVerdict, ruleTraceRows } from '../workflow/trace.mjs'
import { inspectEvidence } from '../workflow/model.mjs'
import { immutableHashes } from '../workflow/engine.mjs'
import { write } from '../workflow/model.mjs'
import { runPythonJson } from '../lib/python.mjs'
import { normalizeOutput } from '../../eval/scripts/normalize.mjs'
import { measureSample, textAccuracy } from '../../eval/scripts/metrics.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify/evidence-'))

// ── B3：视觉能力探测 ────────────────────────────────────────────

test('纯文本模型明确拒绝图片输入，不发起调用', async () => {
  const capability = detectImageCapability({ provider: 'deepseek', model: 'deepseek-flash' })
  assert.equal(capability.supported, false)
  assert.match(capability.reason, /纯文本模型/)
  let called = 0
  const result = await analyzeImage({
    image: { relationId: 'rId1', name: 'a.png', path: '/tmp/a.png', blockId: 'B0001' },
    capability, analyze: async () => { called += 1; return { ocrText: ['假的'] } }
  })
  assert.equal(called, 0, '不支持时不能调用模型')
  assert.equal(result.status, 'unresolved')
  assert.match(result.reason, /不支持图片输入/)
})

test('视觉模型可用时正常解析；返回空内容不算解析成功且重试有上限', async () => {
  const capability = detectImageCapability({ model: 'gpt-4o' })
  assert.equal(capability.supported, true)
  let attempts = 0
  const empty = await analyzeImage({
    image: { relationId: 'r1', name: 'a.png', path: '/tmp/a.png', blockId: 'B0001' },
    capability, analyze: async () => { attempts += 1; return { ocrText: [], visualDescription: '', elements: [] } }, maxAttempts: 2
  })
  assert.equal(attempts, 2, '重试次数必须有上限')
  assert.equal(empty.status, 'unresolved')
  assert.match(empty.reason, /空内容/)

  const ok = await analyzeImage({
    image: { relationId: 'r1', name: 'a.png', path: '/tmp/a.png', blockId: 'B0001' },
    capability, provider: 'openai', model: 'gpt-4o', promptVersion: 'vision@1',
    analyze: async () => ({ json: { ocrText: ['技术合作', '服务合作'], visualDescription: '两个单选项', elements: [{ kind: 'option', text: '技术合作' }] }, confidence: 0.92 })
  })
  assert.equal(ok.status, 'analyzed')
  assert.equal(ok.confidence, 0.92)
  assert.equal(ok.provider, 'openai')
})

// ── B1/B2：表格、PDF、证据编排 ──────────────────────────────────

test('表格证据直接读单元格，不猜列；列名进入每行元素', () => {
  const evidence = extractTableEvidence({ id: 'B0003', rows: [['状态', '报名入口'], ['已下架', '不可见'], ['报名中', '可见']] })
  assert.equal(evidence.status, 'analyzed')
  assert.equal(evidence.confidence, 1)
  assert.deepEqual(evidence.ocrText, ['状态：已下架', '报名入口：不可见', '状态：报名中', '报名入口：可见'])
  assert.ok(evidence.elements.every((element) => element.column))
})

test('PDF 页面缺少页码或解析结果时标 unresolved，不编造内容', () => {
  const noPage = extractPdfPageEvidence({ page: null })
  assert.equal(noPage.status, 'unresolved')
  assert.match(noPage.reason, /页码/)
  const noAnalysis = extractPdfPageEvidence({ page: 3 })
  assert.equal(noAnalysis.status, 'unresolved')
  assert.deepEqual(noAnalysis.ocrText, [])
})

test('证据编排：有记录态解析结果为 analyzed，缺图与缺解析为 unresolved，编号稳定', async () => {
  const document = { blocks: [
    { id: 'B0001', text: '弹窗如上', imageRefs: [{ relationId: 'rId1', name: 'a.png', target: 'media/a.png' }] },
    { id: 'B0002', text: '字段说明如图', imageRefs: [{ relationId: 'rId2', name: 'b.png', target: 'media/b.png' }] },
    { id: 'B0003', text: '流程如下图', unresolvedImageRef: true },
    { id: 'B0004', text: '规则表', rows: [['条件', '结果'], ['已下架', '不可报名']] }
  ] }
  const first = await buildEvidence({ document, analyses: { rId1: { json: { ocrText: ['技术合作'], elements: [{ kind: 'option', text: '技术合作' }] }, confidence: 0.9 } },
    capability: { supported: false, reason: '未配置视觉能力' }, provider: 'openai', model: 'gpt-4o', promptVersion: 'vision@1' })
  const second = await buildEvidence({ document, analyses: {}, capability: { supported: false, reason: '未配置视觉能力' } })
  assert.deepEqual(first.items.map((item) => item.evidenceId), second.items.map((item) => item.evidenceId), '同一份文档重跑不能换号')
  const byBlock = new Map(first.items.map((item) => [item.blockId, item]))
  assert.equal(byBlock.get('B0001').status, 'analyzed')
  assert.equal(byBlock.get('B0002').status, 'unresolved', '没有解析结果时不能假装看过图')
  assert.equal(byBlock.get('B0003').status, 'unresolved')
  assert.match(byBlock.get('B0003').reason, /没有内嵌图片/)
  assert.equal(byBlock.get('B0004').type, 'table')
  assert.equal(hasExtractedContent(byBlock.get('B0002')), false)
})

// ── B2：证据校验（防凭空补全） ──────────────────────────────────

const validEvidence = () => ({
  schemaVersion: 1,
  documentHash: 'x',
  items: [{
    evidenceId: 'EVIDENCE-001', blockId: 'B0001', type: 'image', status: 'analyzed',
    ocrText: ['技术合作', '服务合作'], visualDescription: '弹窗内两个单选项', confidence: 0.9,
    provider: 'openai', model: 'gpt-4o', promptVersion: 'vision@1',
    elements: [
      { id: 'EL-01', kind: 'option', text: '技术合作', source: 'ocr' },
      { id: 'EL-02', kind: 'option', text: '服务合作', source: 'ocr' }
    ],
    relationships: [{ from: 'EL-01', to: 'EL-02', kind: 'exclusive' }]
  }]
})

test('已解析证据缺少模型/置信度或没有任何内容时拒绝', () => {
  const document = { blocks: [{ id: 'B0001', text: '弹窗' }] }
  const missing = validEvidence()
  delete missing.items[0].provider
  assert.match(validateEvidenceDocument(missing, { document }).join('\n'), /缺少 provider/)
  const empty = validEvidence()
  empty.items[0].ocrText = []
  empty.items[0].visualDescription = ''
  empty.items[0].elements = []
  assert.match(validateEvidenceDocument(empty, { document }).join('\n'), /不能只标 analyzed/)
  const badConfidence = validEvidence()
  badConfidence.items[0].confidence = 1.4
  assert.match(validateEvidenceDocument(badConfidence, { document }).join('\n'), /confidence/)
})

test('模型凭空补全的字段被拒绝：元素文字必须能在 OCR/视觉描述里找到', () => {
  const document = { blocks: [{ id: 'B0001', text: '弹窗' }] }
  const evidence = validEvidence()
  evidence.items[0].elements.push({ id: 'EL-03', kind: 'button', text: '立即咨询', source: 'visual' })
  const problems = validateEvidenceDocument(evidence, { document })
  assert.match(problems.join('\n'), /找不到出处/)
})

test('unresolved 证据不能带内容；关系必须引用真实元素', () => {
  const document = { blocks: [{ id: 'B0001', text: '弹窗' }] }
  const talkative = validEvidence()
  talkative.items[0].status = 'unresolved'
  talkative.items[0].reason = '低清晰度'
  assert.match(validateEvidenceDocument(talkative, { document }).join('\n'), /却带有解析内容/)
  const dangling = validEvidence()
  dangling.items[0].relationships.push({ from: 'EL-01', to: 'EL-99', kind: 'branch' })
  assert.match(validateEvidenceDocument(dangling, { document }).join('\n'), /引用了不存在的元素/)
})

test('证据 sourceHash 与原始图片不一致时拒绝（防止张冠李戴）', () => {
  const document = { blocks: [{ id: 'B0001', text: '弹窗' }] }
  const evidence = validEvidence()
  evidence.items[0].relationId = 'rId1'
  evidence.items[0].sourceHash = 'a'.repeat(64)
  const problems = validateEvidenceDocument(evidence, { document, imageHashes: { rId1: 'b'.repeat(64) } })
  assert.match(problems.join('\n'), /与原始图片哈希不一致/)
})

test('规则引用不存在的证据、或证据块与规则出处不一致时拒绝', () => {
  const evidence = validEvidence()
  const rules = [
    { id: 'RULE-0001-01', sourceBlock: 'B0001', status: 'confirmed', evidenceRefs: [{ evidenceId: 'EVIDENCE-999', claim: '弹窗有两个选项' }] },
    { id: 'RULE-0001-02', sourceBlock: 'B0002', status: 'confirmed', evidenceRefs: [{ evidenceId: 'EVIDENCE-001', claim: '弹窗有两个选项' }] }
  ]
  const problems = validateEvidenceRefs(rules, evidence)
  assert.match(problems.join('\n'), /不存在的证据 EVIDENCE-999/)
  assert.match(problems.join('\n'), /与规则出处 B0002 不一致/)
})

// ── B4：图片依赖判定收紧 ────────────────────────────────────────

test('图片未解析时，没有「如图」关键词也不能自动判定不依赖图片', () => {
  const block = { id: 'B0001', text: '打开弹窗后展示方向选项', imageRefs: [{ relationId: 'r1', name: 'a.png' }], imageAnalyzed: false }
  const dependency = imageDependencyOf(block, '打开弹窗后展示方向选项', undefined)
  assert.equal(dependency.dependent, true, '无法证明与图无关时必须保留依赖')
  assert.match(dependency.reason, /无法证明/)
  // 声明 false 属于「靠声明绕过」，必须给 contradiction
  const declared = imageDependencyOf(block, '打开弹窗后展示方向选项', false)
  assert.equal(declared.contradiction, true)
})

test('图片已解析时，规则可以按实际内容判定依赖', () => {
  const block = { id: 'B0001', text: '打开弹窗后展示方向选项', imageRefs: [{ relationId: 'r1', name: 'a.png', analyzed: true }] }
  assert.equal(imageDependencyOf(block, '打开弹窗后展示方向选项', false).dependent, false)
  assert.equal(imageDependencyOf(block, '打开弹窗后展示方向选项', true).dependent, true)
})

test('有证据文档时，依赖图片的规则必须写 evidenceRefs；不存在的证据整批拒绝', () => {
  const block = { id: 'B0001', text: '弹窗如上，包含两个选项', imageRefs: [{ relationId: 'r1', name: 'a.png' }], imageAnalyzed: false }
  const context = { requirementIds: ['REQ-1'], ownedBy: new Map([['B0001', 'REQ-1']]), blocks: [block],
    evidence: validEvidence() }
  const base = { sourceBlock: 'B0001', sourceQuote: '弹窗如上', condition: '打开弹窗', expected: '包含两个选项',
    basis: 'requirement', status: 'toConfirm', reason: '图片待确认' }
  assert.throws(() => normalizeRuleBatch([base], context), /没有任何 evidenceRefs/)
  assert.throws(() => normalizeRuleBatch([{ ...base, evidenceRefs: [{ evidenceId: 'EVIDENCE-999', claim: '两个选项' }] }], context),
    /不存在的证据/)
  const ok = normalizeRuleBatch([{ ...base, evidenceRefs: [{ evidenceId: 'EVIDENCE-001', claim: '技术合作' }] }], context)
  assert.equal(ok[0].evidenceRefs[0].evidenceId, 'EVIDENCE-001')
})

// ── B4/B5：结论与审批闭环 ───────────────────────────────────────

test('依赖未解析证据的规则不能判 PASS', () => {
  const verdict = ruleVerdict({ status: '可执行', mappingStatus: 'mapped', unresolvedEvidence: true, caseIds: ['A'],
    results: { A: { result: 'PASS' } } })
  assert.equal(verdict.verdict, '待确认')
  const rows = ruleTraceRows({ rules: [{ id: 'RULE-0001-01', sourceBlock: 'B0001', evidenceRefs: [{ evidenceId: 'EVIDENCE-002', type: 'image', claim: 'x' }] }],
    plan: { scenarios: [] }, coveragePlan: { rules: [] }, coverageMap: { cases: {} }, cases: [], requirements: [],
    evidence: { items: [{ evidenceId: 'EVIDENCE-002', blockId: 'B0001', type: 'image', status: 'unresolved', confidence: null }] } })
  assert.equal(rows[0].unresolvedEvidence, true)
  assert.equal(rows[0].evidenceIds, 'EVIDENCE-002')
})

test('evidence.json 参与审批哈希：证据被改写后已批准的依据失效', () => {
  const dir = path.join(temp, 'hash')
  write(path.join(dir, 'document.json'), { blocks: [] })
  write(path.join(dir, 'evidence.json'), validEvidence())
  const hashes = immutableHashes(dir)
  assert.ok(hashes['evidence.json'], '证据必须进入 immutableHashes')
  write(path.join(dir, 'evidence.json'), { ...validEvidence(), documentHash: 'changed' })
  assert.notEqual(immutableHashes(dir)['evidence.json'], hashes['evidence.json'])
})

test('视觉证据签署：留空、不通过、待补充证据都阻止批准，通过才放行', () => {
  const row = (decision, note = '') => ({ 证据编号: 'EVIDENCE-001', 人工审核结论: decision, 审核意见: note })
  assert.throws(() => inspectEvidence({ multimodal: [row('')] }), /未填写人工审核结论/)
  assert.throws(() => inspectEvidence({ multimodal: [row('不通过', '图里没有这个按钮')] }), /人工判定不通过/)
  assert.throws(() => inspectEvidence({ multimodal: [row('待补充证据')] }), /不能作为正式验收依据/)
  const ok = inspectEvidence({ multimodal: [row('通过')] })
  assert.deepEqual(ok.confirmed, ['EVIDENCE-001'])
  assert.deepEqual(inspectEvidence({ rows: [] }), { rows: [], confirmed: [] })
})

// ── B7：多模态指标公式 ──────────────────────────────────────────

test('OCR 准确率按归一化编辑距离计算，不做整段相等', () => {
  assert.equal(textAccuracy('技术合作', '技术合作'), 1)
  assert.equal(textAccuracy('技术合作', '技术合做'), 0.75)
  assert.equal(textAccuracy('技术合作', ''), 0)
  assert.equal(textAccuracy('', ''), 1)
})

test('多模态指标：覆盖率、来源准确率、低置信度确认数在夹具上可复算', () => {
  const gold = {
    rules: { rules: [{ goldRuleKey: 'G1', sourceBlock: 'B0001', sourceQuote: '两个选项', condition: '打开弹窗',
      expected: '含两个选项', basis: 'requirement', status: 'toConfirm', imageDependent: true,
      expectedScenarioKeys: ['GS1'], expectedAssertionKeys: ['GA1'] }] },
    plan: { scenarios: [{ goldSceneKey: 'GS1', title: '弹窗', requirementIds: ['REQ-1'], ruleKeys: ['G1'] }] },
    cases: { cases: [] },
    gaps: { gaps: [] },
    equivalence: { rules: { G1: ['RULE-0001-01'] }, scenarios: { GS1: ['SCENE-001'] }, cases: {} },
    evidence: { items: [
      { blockId: 'B0001', type: 'image', status: 'analyzed', ocrText: ['技术合作', '服务合作'] },
      { blockId: 'B0002', type: 'image', status: 'unresolved' },
      // 标准答案里这张有 OCR，候选没有对应条目：必须记 0，而不是从分母里消失
      { blockId: 'B0009', type: 'image', status: 'analyzed', ocrText: ['字段说明'] }
    ] }
  }
  const raw = {
    index: { requirements: [{ id: 'REQ-1', blockId: 'B0001' }], exclusions: [] },
    rules: { rules: [{ id: 'RULE-0001-01', requirementId: 'REQ-1', sourceBlock: 'B0001', sourceQuote: '两个选项',
      condition: '打开弹窗', expected: '含两个选项', basis: 'requirement', status: 'confirmed', imageDependent: true,
      imageEvidence: { dependent: true, analyzed: true },
      evidenceRefs: [{ evidenceId: 'EVIDENCE-001', type: 'image', claim: '技术合作' },
        { evidenceId: 'EVIDENCE-001', type: 'image', claim: '导出按钮' },
        { evidenceId: 'EVIDENCE-002', type: 'image', claim: '取消按钮' }] },
    { id: 'RULE-0001-02', requirementId: 'REQ-1', sourceBlock: 'B0002', sourceQuote: '另一条', condition: 'x', expected: 'y',
      basis: 'requirement', status: 'confirmed', imageDependent: false, imageEvidence: { dependent: false, analyzed: true } }] },
    plan: { scenarios: [{ id: 'SCENE-001', reqs: ['REQ-1'], rules: ['RULE-0001-01'], checks: [{ ruleId: 'RULE-0001-01', check: 'ui.expect', status: '可执行' }] }], ruleGaps: [] },
    coverage: { rules: [{ ruleId: 'RULE-0001-01', requirementId: 'REQ-1', status: '可执行', checks: ['ui.expect'] }] },
    coverageMap: { cases: {} },
    models: [],
    gaps: { gaps: [] },
    evidence: { schemaVersion: 1, items: [
      { evidenceId: 'EVIDENCE-001', blockId: 'B0001', type: 'image', status: 'analyzed', confidence: 0.4,
        ocrText: ['技术合作', '服务合作'], visualDescription: '', elements: [], relationships: [] },
      { evidenceId: 'EVIDENCE-002', blockId: 'B0002', type: 'image', status: 'unresolved', confidence: null,
        ocrText: [], visualDescription: '', elements: [], relationships: [] }
    ] }
  }
  const candidate = normalizeOutput(raw)
  const result = measureSample({ sampleId: 'MM', document: { blocks: [{ id: 'B0001', text: '两个选项' }, { id: 'B0002', text: '另一条' }] },
    index: raw.index, gold, candidate, output: raw, catalog: { refs: [], actions: [], oracles: {} } })
  assert.equal(result.metrics.imageEvidenceCoverage, 0.5, '两张图里只有一张真的解析出内容')
  assert.equal(result.metrics.ocrTextAccuracy, 0.5, '两条标准 OCR：一条完全一致得 1，一条缺对应候选得 0')
  assert.equal(result.metrics.visualFactSourceAccuracy, 0.5, '两条已解析 claim 里只有一条能在证据中找到')
  assert.equal(result.metrics.unsourcedVisualConclusions, 1)
  assert.equal(result.details.multimodal.pendingClaims, 1, '引用未解析证据的 claim 记为待确认，不算无来源结论')
  assert.equal(result.metrics.imageAnalysisFailureDetectionRate, 1, '标准 unresolved 的图，候选也标了 unresolved')
  assert.equal(result.metrics.evidenceRefCompleteness, 1)
  assert.equal(result.metrics.imageRuleLinkAccuracy, 0, 'EVIDENCE-002 属于 B0002，挂到 B0001 的规则上算关联不准确')
  assert.equal(result.metrics.imageDependencyAccuracy, 1)
  assert.equal(result.metrics.lowConfidenceConfirmedCount, 1)
  assert.ok(result.gates.some((gate) => gate.id === 'low-confidence-confirmed'))
  assert.ok(result.gates.some((gate) => gate.id === 'unsourced-visual-claim'))
})

// ── B8：审核工作簿 ──────────────────────────────────────────────

test('审核工作簿包含「多模态证据对照」页，带解析状态与人工审核列', () => {
  const dir = path.join(temp, 'book')
  fs.mkdirSync(dir, { recursive: true })
  const payload = {
    version: '1.8.1', requirements: [], rows: [], exclusions: [], gaps: [], ruleTrace: [],
    rules: [{ id: 'RULE-0001-01', sourceBlock: 'B0001', evidenceRefs: [{ evidenceId: 'EVIDENCE-001' }] }],
    evidence: [{ evidenceId: 'EVIDENCE-001', blockId: 'B0001', relationId: 'rId1', type: 'image', status: 'analyzed',
      confidence: 0.87, ocrText: ['技术合作', '服务合作'], visualDescription: '两个单选项' }]
  }
  write(path.join(dir, 'payload.json'), payload)
  const target = path.join(dir, 'review.xlsx')
  runPythonJson('scripts/workflow/artifacts.py', ['workbook', '--source', path.join(dir, 'payload.json'), '--target', target])
  const review = runPythonJson('scripts/workflow/artifacts.py', ['review', '--source', target])
  assert.equal(review.multimodal.length, 1)
  assert.equal(review.multimodal[0]['证据编号'], 'EVIDENCE-001')
  assert.equal(review.multimodal[0]['对应业务规则'], 'RULE-0001-01')
  assert.equal(review.multimodal[0]['解析状态'], '已解析')
  assert.equal(review.multimodal[0]['人工审核结论'] ?? '', '')
})
