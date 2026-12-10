/**
 * AI 生产链路的质量校验（第二阶段 PR 2A）。
 *
 * 这一组测试只针对「可信度」本身，不依赖被测环境、不调模型、不跑用例：
 *   规则依据/状态必须显式、图片未解析不能确认、排除项必须人工确认、
 *   场景与用例/缺口一一对应、预期 ID 必须落到真实断言、跨页面能力必须拒绝、
 *   覆盖映射参与审批哈希、缺口不能被计成 PASS。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeRuleBatch, validateRules } from '../workflow/rules.mjs'
import { inspectExclusions, inspectReview, inspectRuleTrace, validatePlan } from '../workflow/model.mjs'
import { projectCaseModel } from '../../src/domain/case-model.mjs'
import { buildCoverageMap, validateCoverageMap, ruleVerdict, ruleVerdicts, traceSummary, ruleTraceRows, validateCapabilityOwnership, checkMatchesAssert } from '../workflow/trace.mjs'
import { immutableHashes, foldRunResults } from '../workflow/engine.mjs'
import { promptVersionOf, promptVersionRecord, promptVersionKey } from '../workflow/prompt-versions.mjs'
import { verifyFileHash } from '../workflow/execution.mjs'
import { write, digest } from '../workflow/model.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify/ai-quality-'))

const block = { id: 'B0001', text: '需求描述 | 点击“我要应用”后弹出意向确认，点取消后停留在详情页' }
const batchContext = () => ({ requirementIds: ['REQ-1'], ownedBy: new Map([['B0001', 'REQ-1']]), blocks: [block] })
const ruleOf = (over = {}) => ({ sourceBlock: 'B0001', sourceQuote: '点击“我要应用”后弹出意向确认',
  condition: '点击我要应用', expected: '弹出意向确认', basis: 'requirement', status: 'confirmed', ...over })

// ── 任务 A：规则依据与状态必须显式 ──────────────────────────────

test('规则缺 basis 时整批拒绝，不再默认成 requirement', () => {
  assert.throws(() => normalizeRuleBatch([ruleOf({ basis: undefined })], batchContext()), /basis 必须明确/)
})

test('规则缺 status 时整批拒绝，不再默认成 confirmed', () => {
  assert.throws(() => normalizeRuleBatch([ruleOf({ status: undefined })], batchContext()), /status 必须明确/)
})

test('inference + confirmed 被拒绝：模型推断不能直接当验收标准', () => {
  assert.throws(() => normalizeRuleBatch([ruleOf({ basis: 'inference', status: 'confirmed' })], batchContext()), /不能标 confirmed/)
})

test('sourceQuote 不在原文块中时拒绝，防止模型改写需求', () => {
  assert.throws(() => normalizeRuleBatch([ruleOf({ sourceQuote: '原文里没有这句话' })], batchContext()), /sourceQuote 不在/)
})

test('每条需求至少一条规则，整批漏掉需求同样拒绝', () => {
  const context = { requirementIds: ['REQ-1', 'REQ-2'], ownedBy: new Map([['B0001', 'REQ-1'], ['B0002', 'REQ-2']]),
    blocks: [block, { id: 'B0002', text: '需求描述 | 另一个需求' }] }
  assert.throws(() => normalizeRuleBatch([ruleOf()], context), /需求 REQ-2 没有拆出规则/)
})

// ── 任务 B：图片证据保守确认 ────────────────────────────────────

test('图片存在但未做视觉解析时，依赖图片的规则不能标 confirmed', () => {
  const imageBlock = { id: 'B0001', text: '"如图"所示，弹窗包含方向单选与确定按钮',
    imageRefs: [{ relationId: 'rId9', name: 'image1.png', exported: true, analyzed: false }], imageAnalyzed: false }
  const context = { requirementIds: ['REQ-1'], ownedBy: new Map([['B0001', 'REQ-1']]), blocks: [imageBlock] }
  assert.throws(() => normalizeRuleBatch([ruleOf({ sourceQuote: '如图', condition: '打开弹窗', expected: '包含方向单选' })], context), /图片未解析/)
  // 标 toConfirm 并写清原因后可以入库：缺口可见，但不会冒充已确认。
  const ok = normalizeRuleBatch([{ ...ruleOf({ sourceQuote: '如图', condition: '打开弹窗', expected: '包含方向单选' }),
    status: 'toConfirm', reason: '图片未解析' }], context)
  assert.equal(ok[0].status, 'toConfirm')
  assert.equal(ok[0].imageEvidence.analyzed, false)
  assert.equal(ok[0].imageEvidence.dependent, true)
})

test('图片只导出文件不算已理解：validateRules 同样拦住 confirmed', () => {
  const imageBlock = { id: 'B0001', text: '"如图"所示，弹窗包含方向单选', imageRefs: [{ relationId: 'rId9', name: 'a.png', exported: true }] }
  const document = { blocks: [imageBlock] }
  const index = { requirements: [{ id: 'REQ-1', blockId: 'B0001', context: [] }] }
  const rules = [{ id: 'RULE-0001-01', requirementId: 'REQ-1', sourceBlock: 'B0001', sourceQuote: '如图',
    condition: '打开', expected: '包含单选', basis: 'requirement', status: 'confirmed', reason: '' }]
  assert.throws(() => validateRules({ rules }, document, index), /图片未解析/)
})

// ── 任务 C：范围排除人工审核 ────────────────────────────────────

const indexWithExclusion = () => ({ requirements: [{ id: 'REQ-1', text: '需求' }],
  exclusions: [{ blockId: 'B0001', text: '3.2 成果集市', reason: '章节标题，非可测试需求' }] })

test('范围排除项遗漏时拒绝：索引里的排除必须逐条出现在审核表', () => {
  assert.throws(() => inspectExclusions({ exclusions: [] }, indexWithExclusion()), /范围排除对照」为空/)
  assert.throws(() => inspectExclusions({ exclusions: [{ 原文块编号: 'B9999', 人工审核结论: '确认排除' }] }, indexWithExclusion()),
    /没有出现在「范围排除对照」/)
})

test('范围排除未确认时阻止正式执行；判定纳入需求则要求重新划分范围', () => {
  const pending = { exclusions: [{ 原文块编号: 'B0001', 人工审核结论: '待确认' }] }
  assert.throws(() => inspectExclusions(pending, indexWithExclusion()), /必须明确选择「确认排除」/)
  const include = { exclusions: [{ 原文块编号: 'B0001', 人工审核结论: '纳入需求' }] }
  assert.throws(() => inspectExclusions(include, indexWithExclusion()), /重新调整需求范围/)
  const confirmed = { exclusions: [{ 原文块编号: 'B0001', 人工审核结论: '确认排除', 审核意见: '确认是标题' }] }
  assert.equal(inspectExclusions(confirmed, indexWithExclusion()).confirmed.length, 1)
})

test('批准时排除项未签署，inspectReview 直接阻止（不只是提示）', () => {
  const model = { schemaVersion: 2, id: 'MARKET-001', module: '成果集市', title: '取消意向确认', reqs: ['REQ-1'],
    tier: 'ui', prio: 'P1', dimension: 'positive', fingerprint: 'REQ-1|positive|cancel', preconditions: [], inputs: [],
    steps: [{ id: 'S1', text: '打开', action: 'open.applyDialog' }],
    expected: [{ id: 'E1', text: '关闭', check: { ref: 'dialog.root', pred: 'hidden' } }],
    assert: { type: 'ui.expect', setup: [{ action: 'open.applyDialog' }], checks: [{ ref: 'dialog.root', pred: 'hidden' }] } }
  const review = { rows: [{ ...projectCaseModel(model), 用例编号: 'MARKET-001', 模型定义: JSON.stringify(model) }],
    coverage: [], exclusions: [{ 原文块编号: 'B0001', 人工审核结论: '' }] }
  assert.throws(() => inspectReview(review, indexWithExclusion()), /范围排除审核未通过/)
})

test('人工修改预期时先回到重编译，不被排除签署卡住', () => {
  const model = { schemaVersion: 2, id: 'MARKET-001', module: '成果集市', title: '取消意向确认', reqs: ['REQ-1'],
    tier: 'ui', prio: 'P1', dimension: 'positive', fingerprint: 'REQ-1|positive|cancel', preconditions: [], inputs: [],
    steps: [{ id: 'S1', text: '打开', action: 'open.applyDialog' }],
    expected: [{ id: 'E1', text: '关闭', check: { ref: 'dialog.root', pred: 'hidden' } }],
    assert: { type: 'ui.expect', setup: [{ action: 'open.applyDialog' }], checks: [{ ref: 'dialog.root', pred: 'hidden' }] } }
  const review = { rows: [{ 用例编号: 'MARKET-001', 模型定义: JSON.stringify(model), 预期结果: '人工改过的预期' }], coverage: [],
    exclusions: [{ 原文块编号: 'B0001', 人工审核结论: '' }] }
  const result = inspectReview(review, indexWithExclusion())
  assert.equal(result.changes.length, 1)
  assert.equal(result.exclusions.length, 0)
})

// ── 任务 D：规则 → 场景 → 用例 → 断言 ──────────────────────────

const rules = [{ id: 'RULE-0001-01', requirementId: 'REQ-1', sourceBlock: 'B0001', sourceQuote: '点击“我要应用”',
  condition: '点击我要应用', expected: '弹窗关闭', basis: 'requirement', status: 'confirmed', checks: ['ui.expect'] }]
const scenarioOf = (over = {}) => ({ id: 'SCENE-001', reqs: ['REQ-1'], rules: ['RULE-0001-01'], title: '取消确认',
  dimension: 'positive', steps: ['打开', '取消'], expected: ['弹窗关闭'], observed: ['观察'],
  checks: [{ ruleId: 'RULE-0001-01', check: 'ui.expect', status: '可执行' }], ...over })
const indexOf = () => ({ requirements: [{ id: 'REQ-1', text: '需求' }] })
const caseOf = (over = {}) => ({ id: 'MARKET-001', reqs: ['REQ-1'], fingerprint: 'REQ-1|positive|cancel', title: '取消确认',
  steps: [{ id: 'S1', text: '打开', action: 'open.applyDialog' }],
  expected: [{ id: 'E1', text: '弹窗关闭', check: { ref: 'dialog.root', pred: 'hidden' } }],
  assert: { type: 'ui.expect', setup: [{ action: 'open.applyDialog' }], checks: [{ ref: 'dialog.root', pred: 'hidden' }] }, ...over })
const mapOf = (over = {}) => ({ schemaVersion: 1, cases: { 'MARKET-001': {
  scenarioId: 'SCENE-001', assertType: 'ui.expect', expected: { E1: { check: 'ui.expect', ref: 'dialog.root', pred: 'hidden' } }, ...over } } })

test('场景引用未知规则时拒绝', () => {
  const plan = { schemaVersion: 1, scenarios: [scenarioOf({ rules: ['RULE-9999-01'], checks: [{ ruleId: 'RULE-9999-01', check: 'ui.expect', status: '可执行' }] })], discrepancies: [] }
  assert.throws(() => validatePlan(plan, indexOf(), { rules }), /未知规则/)
})

test('规则没有场景也没有缺口登记时拒绝', () => {
  const extra = { ...rules[0], id: 'RULE-0001-02' }
  const plan = { schemaVersion: 1, scenarios: [scenarioOf()], discrepancies: [] }
  assert.throws(() => validatePlan(plan, indexOf(), { rules: [...rules, extra] }), /没有对应场景/)
  // 显式登记缺口后允许通过：缺口必须可见，但不能静默消失。
  const withGap = { ...plan, ruleGaps: [{ ruleId: 'RULE-0001-02', requirementId: 'REQ-1', reason: '该规则依赖邮件通道，缺环境' }] }
  assert.doesNotThrow(() => validatePlan(withGap, indexOf(), { rules: [...rules, extra] }))
})

test('场景既没有用例也没有缺口时拒绝；缺口登记后放行', () => {
  const plan = { schemaVersion: 1, scenarios: [scenarioOf(), scenarioOf({ id: 'SCENE-002' })], discrepancies: [] }
  const context = { cases: [caseOf()], plan, rules, gaps: [], requirements: indexOf().requirements }
  assert.throws(() => validateCoverageMap(mapOf(), context), /场景 SCENE-002 既没有用例也没有缺口/)
  const withGap = { ...context, gaps: [{ scenarioId: 'SCENE-002', ruleIds: ['RULE-0001-01'], kind: 'missingCapability', requiredCapability: 'mail:channel' }] }
  assert.doesNotThrow(() => validateCoverageMap(mapOf(), withGap))
})

test('用例映射到不存在的场景时拒绝', () => {
  const plan = { schemaVersion: 1, scenarios: [scenarioOf()], discrepancies: [] }
  assert.throws(() => validateCoverageMap(mapOf({ scenarioId: 'SCENE-999' }), { cases: [caseOf()], plan, rules, gaps: [], requirements: indexOf().requirements }),
    /不存在的场景/)
})

test('映射引用不存在的预期 ID 时拒绝', () => {
  const plan = { schemaVersion: 1, scenarios: [scenarioOf()], discrepancies: [] }
  const map = mapOf()
  map.cases['MARKET-001'].expected.E9 = { check: 'ui.expect', ref: 'dialog.root', pred: 'hidden' }
  assert.throws(() => validateCoverageMap(map, { cases: [caseOf()], plan, rules, gaps: [], requirements: indexOf().requirements }),
    /不存在的预期 E9/)
})

test('映射里的 ref/pred 与实际断言不一致时拒绝，不能只比 assert.type', () => {
  const plan = { schemaVersion: 1, scenarios: [scenarioOf()], discrepancies: [] }
  assert.throws(() => validateCoverageMap(mapOf({ expected: { E1: { check: 'ui.expect', ref: 'dialog.root', pred: 'visible' } } }),
    { cases: [caseOf()], plan, rules, gaps: [], requirements: indexOf().requirements }), /pred=visible 与实际 hidden 不一致/)
})

test('具名 Oracle 的检查必须属于该解释器已登记的能力', () => {
  const named = caseOf({ expected: [{ id: 'E1', text: '分流', verifies: 'ui.intentDialog' }],
    assert: { type: 'ui.intentDialog', outcome: 'normal', action: 'apply' } })
  assert.equal(checkMatchesAssert('ui.intentDialog.structure', named).ok, true)
  assert.equal(checkMatchesAssert('ui.intentDialog.route', named).ok, false)
  assert.equal(checkMatchesAssert('ui.intentRoute.route', named).ok, false)
})

test('coverage-map 参与审批哈希：映射被改写后审批失效', () => {
  const dir = path.join(temp, 'hash')
  const files = ['document.json', 'index.json', 'rules.json', 'plan.json', 'coverage-plan.json', 'coverage-map.json', 'capability-gaps.json']
  for (const file of files) write(path.join(dir, file), { file })
  const hashes = immutableHashes(dir)
  assert.deepEqual(Object.keys(hashes).sort(), [...files].sort())
  write(path.join(dir, 'coverage-map.json'), { changed: true })
  assert.throws(() => verifyFileHash(path.join(dir, 'coverage-map.json'), hashes['coverage-map.json']), /绑定文件已变化/)
})

test('不允许跨页面引用 Action 和 Ref', () => {
  const catalog = { pages: ['detail'], actions: [{ action: 'click.cancel', page: 'detail' }, { action: 'open.applyDialog', page: 'detail' }], refs: [{ ref: 'dialog.root', page: 'detail' }] }
  const allowed = { allowedPages: ['assistant'] }
  assert.throws(() => validateCapabilityOwnership([caseOf()], catalog, allowed), /不在本批允许的页面/)
  // 同一页面的能力仍可通过：不是禁止引用，而是禁止跨页面冒用。
  assert.doesNotThrow(() => validateCapabilityOwnership([caseOf()], catalog, { allowedPages: ['detail'] }))
})

test('规则缺口不能被计成 PASS', () => {
  const gapRow = ruleVerdict({ status: '缺能力', reason: '缺邮件通道', accepted: true })
  assert.equal(gapRow.verdict, 'GAP')
  assert.equal(gapRow.accepted, true)
  assert.equal(ruleVerdict({ status: '缺场景', reason: '没有场景' }).verdict, 'GAP')
  assert.equal(ruleVerdict({ status: '待确认', reason: '图片未解析' }).verdict, '待确认')
  // SKIP/BLOCKED/NOT_RUN 是「未执行」，既不是 FAIL 也不是 PASS（PR 4A / A3）
  assert.equal(ruleVerdict({ status: '可执行', caseIds: ['MARKET-001'], results: { 'MARKET-001': { result: 'SKIP' } } }).verdict, 'NOT_RUN')
  assert.equal(ruleVerdict({ status: '可执行', caseIds: ['MARKET-001'], results: { 'MARKET-001': { result: 'BLOCKED' } } }).verdict, 'NOT_RUN')
  assert.equal(ruleVerdict({ status: '可执行', caseIds: ['MARKET-001'], results: { 'MARKET-001': { result: 'PASS' } } }).verdict, 'PASS')
  const summary = traceSummary([gapRow, ruleVerdict({ status: '缺场景' }), ruleVerdict({ status: '可执行', caseIds: ['MARKET-001'], results: {} })])
  assert.equal(summary.PASS, undefined)
  assert.equal(summary.GAP, 2)
})

test('buildCoverageMap 按 fingerprint 落 scenarioId 与 ref/pred，编号错位可被发现', () => {
  const map = buildCoverageMap({ cases: [caseOf()],
    mapping: [{ fingerprint: 'REQ-1|positive|cancel', scenarioId: 'SCENE-001' }],
    checks: [{ fingerprint: 'REQ-1|positive|cancel', checks: { E1: 'ui.expect' } }] })
  assert.equal(map.cases['MARKET-001'].scenarioId, 'SCENE-001')
  assert.equal(map.cases['MARKET-001'].expected.E1.pred, 'hidden')
  assert.equal(map.cases['MARKET-001'].expected.E1.ref, 'dialog.root')
  assert.equal(digest(map).length, 64)
})

test('图片依赖不能靠声明绕过：原文提到图示却没有内嵌图片时，声明 false 被拒绝', () => {
  const figureBlock = { id: 'B0001', text: '点击“我要应用”后弹出意向确认，弹窗如上', unresolvedImageRef: true }
  const context = { requirementIds: ['REQ-1'], ownedBy: new Map([['B0001', 'REQ-1']]), blocks: [figureBlock] }
  assert.throws(() => normalizeRuleBatch([ruleOf({ imageDependent: false, status: 'toConfirm', reason: '待确认' })], context),
    /不能靠声明绕过图片证据/)
})

test('规则声明依赖图片且未解析：confirmed 被拒绝，toConfirm 通过并记录声明来源', () => {
  const imageBlock = { id: 'B0001', text: '点击“我要应用”后弹出意向确认', imageRefs: [{ relationId: 'rId3', name: 'b.png', exported: true }] }
  const context = { requirementIds: ['REQ-1'], ownedBy: new Map([['B0001', 'REQ-1']]), blocks: [imageBlock] }
  // 有图未解析一律按依赖处理（PR 4B 收紧），不再依赖「如图」关键词
  assert.throws(() => normalizeRuleBatch([ruleOf({ imageDependent: true })], context), /图片未解析/)
  const ok = normalizeRuleBatch([ruleOf({ imageDependent: true, status: 'toConfirm', reason: '图片未解析' })], context)
  assert.equal(ok[0].imageEvidence.dependent, true)
  assert.equal(ok[0].imageEvidence.declared, true)
  assert.equal(ok[0].imageDependent, true)
})

test('已落盘的图片依赖标记被改写时，validateRules 拒绝', () => {
  const document = { blocks: [{ id: 'B0001', text: '需求描述 | 弹窗如上', imageRefs: [{ relationId: 'r1', name: 'a.png', exported: true }], imageAnalyzed: false }] }
  const index = { requirements: [{ id: 'REQ-1', blockId: 'B0001', context: [] }] }
  const rules = [{ id: 'RULE-0001-01', requirementId: 'REQ-1', sourceBlock: 'B0001', sourceQuote: '弹窗如上',
    condition: '打开', expected: '包含单选', basis: 'requirement', status: 'toConfirm', reason: '图片未解析',
    imageDependent: true, imageEvidence: { blockId: 'B0001', dependent: false } }]
  assert.throws(() => validateRules({ rules }, document, index), /图片依赖标记（false）与图片证据（true）不一致/)
})

// ── 任务 C'：排除项原文/原因不可篡改（PR 3A）────────────────────

test('排除项原文或原因与索引不一致时拒绝，防止「换一段话再签字」', () => {
  const tamperedText = { exclusions: [{ 原文块编号: 'B0001', 原文内容: '3.2 成果集市（已改写）',
    排除原因: '章节标题，非可测试需求', 人工审核结论: '确认排除' }] }
  assert.throws(() => inspectExclusions(tamperedText, indexWithExclusion()), /原文内容」与索引不一致/)
  const tamperedReason = { exclusions: [{ 原文块编号: 'B0001', 原文内容: '3.2 成果集市',
    排除原因: '这段其实不重要', 人工审核结论: '确认排除' }] }
  assert.throws(() => inspectExclusions(tamperedReason, indexWithExclusion()), /排除原因」与索引不一致/)
})

test('排除项重复 blockId 时拒绝，不让后一行静默覆盖前一行', () => {
  const duplicated = { exclusions: [
    { 原文块编号: 'B0001', 原文内容: '3.2 成果集市', 排除原因: '章节标题，非可测试需求', 人工审核结论: '确认排除' },
    { 原文块编号: 'B0001', 原文内容: '3.2 成果集市', 排除原因: '章节标题，非可测试需求', 人工审核结论: '纳入需求' }] }
  assert.throws(() => inspectExclusions(duplicated, indexWithExclusion()), /重复原文块：B0001/)
})

test('规则级签署：不通过阻断、接受缺口必须写原因、无绑定预期不能判通过', () => {
  const trace = [
    { ruleId: 'RULE-0001-01', requirementId: 'REQ-1', coverageStatus: '可执行', mappingStatus: 'mapped', expectedIds: 'MARKET-001/E1' },
    { ruleId: 'RULE-0001-02', requirementId: 'REQ-1', coverageStatus: '缺能力', mappingStatus: 'unmapped', expectedIds: '' }]
  const signed = (rows) => ({ ruleTrace: rows })
  assert.throws(() => inspectRuleTrace(signed([]), trace), /「规则验证对照」为空/)
  assert.throws(() => inspectRuleTrace(signed([{ 规则编号: 'RULE-0001-01', 人工审核结论: '不通过', 审核意见: '没验停留详情' }]), trace),
    /RULE-0001-01 人工判定不通过：没验停留详情/)
  // 可执行规则不能选「接受缺口」：那是把没验过的规则当缺口放过去
  assert.throws(() => inspectRuleTrace(signed([
    { 规则编号: 'RULE-0001-01', 人工审核结论: '接受缺口', 审核意见: '先放过' },
    { 规则编号: 'RULE-0001-02', 人工审核结论: '接受缺口', 审核意见: '缺邮件通道' }]), trace), /不属于缺口/)
  // 接受缺口必须写原因
  assert.throws(() => inspectRuleTrace(signed([
    { 规则编号: 'RULE-0001-01', 人工审核结论: '通过' },
    { 规则编号: 'RULE-0001-02', 人工审核结论: '接受缺口' }]), trace), /接受缺口必须填写原因/)
  const ok = inspectRuleTrace(signed([
    { 规则编号: 'RULE-0001-01', 人工审核结论: '通过' },
    { 规则编号: 'RULE-0001-02', 人工审核结论: '接受缺口', 审核意见: '缺邮件通道，本期不验' }]), trace)
  assert.equal(ok.decisions.length, 2)
  assert.deepEqual(ok.accepted, { 'RULE-0001-02': true })
  // 接受缺口只加 accepted，不改变覆盖状态
  assert.equal(ok.decisions[1].coverageStatus, '缺能力')
})

test('规则级签署：没有任何绑定预期的规则不能判通过', () => {
  const trace = [{ ruleId: 'RULE-0001-01', requirementId: 'REQ-1', coverageStatus: '可执行', mappingStatus: 'unmapped', expectedIds: '' }]
  assert.throws(() => inspectRuleTrace({ ruleTrace: [{ 规则编号: 'RULE-0001-01', 人工审核结论: '通过' }] }, trace),
    /没有任何绑定到它的预期/)
})

// ── 任务 A'：规则 → 预期 的精确映射（PR 3A）─────────────────────

const ruleA = { id: 'RULE-0001-01', requirementId: 'REQ-1', sourceBlock: 'B0001', sourceQuote: '点击“我要应用”',
  condition: '点击我要应用', expected: '弹窗关闭', basis: 'requirement', status: 'confirmed', checks: ['ui.expect'] }
const ruleB = { ...ruleA, id: 'RULE-0001-02', condition: '取消后停留', expected: 'URL 停在详情页' }
const twoRuleScenario = () => scenarioOf({ rules: [ruleA.id, ruleB.id], checks: [
  { ruleId: ruleA.id, check: 'ui.expect', status: '可执行' },
  { ruleId: ruleB.id, check: 'ui.expect', status: '可执行' }] })
const twoExpectedCase = () => caseOf({ expected: [
  { id: 'E1', text: '弹窗关闭', check: { ref: 'dialog.root', pred: 'hidden' } },
  { id: 'E2', text: '停留详情', check: { ref: '@page', pred: 'urlContains', value: '/detail/' } }] })
const twoRuleMap = (bindA = 'RULE-0001-01', bindB = 'RULE-0001-02') => ({ schemaVersion: 1, cases: { 'MARKET-001': {
  scenarioId: 'SCENE-001', assertType: 'ui.expect', expected: {
    E1: { check: 'ui.expect', ref: 'dialog.root', pred: 'hidden', ...(bindA ? { ruleId: bindA } : {}) },
    E2: { check: 'ui.expect', ref: '@page', pred: 'urlContains', value: '/detail/', ...(bindB ? { ruleId: bindB } : {}) } } } } })
const coverageOfTwo = () => ({ rules: [
  { ruleId: ruleA.id, status: '可执行', checks: ['ui.expect'] }, { ruleId: ruleB.id, status: '可执行', checks: ['ui.expect'] }] })

test('多规则场景：预期未声明 ruleId 时拒绝，不能把全部预期关联给所有规则', () => {
  const plan = { schemaVersion: 1, scenarios: [twoRuleScenario()], discrepancies: [] }
  const context = { cases: [twoExpectedCase()], plan, rules: [ruleA, ruleB], gaps: [], requirements: indexOf().requirements, coverage: coverageOfTwo() }
  assert.throws(() => validateCoverageMap(twoRuleMap('', ''), context), /必须逐条声明所属 ruleId/)
  // 只声明一半同样拒绝：剩下的预期仍然无法归属。
  assert.throws(() => validateCoverageMap(twoRuleMap(ruleA.id, ''), context), /E2 必须逐条声明所属 ruleId/)
})

test('多规则场景：声明归属后 ruleTraceRows 只把预期挂给对应规则', () => {
  const plan = { schemaVersion: 1, scenarios: [twoRuleScenario()], discrepancies: [] }
  const context = { cases: [twoExpectedCase()], plan, rules: [ruleA, ruleB], gaps: [], requirements: indexOf().requirements, coverage: coverageOfTwo() }
  const map = twoRuleMap()
  assert.doesNotThrow(() => validateCoverageMap(map, context))
  const rows = ruleTraceRows({ rules: [ruleA, ruleB], plan, coveragePlan: coverageOfTwo(), coverageMap: map,
    cases: [twoExpectedCase()], requirements: indexOf().requirements })
  assert.equal(rows[0].expectedIds, 'MARKET-001/E1')
  assert.equal(rows[1].expectedIds, 'MARKET-001/E2')
  assert.equal(rows[0].mappingStatus, 'mapped')
})

test('可执行规则没有任何绑定预期时拒绝：规则与断言映射不真实', () => {
  const plan = { schemaVersion: 1, scenarios: [twoRuleScenario()], discrepancies: [] }
  const map = twoRuleMap(ruleA.id, ruleA.id)
  const context = { cases: [twoExpectedCase()], plan, rules: [ruleA, ruleB], gaps: [], requirements: indexOf().requirements, coverage: coverageOfTwo() }
  assert.throws(() => validateCoverageMap(map, context), /RULE-0001-02 标了可执行.*没有任何预期绑定/)
})

test('规则级结论：未执行与 SKIP/BLOCKED 都记 NOT_RUN，真实 FAIL 才记 FAIL，人工接受缺口不改 GAP', () => {
  const trace = [{ ruleId: 'RULE-0001-01', requirementId: 'REQ-1', caseIds: 'MARKET-001', mappingStatus: 'mapped', expectedIds: 'MARKET-001/E1' },
    { ruleId: 'RULE-0001-02', requirementId: 'REQ-1', caseIds: 'MARKET-002', mappingStatus: 'mapped', expectedIds: 'MARKET-002/E1' },
    { ruleId: 'RULE-0001-03', requirementId: 'REQ-1', caseIds: '', mappingStatus: 'unmapped' }]
  const coverage = { rules: [{ ruleId: 'RULE-0001-01', status: '可执行' }, { ruleId: 'RULE-0001-02', status: '可执行' },
    { ruleId: 'RULE-0001-03', status: '缺能力', reason: '缺邮件通道' }] }
  const rows = ruleVerdicts({ trace, coverage, results: { 'MARKET-002': { result: 'SKIP' } }, accepted: { 'RULE-0001-03': true } })
  assert.equal(rows[0].verdict, 'NOT_RUN')
  assert.equal(rows[1].verdict, 'NOT_RUN', 'SKIP 不得被统计成 FAIL')
  assert.equal(rows[2].verdict, 'GAP')
  assert.equal(rows[2].accepted, true)
  const summary = traceSummary(rows)
  assert.equal(summary.PASS, undefined)
  assert.deepEqual(summary, { NOT_RUN: 2, GAP: 1 })
})

// ── 任务 E'：Prompt 版本四阶段独立（PR 3A）──────────────────────

test('Prompt 版本四阶段独立管理：阶段齐全、格式合法、组合键稳定', () => {
  const record = promptVersionRecord()
  assert.deepEqual(Object.keys(record).sort(), ['generator', 'planner', 'rules', 'scope'])
  for (const version of Object.values(record)) assert.match(version, /^\d{4}-\d{2}-\d{2}\.\d+$/)
  assert.throws(() => promptVersionOf('unknown'), /未知 Prompt 阶段/)
  assert.equal(promptVersionOf('generator'), record.generator)
  assert.match(promptVersionKey(), /^scope@.*\+rules@.*\+planner@.*\+generator@/)
})

// ── 装配：规则 → 规划 → 覆盖 → 审核表（真实生成链路，模型用替身）────────────

test('生成链路：coverage-map 先于最终校验产出，审核表带排除/规则对照/图片证据页', async () => {
  const { generateWorkbook } = await import('../workflow/engine.mjs')
  const { buildCoverage } = await import('../workflow/coverage.mjs')
  const { runPythonJson } = await import('../lib/python.mjs')
  const dir = path.join(temp, 'wiring')
  const requirement = { id: 'REQ-180-0001-01', blockId: 'B0001', version: '1.8.0', section: '3.2',
    module: '成果集市', prefix: 'MARKET', text: '点击“我要应用”后弹出意向确认，点取消后停留详情页', priority: '高', context: [] }
  write(path.join(dir, 'document.json'), { blocks: [{ id: 'B0001', text: requirement.text, imageRefs: [{ relationId: 'rId1', name: 'shot.png' }] }],
    images: [], unresolvedImages: [] })
  write(path.join(dir, 'index.json'), { schemaVersion: 1, version: '1.8.0', requirements: [requirement],
    exclusions: [{ blockId: 'B0000', text: '3.2 成果集市', reason: '章节标题，非可测试需求' }], notes: [] })
  const rule = { id: 'RULE-0001-01', requirementId: requirement.id, sourceBlock: 'B0001',
    sourceQuote: '点击“我要应用”后弹出意向确认', condition: '点击我要应用', expected: '弹窗关闭',
    basis: 'requirement', status: 'confirmed', reason: '', checks: ['ui.expect'] }
  write(path.join(dir, 'rules.json'), { schemaVersion: 1, rules: [rule] })
  const scenario = { id: 'SCENE-001', reqs: [requirement.id], rules: [rule.id], dimension: 'positive', title: '取消意向确认',
    steps: ['打开意向确认', '取消'], expected: ['弹窗关闭', '停留详情'], observed: ['快照：detail 页可访问'],
    checks: [{ ruleId: rule.id, check: 'ui.expect', status: '可执行' }] }
  const plan = { schemaVersion: 1, scenarios: [scenario], ruleGaps: [], discrepancies: [] }
  write(path.join(dir, 'plan.json'), plan)
  write(path.join(dir, 'coverage-plan.json'), buildCoverage(plan, [rule]))
  write(path.join(dir, 'context.json'), { dataKeys: {} })
  // 规则阶段产出的图片证据（这里用替身写一份，等价于 directRuleExtraction 的输出）
  write(path.join(dir, 'image-evidence.json'), { schemaVersion: 1, items: [{ blockId: 'B0001', hasImage: true,
    analyzed: false, unresolved: false, ruleIds: [rule.id], note: '图片仅导出文件，未做 OCR/视觉解析',
    refs: [{ relationId: 'rId1', name: 'shot.png', analyzed: false }] }] })
  const task = { schemaVersion: 1, id: 'unit-wiring', state: 'PLANNED', version: '1.8.0', modules: ['MARKET'],
    baseUrl: 'http://127.0.0.1:1', revision: 0, runs: [], maxRepairs: 0, headed: false, createdAt: new Date().toISOString() }
  write(path.join(dir, 'task.json'), task)
  const model = { schemaVersion: 2, module: '成果集市', title: '取消意向确认后停留详情',
    reqs: [requirement.id], tier: 'ui', prio: 'P1', dimension: 'positive',
    fingerprint: `${requirement.id}|positive|cancelIntent`, preconditions: ['已登录'], inputs: [],
    steps: [{ id: 'S1', text: '打开意向确认', action: 'open.applyDialog' }, { id: 'S2', text: '取消', action: 'click.cancel' }],
    expected: [{ id: 'E1', text: '弹窗关闭', check: { ref: 'dialog.root', pred: 'hidden' } },
      { id: 'E2', text: '停留详情', check: { ref: '@page', pred: 'urlContains', value: '/achievementfair/detail/' } }],
    assert: { type: 'ui.expect' } }
  const chat = async () => ({ content: JSON.stringify({ cases: [{ ...model, scenarioId: 'SCENE-001',
    checks: { E1: 'ui.expect', E2: 'ui.expect' } }], gaps: [] }) })
  await generateWorkbook(dir, task, { chat, env: process.env })
  // 映射在校验前落盘，且记录的是真实 ref/pred，不是只有 type
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'coverage-map.json'), 'utf8'))
  assert.equal(map.cases['MARKET-001'].scenarioId, 'SCENE-001')
  assert.equal(map.cases['MARKET-001'].expected.E2.value, '/achievementfair/detail/')
  const payload = JSON.parse(fs.readFileSync(path.join(dir, 'workbook-data.json'), 'utf8'))
  assert.equal(payload.exclusions.length, 1)
  assert.equal(payload.ruleTrace.length, 1)
  assert.equal(payload.ruleTrace[0].scenarioIds, 'SCENE-001')
  assert.equal(payload.ruleTrace[0].caseIds, 'MARKET-001')
  // 排除项默认未签署：生成阶段只摆缺口，签署发生在批准阶段
  const review = runPythonJson('scripts/workflow/artifacts.py', ['review', '--source', path.join(dir, 'review.xlsx')])
  assert.equal(review.exclusions[0]['原文块编号'], 'B0000')
  assert.equal(review.exclusions[0]['人工审核结论'] ?? '', '')
  assert.equal(review.ruleTrace[0]['规则编号'], 'RULE-0001-01')
  assert.equal(payload.imageEvidence.length, 1)
  assert.equal(payload.imageEvidence[0].analyzed, false)
})

// ── PR 4A / A3：规则级结论与历史批次 ────────────────────────────

test('规则级 PASS 需要映射真实且每条用例跑齐', () => {
  const mapped = { status: '可执行', caseIds: ['A'], mappingStatus: 'mapped', results: { A: { result: 'PASS' } } }
  assert.equal(ruleVerdict({ ...mapped, mappingStatus: 'unmapped' }).verdict, 'GAP', '映射状态不是 mapped 的规则不能 PASS')
  assert.equal(ruleVerdict({ ...mapped, caseIds: [] }).verdict, 'GAP', '没有绑定预期的规则不能 PASS')
  assert.equal(ruleVerdict(mapped).verdict, 'PASS')
  assert.equal(ruleVerdict({ status: '可执行', mappingStatus: 'mapped', caseIds: ['A', 'B'],
    results: { A: { result: 'PASS' }, B: { result: 'SKIP' } } }).verdict, 'NOT_RUN', '没有跑齐不能判通过')
  assert.equal(ruleVerdict({ status: '可执行', mappingStatus: 'mapped', caseIds: ['A', 'B'],
    results: { A: { result: 'PASS' }, B: { result: 'FAIL' } } }).verdict, 'FAIL', '任一真实 FAIL 即 FAIL')
  const summary = traceSummary([
    ruleVerdict(mapped),
    ruleVerdict({ status: '可执行', caseIds: ['C'], results: { C: { result: 'NOT_RUN' } } }),
    ruleVerdict({ status: '可执行', caseIds: ['D'], results: { D: { result: 'BLOCKED' } } })
  ])
  assert.equal(summary.PASS, 1)
  assert.equal(summary.NOT_RUN, 2)
  assert.equal(summary.FAIL, undefined, '未执行不得被统计成 FAIL')
})

test('历史执行批次不被后续结果覆盖：折叠新批次不影响旧批次快照', () => {
  const run1 = { runId: '1', results: { cases: { A: { result: 'PASS' } } } }
  const run2 = { runId: '2', results: { cases: { A: { result: 'FAIL' }, B: { result: 'PASS' } } } }
  const folded = foldRunResults([run1, run2])
  assert.equal(folded.A.result, 'FAIL')
  assert.equal(folded.B.result, 'PASS')
  // 旧批次本身仍是当时那份结果，没有被折叠写回
  assert.equal(run1.results.cases.A.result, 'PASS')
  assert.equal(run1.results.cases.B, undefined)
  assert.notEqual(folded, run1.results.cases)
})
