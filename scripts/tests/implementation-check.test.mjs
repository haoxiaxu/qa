/**
 * WP5-D Lite 实现核对单元测试。
 * 覆盖任务书第十四节：三态判断护栏、固定数据证据规则、需求外行为、UNKNOWN 兜底、
 * 源码路径有效性、原始需求/预期不可改、Excel 兼容、人工决定读取与三路执行映射、
 * 旧任务兼容、AI 失败留痕、真实核对结果进入现有回归/回填链路。
 * 全部使用替身与临时目录，不访问真实站点、不消耗模型配额。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { read, write, digest } from '../workflow/model.mjs'
import { runPythonJson, resolvePython } from '../lib/python.mjs'
import { startWorkflow, continueWorkflow, taskDirectory } from '../workflow/engine.mjs'
import { preflight } from '../workflow/preflight.mjs'
import { normalizeReport, generateSpecs } from '../workflow/execution.mjs'
import {
  runImplementationCheck, inspectImplementation, validateAssessments, collectSourceFacts,
  resolveModuleKey, modulePages, parseCheckArgs, applyImplementationSheet, IMPLEMENTATION_SHEET,
} from '../workflow/implementation-check.mjs'

const parent = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(parent, { recursive: true })
const temp = fs.mkdtempSync(path.join(parent, 'impl-check-'))
process.env.QA_TASK_ROOT = path.join(temp, 'workflows')
const ARTIFACTS = 'scripts/workflow/artifacts.py'
const FIXTURE = 'scripts/tests/implementation-fixture.py'

function fixture(args) {
  const p = resolvePython()
  const r = spawnSync(p.cmd, [...p.pre, FIXTURE, ...args], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp },
  })
  assert.equal(r.status, 0, r.stderr || r.stdout)
  return r.stdout.trim()
}
const reviewOf = (file) => runPythonJson(ARTIFACTS, ['review', '--source', file])
const sheetsOf = (file) => fixture([file, 'sheets']).split(',')

// 批准前的人工签署（复用既有工作簿夹具）：范围排除确认 + 规则级结论签署。
function signForApproval(file) {
  const p = resolvePython()
  for (const args of [['confirm-exclusions', '确认排除'], ['sign-rules', '通过', '', '']]) {
    const r = spawnSync(p.cmd, [...p.pre, 'scripts/tests/workbook-fixture.py', file, ...args], {
      cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp },
    })
    assert.equal(r.status, 0, r.stderr || r.stdout)
  }
}

/** 合成一个 AWAITING_REVIEW 任务目录（Activity 模块、一条动态查询规则、一条用例）。 */
function makeCheckTask(name) {
  const dir = path.join(temp, name)
  fs.mkdirSync(dir, { recursive: true })
  const requirements = [{ id: 'REQ-181-0001-01', module: '活动管理', text: '活动列表支持按标题关键词动态查询对应活动', blockId: 'B0001', section: '3.1', priority: '高' }]
  const rules = [{ id: 'RULE-0001', requirementId: 'REQ-181-0001-01', sourceBlock: 'B0001', sourceQuote: requirements[0].text,
    condition: '输入标题关键词查询', expected: '返回与关键词匹配的活动', basis: 'requirement', status: 'confirmed' }]
  const cases = [{ id: 'ACTIVITY-001', module: '活动管理', title: '关键词动态查询活动', reqs: ['REQ-181-0001-01'],
    tier: 'ui', prio: 'P1', dimension: 'positive', fingerprint: 'REQ-181-0001-01|positive|search', preconditions: ['已登录'], inputs: [],
    steps: [{ id: 'S1', text: '输入关键词查询', action: 'open.applyDialog' }],
    expected: [{ id: 'E1', text: '返回与关键词匹配的活动', check: { ref: '@page', pred: 'urlContains', value: '/activityList' } }],
    assert: { type: 'ui.expect' } }]
  write(path.join(dir, 'task.json'), { id: name, state: 'AWAITING_REVIEW', baseUrl: 'http://127.0.0.1:12345',
    version: '1.8.1', modules: ['ACTIVITY'], revision: 1, runs: [] })
  write(path.join(dir, 'index.json'), { requirements, exclusions: [], notes: [] })
  write(path.join(dir, 'rules.json'), { rules })
  write(path.join(dir, 'models.json'), cases)
  write(path.join(dir, 'workbook-data.json'), { version: '1.8.1', requirements, notes: [], rows: [{
    用例编号: 'ACTIVITY-001', 所属模块: '活动管理', 需求出处: 'REQ-181-0001-01', 需求摘要: requirements[0].text,
    用例标题: cases[0].title, 端层: 'ui', 优先级: 'P1', 测试维度: 'positive', 前置条件: '已登录',
    测试步骤: '输入关键词查询', 输入数据: '', 预期结果: cases[0].expected[0].text, 验证方式: 'ui.expect',
    写操作: '否', 审核结论: '', 审核意见: '', 模型定义: JSON.stringify(cases[0]) }] })
  runPythonJson(ARTIFACTS, ['workbook', '--source', path.join(dir, 'workbook-data.json'), '--target', path.join(dir, 'review.xlsx')])
  return dir
}

/** 只读探测替身：identical=true 模拟「任何输入都返回同一批数据」。 */
const probeStub = (identical) => async ({ pages }) => ({
  ran: true, pages, results: pages.slice(0, 1).map((page) => ({
    id: page.id, path: page.path,
    baseline: { observed: true, status: 200, code: 0, recordCount: 4, signature: 'sig-A', firstRow: '活动A', postData: '{}' },
    probes: [
      { input: '5G', observed: true, status: 200, code: 0, recordCount: 4, signature: identical ? 'sig-A' : 'sig-B', firstRow: '活动A', requestContainsInput: true, identicalToBaseline: identical },
      { input: '工业', observed: true, status: 200, code: 0, recordCount: 4, signature: identical ? 'sig-A' : 'sig-C', firstRow: '活动B', requestContainsInput: true, identicalToBaseline: identical },
      { input: '绝对不存在的成果XYZ', observed: true, status: 200, code: 0, recordCount: identical ? 4 : 0, signature: identical ? 'sig-A' : 'sig-empty', firstRow: '', requestContainsInput: true, identicalToBaseline: identical },
    ],
  })),
})
const chatReturning = (fn) => async ({ messages }) => ({ content: JSON.stringify(fn(JSON.parse(messages[1].content))) })
const probeFactId = (payload) => payload.facts.find((fact) => fact.kind === 'probe').id

// ---------- 参数与模块解析 ----------

test('模块别名解析与命令行参数校验', () => {
  assert.equal(resolveModuleKey('Activity'), 'ACTIVITY')
  assert.equal(resolveModuleKey('活动管理'), 'ACTIVITY')
  assert.equal(resolveModuleKey('activity'), 'ACTIVITY')
  assert.throws(() => resolveModuleKey('NoSuchModule'), /未知模块/)
  assert.deepEqual(parseCheckArgs(['--task', 't1', '--module', 'Activity']), { probe: true, task: 't1', module: 'Activity' })
  assert.equal(parseCheckArgs(['--task', 't1', '--module', 'Activity', '--no-probe']).probe, false)
  assert.equal(parseCheckArgs(['--task', 't1', '--module', 'Activity', '--source-root', 'D:/src']).sourceRoot, 'D:/src')
  assert.throws(() => parseCheckArgs(['--module', 'Activity']), /--task/)
  assert.throws(() => parseCheckArgs(['--task', 't1']), /--module/)
  assert.throws(() => parseCheckArgs(['--task', 't1', '--module', 'Activity', '--bogus']), /未知参数/)
})

test('只圈定当前模块页面，不做全平台扫描', () => {
  const registry = read(path.join(ROOT, 'config/site/pages.json'))
  const pages = modulePages(registry.pages, 'ACTIVITY')
  assert.ok(pages.length > 0 && pages.length < 20, `Activity 候选页面应少量聚焦，实际 ${pages.length}`)
  assert.ok(pages.some((page) => page.id === 'platform.ActivityList'))
  assert.ok(pages.every((page) => /activity/i.test([page.id, page.path, page.name, page.component].join(' '))
    || ['任务中心'].includes(page.title)))
  assert.ok(!pages.some((page) => /patent/i.test(page.id)))
})

// ---------- 源码证据边界 ----------

test('不存在的源码路径不能作为有效证据，也不能据此判未实现', () => {
  const missing = collectSourceFacts({ sourceRoot: path.join(temp, '不存在的源码目录'), pages: [], key: 'ACTIVITY' })
  assert.equal(missing.available, false)
  assert.deepEqual(missing.facts, [])
  const none = collectSourceFacts({ sourceRoot: null, pages: [], key: 'ACTIVITY' })
  assert.equal(none.available, false)
  // 只有「检索未命中」这类负面证据时，GAP_FOUND 必须降级 UNKNOWN
  const units = [{ ruleId: 'RULE-0001', requirementId: 'REQ-1', caseIds: ['ACTIVITY-001'] }]
  const facts = [{ id: 'SRC:miss', kind: 'source', negative: true, detail: '检索未命中' }]
  const { assessments } = validateAssessments([{ ruleId: 'RULE-0001', result: 'GAP_FOUND', problem: '源码里找不到实现', evidence: ['SRC:miss'] }], units, facts)
  assert.equal(assessments[0].result, 'UNKNOWN')
})

test('源码可访问时定向摘录 API 调用与固定数据线索', () => {
  const root = path.join(temp, 'fake-source')
  fs.mkdirSync(path.join(root, 'src/views/activityManage'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src/views/activityManage/index.vue'),
    'const res = await queryActivityPage(params)\nconst mockList = [{ id: 1, title: "固定活动" }]\n')
  const pages = [{ id: 'platform.ActivityList', component: '../web/src/views/activityManage/index.vue', apis: [{ name: 'queryActivityPage', url: '/api/activity/queryActivityPage' }] }]
  const result = collectSourceFacts({ sourceRoot: root, pages, key: 'ACTIVITY' })
  assert.equal(result.available, true)
  assert.ok(result.facts.some((fact) => fact.api === 'queryActivityPage' && fact.positive))
  assert.ok(result.facts.some((fact) => fact.suspect === 'fixed-data'))
})

// ---------- 三态判断护栏 ----------

const UNITS = [{ ruleId: 'RULE-0001', requirementId: 'REQ-1', caseIds: ['ACTIVITY-001'] }]
const probeFact = (over = {}) => ({ id: 'PROBE:p:0', kind: 'probe', positive: true, identicalToBaseline: true, requestContainsInput: true, ...over })

test('不同输入响应相同但无其他佐证时不得判定固定数据（UNKNOWN）', () => {
  const facts = [probeFact(), { id: 'PROBE:p:1', kind: 'probe', positive: true, identicalToBaseline: true, requestContainsInput: true }]
  const { assessments } = validateAssessments([{ ruleId: 'RULE-0001', result: 'GAP_FOUND', problem: '疑似固定数据返回', evidence: ['PROBE:p:0', 'PROBE:p:1'], confidence: 'HIGH' }], UNITS, facts)
  assert.equal(assessments[0].result, 'UNKNOWN')
  assert.match(assessments[0].problem, /不足以判定固定数据/)
})

test('响应相同 + 源码固定数组线索时可以判 GAP_FOUND', () => {
  const facts = [probeFact(), { id: 'SRC:1', kind: 'source', suspect: 'fixed-data', detail: 'return [{...}]' }]
  const { assessments } = validateAssessments([{ ruleId: 'RULE-0001', result: 'GAP_FOUND', problem: '疑似固定数组代替动态查询', evidence: ['PROBE:p:0', 'SRC:1'], confidence: 'HIGH' }], UNITS, facts)
  assert.equal(assessments[0].result, 'GAP_FOUND')
  assert.equal(assessments[0].confidence, 'HIGH')
})

test('不同输入产生不同输出支持 NO_OBVIOUS_GAP；无正面证据则 UNKNOWN', () => {
  const facts = [probeFact({ identicalToBaseline: false })]
  const ok = validateAssessments([{ ruleId: 'RULE-0001', result: 'NO_OBVIOUS_GAP', problem: '', evidence: ['PROBE:p:0'] }], UNITS, facts)
  assert.equal(ok.assessments[0].result, 'NO_OBVIOUS_GAP')
  const registryOnly = [{ id: 'REG:p', kind: 'registry', detail: '页面存在' }]
  const downgraded = validateAssessments([{ ruleId: 'RULE-0001', result: 'NO_OBVIOUS_GAP', problem: '', evidence: ['REG:p'] }], UNITS, registryOnly)
  assert.equal(downgraded.assessments[0].result, 'UNKNOWN')
})

test('非法结论、无效证据引用、证据不足都落到 UNKNOWN，不编造', () => {
  const facts = [probeFact()]
  const { assessments, notes } = validateAssessments([
    { ruleId: 'RULE-0001', result: 'PASS', problem: 'x', evidence: ['PROBE:p:0'] },
  ], UNITS, facts)
  assert.equal(assessments[0].result, 'UNKNOWN')
  const noEvidence = validateAssessments([{ ruleId: 'RULE-0001', result: 'GAP_FOUND', problem: '功能缺失', evidence: ['编造的id'] }], UNITS, facts)
  assert.equal(noEvidence.assessments[0].result, 'UNKNOWN')
  assert.ok(noEvidence.notes.some((note) => /无效证据引用/.test(note)))
  assert.ok(notes.length >= 1)
})

// ---------- 人工决定读取 ----------

const ACTIVE = [{ id: 'ACTIVITY-001' }, { id: 'ACTIVITY-002' }, { id: 'ACTIVITY-003' }]
const implRow = (over = {}) => ({ ruleId: 'RULE-0001', caseId: 'ACTIVITY-001', 'AI核对结果': 'GAP_FOUND', '发现的问题': '疑似固定返回', '人工决定': '', '人工意见': '', ...over })

test('无实现核对数据时返回 null（旧任务行为不变）', () => {
  assert.equal(inspectImplementation([], { active: ACTIVE }), null)
  assert.equal(inspectImplementation(undefined, { active: ACTIVE }), null)
})

test('GAP_FOUND 默认仍是 AUTO；DEFER 必须填原因；非法决定与越界用例被拒绝', () => {
  const auto = inspectImplementation([implRow()], { active: ACTIVE })
  assert.equal(auto.decisions['ACTIVITY-001'].decision, 'AUTO')
  const manual = inspectImplementation([implRow({ '人工决定': 'MANUAL', '人工意见': '弹窗需人工核对' })], { active: ACTIVE })
  assert.equal(manual.decisions['ACTIVITY-001'].decision, 'MANUAL')
  assert.deepEqual(manual.manual, ['ACTIVITY-001'])
  assert.throws(() => inspectImplementation([implRow({ '人工决定': 'DEFER' })], { active: ACTIVE }), /暂缓原因/)
  const defer = inspectImplementation([implRow({ '人工决定': 'DEFER', '人工意见': '本轮环境账号未就绪' })], { active: ACTIVE })
  assert.equal(defer.decisions['ACTIVITY-001'].decision, 'DEFER')
  assert.equal(defer.deferred[0].reason, '本轮环境账号未就绪')
  assert.throws(() => inspectImplementation([implRow({ '人工决定': 'SKIP' })], { active: ACTIVE }), /非法/)
  assert.throws(() => inspectImplementation([implRow({ caseId: 'ACTIVITY-999' })], { active: ACTIVE }), /审批清单之外/)
  // 已被审核「不执行」的用例不参与决定合并
  const excluded = inspectImplementation([implRow({ caseId: 'ACTIVITY-002', '人工决定': 'DEFER', '人工意见': 'x' })], { active: ACTIVE, excluded: [{ id: 'ACTIVITY-002' }] })
  assert.deepEqual(excluded.decisions, {})
})

test('同一用例多行决定取最保守：DEFER > MANUAL > AUTO', () => {
  const rows = [implRow({ '人工决定': 'AUTO' }), implRow({ ruleId: 'RULE-0002', '人工决定': 'MANUAL', '人工意见': '人工' }), implRow({ ruleId: 'RULE-0003', '人工决定': 'DEFER', '人工意见': '暂缓原因' })]
  const result = inspectImplementation(rows, { active: ACTIVE })
  assert.equal(result.decisions['ACTIVITY-001'].decision, 'DEFER')
})

// ---------- 执行映射（preflight + normalizeReport + generateSpecs） ----------

test('AUTO 进自动化、MANUAL/DEFER 被现有 BLOCKED 机制拦下且不算 PASS', () => {
  const dir = path.join(temp, 'exec-map')
  fs.mkdirSync(dir, { recursive: true })
  const cases = [
    { id: 'ACTIVITY-001', tier: 'ui', prio: 'P1', assert: { type: 'ui.expect' }, steps: [], expected: [] },
    { id: 'ACTIVITY-002', tier: 'ui', prio: 'P1', assert: { type: 'ui.expect' }, steps: [], expected: [] },
    { id: 'ACTIVITY-003', tier: 'ui', prio: 'P1', assert: { type: 'ui.expect' }, steps: [], expected: [] },
  ]
  const env = { TOKEN: 'unit-token', AUTO_LOGIN: '1' }
  write(path.join(dir, 'implementation-decisions.json'), { decisions: {
    'ACTIVITY-002': { decision: 'MANUAL', reason: '人工核对弹窗' },
    'ACTIVITY-003': { decision: 'DEFER', reason: '本轮暂缓：账号未就绪' },
  } })
  const { blocked } = preflight({ dir, cases, env })
  assert.ok(!blocked['ACTIVITY-001'], 'AUTO 用例不应被阻塞')
  assert.ok(blocked['ACTIVITY-002'].reasons.some((reason) => /人工测试/.test(reason)))
  assert.equal(blocked['ACTIVITY-002'].category, 'MANUAL')
  assert.ok(blocked['ACTIVITY-003'].reasons.some((reason) => /本轮暂缓：账号未就绪/.test(reason)))
  assert.equal(blocked['ACTIVITY-003'].category, 'DEFERRED')
  generateSpecs(dir, cases.filter((item) => !blocked[item.id]))
  const specs = fs.readdirSync(path.join(dir, 'specs')).filter((file) => file.endsWith('.spec.ts'))
  const content = specs.map((file) => fs.readFileSync(path.join(dir, 'specs', file), 'utf8')).join('\n')
  assert.match(content, /ACTIVITY-001/)
  assert.ok(!content.includes('ACTIVITY-002') && !content.includes('ACTIVITY-003'), 'MANUAL/DEFER 不得生成 Playwright spec')
  const report = { suites: [{ specs: [{ title: 'ACTIVITY-001 关键词查询 @P1 @ui', ok: false, tests: [{ results: [{ status: 'failed', duration: 5, attachments: [] }] }] }] }] }
  const results = normalizeReport(report, cases, 'unit-run', blocked)
  assert.equal(results.cases['ACTIVITY-001'].result, 'FAIL')
  assert.equal(results.cases['ACTIVITY-002'].result, 'BLOCKED')
  assert.equal(results.cases['ACTIVITY-002'].failureCategory, 'MANUAL')
  assert.equal(results.cases['ACTIVITY-003'].result, 'BLOCKED')
  assert.equal(results.cases['ACTIVITY-003'].failureCategory, 'DEFERRED')
  assert.match(results.cases['ACTIVITY-003'].error, /本轮暂缓：账号未就绪/)
  assert.ok(Object.values(results.cases).every((item) => item.result !== 'PASS' || item.id === 'ACTIVITY-001'))
})

test('没有实现核对决定文件时 preflight 行为与旧版一致', () => {
  const dir = path.join(temp, 'exec-legacy')
  fs.mkdirSync(dir, { recursive: true })
  const cases = [{ id: 'ACTIVITY-001', tier: 'ui', prio: 'P1', assert: { type: 'ui.expect' }, steps: [], expected: [] }]
  const { blocked } = preflight({ dir, cases, env: { TOKEN: 'unit-token', AUTO_LOGIN: '1' } })
  assert.deepEqual(blocked, {})
})

// ---------- 核对编排（合成任务 + 替身） ----------

test('核对写入现有 review.xlsx：保留原有 Sheet、不改原始需求与用例、默认 AUTO、记录需求外行为', async () => {
  const dir = makeCheckTask('check-happy')
  const before = reviewOf(path.join(dir, 'review.xlsx'))
  const sheetsBefore = sheetsOf(path.join(dir, 'review.xlsx'))
  const modelsHash = digest(fs.readFileSync(path.join(dir, 'models.json')))
  const indexHash = digest(fs.readFileSync(path.join(dir, 'index.json')))
  const { record, counts } = await runImplementationCheck({ task: dir, module: 'Activity' }, {
    probe: probeStub(true),
    chat: chatReturning((payload) => ({
      assessments: payload.units.map((unit) => ({ ruleId: unit.ruleId, requirementId: unit.requirementId, caseIds: unit.caseIds,
        result: 'GAP_FOUND', problem: '关键词B与不存在关键词仍返回相同4条活动（测试替身）', implemented: '页面与查询接口存在', missing: '动态过滤',
        evidence: [probeFactId(payload)], confidence: 'MEDIUM', extraBehavior: '发现自动保存草稿（测试替身）', suggestion: '保留原始搜索用例，用不同输入验证' })),
      extraBehaviors: [{ behavior: '发现自动保存草稿（测试替身）', evidence: [probeFactId(payload)], needsHumanConfirm: true }],
    })),
  })
  assert.equal(record.state, 'COMPLETED')
  assert.equal(counts.GAP_FOUND, 1)
  assert.deepEqual(record.relatedCaseIds, ['ACTIVITY-001'])
  assert.ok(record.assessmentHash)
  const after = reviewOf(path.join(dir, 'review.xlsx'))
  assert.deepEqual(after.rows, before.rows, '用例总表不得被核对修改')
  assert.deepEqual(sheetsOf(path.join(dir, 'review.xlsx')), [...sheetsBefore, IMPLEMENTATION_SHEET])
  assert.equal(digest(fs.readFileSync(path.join(dir, 'models.json'))), modelsHash)
  assert.equal(digest(fs.readFileSync(path.join(dir, 'index.json'))), indexHash)
  const impl = after.implementation
  assert.equal(impl.length, 1)
  assert.equal(impl[0]['人工决定'], 'AUTO', 'GAP_FOUND 不得默认变成 DEFER')
  assert.equal(impl[0]['AI核对结果'], 'GAP_FOUND')
  assert.match(impl[0]['需求外行为'], /自动保存草稿/)
  assert.match(impl[0]['证据'], /PROBE:/)
  assert.equal(record.extraBehaviors.length, 1)
})

test('AI API 失败只留错误记录，不生成假结论、不动 Sheet', async () => {
  const dir = makeCheckTask('check-ai-fail')
  const sheetsBefore = sheetsOf(path.join(dir, 'review.xlsx'))
  await assert.rejects(runImplementationCheck({ task: dir, module: 'Activity' }, {
    probe: probeStub(false),
    chat: async () => { throw new Error('模拟网关 429 配额不足') },
  }), /模拟网关 429/)
  const record = read(path.join(dir, 'implementation-check.json'))
  assert.equal(record.state, 'FAILED')
  assert.match(record.error, /429/)
  assert.deepEqual(record.assessmentResults, [])
  assert.deepEqual(sheetsOf(path.join(dir, 'review.xlsx')), sheetsBefore)
})

test('不存在的源码目录只记 sourceAvailable=false，不产生源码证据', async () => {
  const dir = makeCheckTask('check-bad-source')
  const { record } = await runImplementationCheck({ task: dir, module: 'Activity', sourceRoot: path.join(temp, '没有这个目录'), probe: false }, {
    chat: chatReturning((payload) => ({ assessments: payload.units.map((unit) => ({ ruleId: unit.ruleId, requirementId: unit.requirementId,
      caseIds: unit.caseIds, result: 'UNKNOWN', problem: '证据不足', evidence: [], confidence: 'LOW' })), extraBehaviors: [] })),
  })
  assert.equal(record.sourceAvailable, false)
  assert.ok(!record.evidence.some((fact) => fact.kind === 'source'))
  assert.equal(record.assessmentResults[0].result, 'UNKNOWN')
})

test('人工修改过的 AI 字段与人工决定不被下一次核对覆盖', async () => {
  const dir = makeCheckTask('check-human-edit')
  const run = (result) => runImplementationCheck({ task: dir, module: 'Activity' }, {
    probe: probeStub(false),
    chat: chatReturning((payload) => ({ assessments: payload.units.map((unit) => ({ ruleId: unit.ruleId, requirementId: unit.requirementId,
      caseIds: unit.caseIds, result, problem: '替身结论', evidence: [probeFactId(payload)], confidence: 'MEDIUM' })), extraBehaviors: [] })),
  })
  await run('GAP_FOUND')
  fixture([path.join(dir, 'review.xlsx'), 'set-cell', 'RULE-0001', 'AI核对结果', 'UNKNOWN'])
  fixture([path.join(dir, 'review.xlsx'), 'set-decision', 'ACTIVITY-001', 'MANUAL', '人工核对弹窗'])
  await run('NO_OBVIOUS_GAP')
  const impl = reviewOf(path.join(dir, 'review.xlsx')).implementation
  assert.equal(impl[0]['AI核对结果'], 'UNKNOWN', '人工改过的 AI 结论必须保留')
  assert.equal(impl[0]['人工决定'], 'MANUAL')
  assert.equal(impl[0]['人工意见'], '人工核对弹窗')
})

test('review.xlsx 重建（qa:revise）后通过 carry 找回人工填写', () => {
  const dir = makeCheckTask('check-carry')
  const record = { taskId: 'check-carry', module: 'ACTIVITY', createdAt: new Date().toISOString(), assessmentHash: 'x',
    sheetRows: [{ rowKey: 'RULE-0001', ruleId: 'RULE-0001', caseId: 'ACTIVITY-001', 页面模块: '活动管理', 需求内容: '动态查询',
      AI核对结果: 'GAP_FOUND', 发现的问题: 'p', 已实现范围: '', 未实现范围: '', 证据: '', 可信程度: 'LOW', 需求外行为: '', AI建议: '' }],
    sheetBaseline: { 'RULE-0001': { ruleId: 'RULE-0001', caseId: 'ACTIVITY-001', 页面模块: '活动管理', 需求内容: '动态查询',
      AI核对结果: 'GAP_FOUND', 发现的问题: 'p', 已实现范围: '', 未实现范围: '', 证据: '', 可信程度: 'LOW', 需求外行为: '', AI建议: '' } } }
  applyImplementationSheet(dir, record)
  fixture([path.join(dir, 'review.xlsx'), 'set-decision', 'ACTIVITY-001', 'DEFER', '本轮暂缓：数据未就绪'])
  const old = path.join(dir, 'review-r1.xlsx')
  fs.copyFileSync(path.join(dir, 'review.xlsx'), old)
  // 模拟重建：全新工作簿没有实现核对 Sheet
  runPythonJson(ARTIFACTS, ['workbook', '--source', path.join(dir, 'workbook-data.json'), '--target', path.join(dir, 'review.xlsx')])
  assert.ok(!sheetsOf(path.join(dir, 'review.xlsx')).includes(IMPLEMENTATION_SHEET))
  applyImplementationSheet(dir, record, { carry: old })
  const impl = reviewOf(path.join(dir, 'review.xlsx')).implementation
  assert.equal(impl[0]['人工决定'], 'DEFER')
  assert.equal(impl[0]['人工意见'], '本轮暂缓：数据未就绪')
})

// ---------- 全链路集成（真实 engine + 真实 Excel 往返，执行用替身） ----------

const integrationDoc = () => {
  const file = path.join(temp, '实现核对链路需求.txt')
  fs.writeFileSync(file, '3.2 成果集市\n点击我要应用后弹出意向确认，点取消后停留详情页\n成果列表支持关键词动态查询\n活动通知支持自动保存\n')
  return file
}

function integrationChat() {
  return async ({ label, taskDir }) => {
    if (label.startsWith('scope-')) {
      const document = read(path.join(taskDir, 'document.json'))
      return { content: JSON.stringify({ blocks: document.blocks.map((block, i) => (i === 0
        ? { id: block.id, module: null, reason: '章节标题' }
        : { id: block.id, module: 'MARKET', priority: '高' })) }) }
    }
    if (label.startsWith('rules-')) {
      const index = read(path.join(taskDir, 'index.json'))
      return { content: JSON.stringify({ rules: index.requirements.map((req) => ({ sourceBlock: req.blockId, sourceQuote: req.text,
        condition: '点击我要应用', expected: '弹出意向确认', basis: 'requirement', status: 'confirmed' })) }) }
    }
    if (label.startsWith('plan-')) {
      const index = read(path.join(taskDir, 'index.json'))
      const rules = read(path.join(taskDir, 'rules.json')).rules
      return { content: JSON.stringify({ schemaVersion: 1, scenarios: index.requirements.map((req, i) => ({ id: `SCENE-00${i + 1}`,
        reqs: [req.id], rules: [rules[i].id], dimension: 'positive', title: req.text.slice(0, 20),
        steps: ['打开意向确认', '取消'], expected: ['弹窗关闭', '停留详情'], observed: ['测试模拟观察，仅用于单元测试'],
        checks: [{ ruleId: rules[i].id, check: 'ui.expect', status: '可执行' }] })), ruleGaps: [], discrepancies: [] }) }
    }
    if (label.startsWith('batch-')) {
      const n = label.match(/batch-(\d+)/)[1]
      const input = read(path.join(taskDir, 'generate', `batch-${n}.input.json`))
      return { content: JSON.stringify({ cases: input.scenarios.map((scenario, i) => ({ schemaVersion: 2, module: '成果集市',
        title: `实现核对链路用例${n}-${i}`, reqs: scenario.reqs, tier: 'ui', prio: 'P1', dimension: 'positive', scenarioId: scenario.id,
        fingerprint: `${scenario.reqs[0]}|positive|implite${n}${i}`, preconditions: ['已登录'], inputs: [],
        steps: [{ id: 'S1', text: '打开意向确认', action: 'open.applyDialog' }, { id: 'S2', text: '取消', action: 'click.cancel' }],
        expected: [{ id: 'E1', text: '弹窗关闭', check: { ref: 'dialog.root', pred: 'hidden' } },
          { id: 'E2', text: '停留详情', check: { ref: '@page', pred: 'urlContains', value: '/achievementfair/detail/' } }],
        assert: { type: 'ui.expect' },
        checks: { E1: { check: 'ui.expect', ruleId: scenario.rules[0] }, E2: { check: 'ui.expect', ruleId: scenario.rules[0] } } })), gaps: [] }) }
    }
    throw new Error(`未预期的模型调用：${label}`)
  }
}

/** 贴近真实 executeTask 的替身：真实 preflight 分流 + 真实 normalizeReport，只有浏览器报告是模拟的。 */
function realisticExecute({ failIds = [] } = {}) {
  return async ({ task, dir, cases, env }) => {
    const { blocked } = preflight({ dir, cases, env: { ...env, TOKEN: 'unit-token', AUTO_LOGIN: '1' } })
    const runnable = cases.filter((item) => !blocked[item.id])
    const runId = `unit-${task.runs.length + 1}`, runDir = `runs/${runId}`
    const report = { suites: [{ specs: runnable.map((item) => ({ title: `${item.id} ${item.title} @${item.prio} @${item.tier}`,
      ok: !failIds.includes(item.id), tests: [{ status: 'expected', expectedStatus: 'passed',
        results: [{ status: failIds.includes(item.id) ? 'failed' : 'passed', duration: 5, attachments: [] }] }] })) }] }
    const results = normalizeReport(report, cases, runId, blocked)
    write(path.join(dir, runDir, 'results.json'), { unitTestOnly: true })
    write(path.join(dir, runDir, 'normalized-results.json'), results)
    return { runId, runDir, results }
  }
}

test('全链路：GAP_FOUND 保持 AUTO 执行得真实 FAIL；MANUAL/DEFER 分流留痕；approved.xlsx 保留实现核对', async () => {
  const task = await startWorkflow({ doc: integrationDoc(), version: '1.8', modules: '成果集市', url: 'http://127.0.0.1:12345', repair: false, explore: true },
    { chat: integrationChat(), execute: realisticExecute() })
  assert.equal(task.state, 'AWAITING_REVIEW')
  const dir = taskDirectory(task.id)
  const modelsHash = digest(fs.readFileSync(path.join(dir, 'models.json')))
  const cases = read(path.join(dir, 'models.json'))
  assert.equal(cases.length, 3)
  const [autoCase, manualCase, deferCase] = cases
  const originalExpected = reviewOf(path.join(dir, 'review.xlsx')).rows.find((row) => row['用例编号'] === autoCase.id)['预期结果']
  // AI 核对：关键词查询规则判 GAP_FOUND（固定返回），其余 NO_OBVIOUS_GAP
  await runImplementationCheck({ task: dir, module: 'Market' }, {
    probe: probeStub(true),
    chat: chatReturning((payload) => ({
      assessments: payload.units.map((unit) => {
        const search = unit.requirement.includes('关键词')
        return { ruleId: unit.ruleId, requirementId: unit.requirementId, caseIds: unit.caseIds,
          result: search ? 'GAP_FOUND' : 'NO_OBVIOUS_GAP',
          problem: search ? '不同关键词返回完全相同的结果，疑似固定数据（测试替身）' : '',
          implemented: '页面与接口存在', missing: search ? '动态过滤' : '',
          evidence: [probeFactId(payload)], confidence: 'MEDIUM', suggestion: search ? '保留原始搜索用例，用不同输入验证真实查询' : '' }
      }),
      extraBehaviors: [],
    })),
  })
  // 人工决定：搜索用例（GAP_FOUND）保持 AUTO；第二条 MANUAL；第三条 DEFER 并填原因
  fixture([path.join(dir, 'review.xlsx'), 'set-decision', manualCase.id, 'MANUAL', '需人工核对意向弹窗'])
  fixture([path.join(dir, 'review.xlsx'), 'set-decision', deferCase.id, 'DEFER', '本轮暂缓：自动保存依赖的账号未就绪'])
  signForApproval(path.join(dir, 'review.xlsx'))
  const done = await continueWorkflow({ task: task.id, approved: true },
    { chat: integrationChat(), execute: realisticExecute({ failIds: [autoCase.id] }) })
  assert.ok(['COMPLETED_WITH_FAILURES', 'COMPLETED_WITH_GAPS'].includes(done.state), `状态=${done.state}`)
  // 审批冻结了人工决定；原始用例与预期未被修改
  assert.equal(done.approval.implementationDecisions[manualCase.id].decision, 'MANUAL')
  assert.equal(done.approval.implementationDecisions[deferCase.id].decision, 'DEFER')
  assert.equal(done.approval.implementationDecisions[autoCase.id].decision, 'AUTO')
  assert.equal(digest(fs.readFileSync(path.join(dir, 'models.json'))), modelsHash)
  assert.deepEqual(done.approval.models.map((item) => item.id), cases.map((item) => item.id))
  // approved.xlsx 保留实现核对 Sheet 与人工决定
  const approved = reviewOf(path.join(dir, 'approved.xlsx'))
  assert.ok(approved.implementation.length >= 3)
  const byCase = Object.fromEntries(approved.implementation.map((row) => [String(row.caseId), row]))
  assert.equal(byCase[manualCase.id]['人工决定'], 'MANUAL')
  assert.equal(byCase[deferCase.id]['人工意见'], '本轮暂缓：自动保存依赖的账号未就绪')
  // 三路执行结果：AUTO 真实 FAIL；MANUAL/DEFER BLOCKED 且不算 PASS
  const results = done.runs.at(-1).results.cases
  assert.equal(results[autoCase.id].result, 'FAIL')
  assert.equal(results[manualCase.id].result, 'BLOCKED')
  assert.equal(results[manualCase.id].failureCategory, 'MANUAL')
  assert.equal(results[deferCase.id].result, 'BLOCKED')
  assert.equal(results[deferCase.id].failureCategory, 'DEFERRED')
  assert.match(results[deferCase.id].error, /本轮暂缓/)
  // 清单与留痕
  const manualList = read(path.join(dir, 'manual-test-list.json'))
  assert.deepEqual(manualList.cases.map((item) => item.caseId), [manualCase.id])
  const deferred = read(path.join(dir, 'deferred-cases.json'))
  assert.equal(deferred.cases[0].caseId, deferCase.id)
  assert.match(deferred.cases[0].reason, /本轮暂缓/)
  const report = fs.readFileSync(path.join(dir, 'report.md'), 'utf8')
  assert.match(report, /DEFER/)
  assert.match(report, /本轮暂缓：自动保存依赖的账号未就绪/)
  // 结果真实回填进 review.xlsx（现有回填机制：approved.xlsx 保持冻结快照）
  const backfilled = reviewOf(path.join(dir, 'review.xlsx')).rows
  const rowOf = (id) => backfilled.find((row) => row['用例编号'] === id)
  assert.equal(rowOf(autoCase.id)['执行状态'], 'FAIL')
  assert.match(rowOf(autoCase.id)['执行结果'], /结论：FAIL/)
  assert.equal(rowOf(manualCase.id)['执行状态'], 'BLOCKED')
  assert.equal(rowOf(deferCase.id)['执行状态'], 'BLOCKED')
  assert.equal(rowOf(autoCase.id)['预期结果'], originalExpected, '原始预期不得被修改')
})

test('旧任务没有实现核对 Sheet：批准与执行行为完全不变', async () => {
  const task = await startWorkflow({ doc: integrationDoc(), version: '1.8', modules: '成果集市', url: 'http://127.0.0.1:12345', repair: false, explore: true },
    { chat: integrationChat(), execute: realisticExecute() })
  const dir = taskDirectory(task.id)
  assert.ok(!sheetsOf(path.join(dir, 'review.xlsx')).includes(IMPLEMENTATION_SHEET))
  signForApproval(path.join(dir, 'review.xlsx'))
  const done = await continueWorkflow({ task: task.id, approved: true },
    { chat: integrationChat(), execute: realisticExecute() })
  assert.equal(done.approval.implementationDecisions, null)
  assert.ok(!fs.existsSync(path.join(dir, 'implementation-decisions.json')))
  assert.ok(!fs.existsSync(path.join(dir, 'manual-test-list.json')))
  const results = done.runs.at(-1).results.cases
  assert.equal(Object.values(results).filter((item) => item.result === 'PASS').length, 3)
})