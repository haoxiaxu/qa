import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { RUNTIME_ROOT as ROOT, resolveCodex } from '../lib/qa-runtime.mjs'
import { startWorkflow, continueWorkflow, taskDirectory, failingCaseIds, foldRunResults, lock, directPlan } from '../workflow/engine.mjs'
import { read, write, digest, buildIndex, documentVersion, inspectReview, validatePlan } from '../workflow/model.mjs'
import { normalizeReport } from '../workflow/execution.mjs'
import { parseArgs } from '../workflow/cli.mjs'
import { runPythonJson, resolvePython } from '../lib/python.mjs'

const parent = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(parent, { recursive: true })
const temp = fs.mkdtempSync(path.join(parent, 'workflow-'))
// 自检产生的任务落到临时目录，不再污染 reports/workflows（那里只放真实批次）。
process.env.QA_TASK_ROOT = path.join(temp, 'workflows')
const doc = path.join(temp, '需求1.8.txt')
fs.writeFileSync(doc, '3.2 成果集市\n点击我要应用后支持取消意向确认\n')
const model = (req) => ({ schemaVersion: 2, module: '成果集市', title: '取消意向确认后停留详情', reqs: [req],
  tier: 'ui', prio: 'P1', dimension: 'positive', fingerprint: `${req}|positive|cancelIntent`, preconditions: ['已登录'], inputs: [],
  steps: [{ id: 'S1', text: '打开意向确认', action: 'open.applyDialog' }, { id: 'S2', text: '取消', action: 'click.cancel' }],
  expected: [{ id: 'E1', text: '弹窗关闭', check: { ref: 'dialog.root', pred: 'hidden' } },
    { id: 'E2', text: '停留详情', check: { ref: '@page', pred: 'urlContains', value: '/achievementfair/detail/' } }], assert: { type: 'ui.expect' } })
function fakeAgent(calls) {
  return async (args) => {
    const dir = path.resolve(args.taskDir, '../..')
    calls.push(args.role)
    if (args.instructions.includes('输出 scope.json')) {
      const document = read(path.join(dir, 'document.json'))
      write(path.join(dir, 'scope.json'), { blocks: document.blocks.map((b, i) => ({ id: b.id, module: i ? 'MARKET' : null, reason: '章节标题' })) })
    } else if (args.instructions.includes('输出 plan.json')) {
      const index = read(path.join(dir, 'index.json'))
      write(path.join(dir, 'plan.json'), { schemaVersion: 1, scenarios: index.requirements.map((r, i) => ({ id: `SCENE-${String(i + 1).padStart(3, '0')}`, title: '取消确认',
        reqs: [r.id], dimension: 'positive', steps: ['打开', '取消'], expected: ['弹窗关闭'], observed: ['测试模拟观察，仅用于工作流单元测试'] })), discrepancies: [] })
    } else if (args.role === 'generator') {
      // 生成阶段按批产出：每批写 generate/batch-N.jsonl，由工作流合并校验。
      const batchDir = path.join(dir, 'generate')
      for (const f of fs.readdirSync(batchDir).filter((x) => x.endsWith('.input.json'))) {
        const n = f.match(/batch-(\d+)\.input\.json/)[1]
        const out = path.join(batchDir, `batch-${n}.jsonl`)
        if (fs.existsSync(out)) continue
        const input = read(path.join(batchDir, f))
        const lines = input.scenarios.map((s, i) => {
          const req = s.reqs[0]
          return JSON.stringify({ ...model(req), title: `取消意向确认后停留详情${n}${i}`, fingerprint: `${req}|positive|cancelIntent${n}${i}` })
        })
        fs.writeFileSync(out, lines.join('\n') + '\n')
      }
    }
  }
}
function fakeExecute(calls, failed = false) {
  return async ({ task, dir, cases }) => {
    calls.push('execute')
    const runId = `unit-${task.runs.length + 1}`, runDir = `runs/${runId}`
    const results = { runId, errors: [], cases: Object.fromEntries(cases.map((c) => [c.id, {
      result: failed ? 'FAIL' : 'PASS', runId, durationMs: 5, evidence: [], error: failed ? '模拟产品缺陷' : '', at: new Date().toISOString() }])) }
    write(path.join(dir, runDir, 'results.json'), { unitTestOnly: true })
    write(path.join(dir, runDir, 'normalized-results.json'), results)
    return { runId, runDir, results }
  }
}
// 单元测试没有可访问的被测站点，快照必然不可用；显式声明 --explore 才允许走现场探索。
const options = () => ({ doc, modules: '成果集市', url: 'http://127.0.0.1:12345', repair: false, explore: true })
const review = (dir) => runPythonJson('scripts/workflow/artifacts.py', ['review', '--source', path.join(dir, 'review.xlsx')])
function edit(file, column, value) {
  const p = resolvePython()
  // openpyxl 会写中间文件；不指定 TEMP 时 Windows 上退回到 cwd，仓库根就会攒出随机名垃圾。
  const r = spawnSync(p.cmd, [...p.pre, 'scripts/tests/workbook-fixture.py', file, 'edit', 'MARKET-001', column, value],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  assert.equal(r.status, 0, r.stderr)
}
// 范围排除是人工签署项：即使只是「章节标题」这类自动排除，也必须在表里被明确确认。
function confirmExclusions(file, decision = '确认排除') {
  const p = resolvePython()
  const r = spawnSync(p.cmd, [...p.pre, 'scripts/tests/workbook-fixture.py', file, 'confirm-exclusions', decision],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  assert.equal(r.status, 0, r.stderr)
}
// 规则级结论同样是人工签署项：没有绑定预期就不能判「通过」。
function signRules(file, decision = '通过', opinion = '', rule = '') {
  const p = resolvePython()
  const r = spawnSync(p.cmd, [...p.pre, 'scripts/tests/workbook-fixture.py', file, 'sign-rules', decision, opinion, rule],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  assert.equal(r.status, 0, r.stderr)
}

/**
 * 直连替身：一条需求、两条规则、一个场景、一条用例。
 * 用例的两个预期分别绑定两条规则——这是「多规则场景不得把全部预期平摊给所有规则」的现场。
 */
function rulesChat() {
  return async ({ label, taskDir }) => {
    if (label.startsWith('scope-')) {
      const document = read(path.join(taskDir, 'document.json'))
      return { content: JSON.stringify({ blocks: document.blocks.map((block, i) => (i === 0
        ? { id: block.id, module: null, reason: '章节标题' }
        : { id: block.id, module: 'MARKET', priority: '高' })) }) }
    }
    if (label.startsWith('rules-')) {
      return { content: JSON.stringify({ rules: [
        { sourceBlock: 'B0002', sourceQuote: '点击我要应用后弹出意向确认', condition: '点击我要应用', expected: '弹出意向确认', basis: 'requirement', status: 'confirmed' },
        { sourceBlock: 'B0002', sourceQuote: '点取消后停留详情页', condition: '点取消', expected: '停留详情页', basis: 'requirement', status: 'confirmed' }] }) }
    }
    if (label.startsWith('plan-')) {
      const index = read(path.join(taskDir, 'index.json'))
      const rules = read(path.join(taskDir, 'rules.json')).rules
      return { content: JSON.stringify({ schemaVersion: 1, scenarios: [{ id: 'SCENE-001', reqs: [index.requirements[0].id],
        rules: rules.map((rule) => rule.id), dimension: 'positive', title: '取消意向确认后停留详情',
        steps: ['打开意向确认', '取消'], expected: ['弹窗关闭', '停留详情'], observed: ['未验证：快照不可达 detail'],
        checks: rules.map((rule) => ({ ruleId: rule.id, check: 'ui.expect', status: '可执行' })) }], ruleGaps: [], discrepancies: [] }) }
    }
    if (label.startsWith('batch-')) {
      const input = read(path.join(taskDir, 'generate', 'batch-1.input.json'))
      const scenario = input.scenarios[0]
      const [first, second] = scenario.rules
      return { content: JSON.stringify({ cases: [{ schemaVersion: 2, module: '成果集市', title: '取消意向确认后停留详情',
        reqs: scenario.reqs, tier: 'ui', prio: 'P1', dimension: 'positive', scenarioId: scenario.id,
        fingerprint: `${scenario.reqs[0]}|positive|cancelIntent`, preconditions: ['已登录'], inputs: [],
        steps: [{ id: 'S1', text: '打开意向确认', action: 'open.applyDialog' }, { id: 'S2', text: '取消', action: 'click.cancel' }],
        expected: [{ id: 'E1', text: '弹窗关闭', check: { ref: 'dialog.root', pred: 'hidden' } },
          { id: 'E2', text: '停留详情', check: { ref: '@page', pred: 'urlContains', value: '/achievementfair/detail/' } }],
        assert: { type: 'ui.expect' },
        checks: { E1: { check: 'ui.expect', ruleId: first }, E2: { check: 'ui.expect', ruleId: second } } }], gaps: [] }) }
    }
    throw new Error(`未预期的模型调用：${label}`)
  }
}
const rulesDoc = () => {
  const file = path.join(temp, '规则1.8.txt')
  fs.writeFileSync(file, '3.2 成果集市\n点击我要应用后弹出意向确认，点取消后停留详情页\n')
  return file
}

test('运行器默认解析项目依赖，显式路径仍可覆盖；未知参数和跳过审核被拒绝', () => {
  assert.equal(resolveCodex({}).source, 'project')
  assert.match(resolveCodex({}).pre[0], /node_modules.*codex/)
  assert.equal(resolveCodex({ CODEX_BIN: 'custom.exe' }).cmd, 'custom.exe')
  assert.throws(() => parseArgs(['start', '--doc', doc, '--approved']), /不能同时批准/)
  assert.throws(() => parseArgs(['continue', '--task', 'x', '--url', 'http://other']), /不能更换/)
  assert.throws(() => parseArgs(['start', '--doc']), /缺少值/)
  assert.equal(documentVersion('产品1.8.docx'), '1.8.0')
})

test('原文逐段溯源，遗漏、重复、错误模块均被拒绝，不相信模型改写的需求文本', () => {
  const source = { blocks: [{ id: 'B0001', text: '需求原文', section: '3.2' }] }
  const task = { version: '1.8.0', modules: ['MARKET'] }
  assert.throws(() => buildIndex(source, { blocks: [] }, task), /遗漏/)
  assert.throws(() => buildIndex(source, { blocks: [{ id: 'B0001', module: 'AI' }] }, task), /未选择/)
  assert.throws(() => buildIndex(source, { blocks: [{ id: 'B0001' }] }, task), /说明原因/)
  const index = buildIndex(source, { blocks: [{ id: 'B0001', module: 'MARKET', text: '模型编造' }] }, task)
  assert.equal(index.requirements[0].text, '需求原文')
  assert.equal(index.requirements[0].id, 'REQ-180-0001-01')
})

test('章节标题与模板字段即使被选中也不生成需求', () => {
  const source = { blocks: [
    { id: 'B0001', text: 'AI助手', section: '' },
    { id: 'B0002', text: '优先级 | 高', section: '' },
    { id: 'B0003', text: '需求描述 | 增加导出历史对话按钮', section: '' },
  ] }
  const task = { version: '1.7.0', modules: ['AI'] }
  const index = buildIndex(source, { blocks: [
    { id: 'B0001', module: 'AI', priority: '高' },
    { id: 'B0002', module: 'AI', priority: '高' },
    { id: 'B0003', module: 'AI', priority: '高' },
  ] }, task)
  assert.equal(index.requirements.length, 1)
  assert.equal(index.requirements[0].blockId, 'B0003')
  assert.equal(index.exclusions.length, 2)
})

test('全流程停在审核点，重复继续不执行；批准冻结用例后执行并回写同一表', async () => {
  const calls = [], deps = { agent: fakeAgent(calls), execute: fakeExecute(calls) }
  const task = await startWorkflow(options(), deps), dir = taskDirectory(task.id)
  assert.equal(task.state, 'AWAITING_REVIEW')
  assert.deepEqual(calls, ['planner', 'planner', 'generator'])
  assert.equal(review(dir).rows[0].执行状态, '未执行')
  await continueWorkflow({ task: task.id }, deps)
  assert.equal(calls.includes('execute'), false)
  confirmExclusions(path.join(dir, 'review.xlsx'))
  const result = await continueWorkflow({ task: task.id, approved: true }, deps)
  assert.equal(result.state, 'COMPLETED')
  assert.equal(review(dir).rows[0].执行状态, 'PASS')
  assert.ok(fs.existsSync(path.join(dir, 'approved.xlsx')))
  assert.ok(fs.existsSync(path.join(dir, 'report.md')))
  await continueWorkflow({ task: task.id }, deps)
  assert.equal(calls.filter((c) => c === 'execute').length, 1)
})

test('审核修改预期后重新编译并再次暂停，不执行旧模型', async () => {
  const calls = [], deps = { agent: fakeAgent(calls), execute: fakeExecute(calls) }
  const task = await startWorkflow(options(), deps), dir = taskDirectory(task.id)
  edit(path.join(dir, 'review.xlsx'), '预期结果', '审核人更改的预期')
  const revised = await continueWorkflow({ task: task.id, approved: true }, deps)
  assert.equal(revised.state, 'AWAITING_REVIEW')
  assert.equal(revised.revision, 2)
  assert.equal(calls.includes('execute'), false)
  assert.ok(fs.existsSync(path.join(dir, 'review-r1.xlsx')))
  assert.ok(fs.existsSync(path.join(dir, 'review-feedback.json')))
})

test('结果回写失败时保留批次并可重试，不重复执行测试', async () => {
  const calls = [], deps = { agent: fakeAgent(calls), execute: fakeExecute(calls), backfill: () => { throw new Error('模拟 Excel 被占用') } }
  const task = await startWorkflow(options(), deps)
  confirmExclusions(path.join(taskDirectory(task.id), 'review.xlsx'))
  await assert.rejects(continueWorkflow({ task: task.id, approved: true }, deps), /Excel 被占用/)
  const failed = read(path.join(taskDirectory(task.id), 'task.json'))
  assert.equal(failed.resumeStage, 'SYNCING')
  await continueWorkflow({ task: task.id }, { agent: deps.agent, execute: deps.execute })
  assert.equal(calls.filter((c) => c === 'execute').length, 1)
})

test('真实失败保留 FAIL；首版默认关闭 healer，不修改源码或预期', async () => {
  const calls = [], deps = { agent: fakeAgent(calls), execute: fakeExecute(calls, true) }
  const task = await startWorkflow({ ...options(), repair: true }, deps)
  confirmExclusions(path.join(taskDirectory(task.id), 'review.xlsx'))
  const result = await continueWorkflow({ task: task.id, approved: true }, deps)
  assert.equal(result.state, 'COMPLETED_WITH_FAILURES')
  assert.equal(result.runs.length, 1)
  assert.equal(calls.at(-1), 'execute')
  assert.equal(review(taskDirectory(task.id)).rows[0].执行状态, 'FAIL')
})

test('需求或已批准表被改写时阻止执行', async () => {
  const calls = [], deps = { agent: fakeAgent(calls), execute: fakeExecute(calls) }
  const task = await startWorkflow(options(), deps), dir = taskDirectory(task.id)
  const index = read(path.join(dir, 'index.json'))
  index.requirements[0].text = '审批前篡改需求'
  write(path.join(dir, 'index.json'), index)
  confirmExclusions(path.join(dir, 'review.xlsx'))
  await assert.rejects(continueWorkflow({ task: task.id, approved: true }, deps), /绑定文件已变化/)
  assert.equal(calls.includes('execute'), false)
})

test('已执行任务可以重新修订审核，旧审批、报告和执行批次完整保留', async () => {
  const calls = [], deps = {agent:fakeAgent(calls),execute:fakeExecute(calls)}
  const task = await startWorkflow(options(),deps), dir = taskDirectory(task.id)
  confirmExclusions(path.join(dir,'review.xlsx'))
  const done = await continueWorkflow({task:task.id,approved:true},deps)
  assert.equal(done.runs.length,1)
  const revised = await continueWorkflow({task:task.id,revise:true},deps)
  assert.equal(revised.state,'AWAITING_REVIEW');assert.equal(revised.approval,null)
  assert.equal(revised.runs.length,0);assert.equal(revised.previousRevisions[0].runs.length,1)
  assert.ok(fs.existsSync(path.join(dir,'report-r1.md')))
  assert.ok(fs.existsSync(path.join(dir,'runs','unit-1','normalized-results.json')))
})

test('结果判定不把 expected failure、跳过、重试、漏跑和报告错误当通过', () => {
  const make = (status = 'passed', expectedStatus = 'passed', count = 1) => ({ errors: [], suites: [{ specs: [{
    title: 'MARKET-001 测试', ok: true, tests: [{ status: 'expected', expectedStatus, results: Array.from({ length: count }, () => ({ status })) }] }] }] })
  const cases = [{ id: 'MARKET-001' }]
  assert.equal(normalizeReport(make(), cases, 'x').cases['MARKET-001'].result, 'PASS')
  assert.equal(normalizeReport(make('failed', 'failed'), cases, 'x').cases['MARKET-001'].result, 'FAIL')
  assert.equal(normalizeReport(make('skipped'), cases, 'x').cases['MARKET-001'].result, 'SKIP')
  assert.equal(normalizeReport(make('passed', 'passed', 2), cases, 'x').cases['MARKET-001'].result, 'FAIL')
  const missing = normalizeReport({ suites: [] }, cases, 'x')
  assert.equal(missing.cases['MARKET-001'].result, 'NOT_RUN')
  assert.ok(missing.errors.length)
})

test('失败续跑只挑 FAIL 编号，复测结果按批次折叠后不丢首轮通过', () => {
  const first = { cases: { 'MARKET-001': { result: 'PASS' }, 'MARKET-002': { result: 'FAIL' }, 'MARKET-003': { result: 'FAIL' }, 'MARKET-004': { result: 'SKIP' } } }
  assert.deepEqual(failingCaseIds(first), ['MARKET-002', 'MARKET-003'])
  assert.deepEqual(failingCaseIds({}), [])
  const retest = { cases: { 'MARKET-002': { result: 'PASS' }, 'MARKET-003': { result: 'FAIL' } } }
  const folded = foldRunResults([{ results: first }, { results: retest }])
  assert.equal(folded['MARKET-001'].result, 'PASS')
  assert.equal(folded['MARKET-002'].result, 'PASS')
  assert.equal(folded['MARKET-003'].result, 'FAIL')
  assert.equal(folded['MARKET-004'].result, 'SKIP')
  assert.equal(Object.keys(folded).length, 4)
})

test('运行锁识别残留：活进程占用时报错，已退出进程留下时接管并清理', () => {
  const dir = fs.mkdtempSync(path.join(parent, 'lock-'))
  const file = path.join(ROOT, '.runtime/locks', `${path.basename(dir)}.lock`)
  const release = lock(dir)
  assert.ok(fs.existsSync(file))
  assert.throws(() => lock(dir), /运行锁（PID \d+ 正在运行）/)
  release()
  assert.equal(fs.existsSync(file), false)
  // Ctrl-C 中断后留下的锁：PID 已退出，下一次必须接管，而不是让人手工删文件
  fs.writeFileSync(file, JSON.stringify({ pid: 999999, at: new Date().toISOString() }))
  const second = lock(dir)
  assert.ok(fs.existsSync(file))
  second()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('规划直连分批：快照不可达也覆盖全部需求，并留下未验证证据', async () => {
  const dir = fs.mkdtempSync(path.join(parent, 'plan-'))
  const requirements = Array.from({ length: 12 }, (_, i) => ({ id: `REQ-${i + 1}`, module: '成果集市', section: '3.2', text: `需求 ${i + 1}`, priority: '中' }))
  const index = { requirements, notes: [] }
  const snapshot = { pages: [{ key: 'market', module: 'MARKET', entry: '/achievementfair', status: 'unavailable', reason: '连接被拒绝' }] }
  const calls = []
  const chat = async ({ messages }) => {
    const text = messages[messages.length - 1].content
    const ids = [...text.matchAll(/REQ-\d+/g)].map((m) => m[0])
    calls.push(ids.length)
    return { content: JSON.stringify({ schemaVersion: 1,
      scenarios: ids.map((id) => ({ reqs: [id], dimension: 'positive', title: `场景 ${id}`, steps: ['打开页面'], expected: ['符合需求'],
        observed: ['未验证：快照不可达 market（连接被拒绝）'] })), discrepancies: [] }) }
  }
  const plan = await directPlan({ chat, dir, index, snapshot, snapshotError: '' })
  assert.equal(calls.length, 2, '12 条需求按每批 10 条切成 2 批')
  assert.equal(plan.scenarios.length, 12)
  assert.ok(fs.existsSync(path.join(dir, 'plan.json')))
  assert.ok(plan.discrepancies.some((d) => /market/.test(d.observed)), '不可达页面要进 discrepancies')
  assert.ok(plan.scenarios.every((s) => s.observed[0].includes('未验证')))
  assert.doesNotThrow(() => validatePlan(plan, index))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('规则级签署：未签署不能批准；签署后规则结论与审核决定落进报告、summary 与批次追溯', async () => {
  const calls = []
  const deps = { chat: rulesChat(), execute: fakeExecute(calls) }
  const task = await startWorkflow({ doc: rulesDoc(), modules: '成果集市', url: 'http://127.0.0.1:12345', repair: false, explore: true }, deps)
  assert.equal(task.state, 'AWAITING_REVIEW')
  const dir = taskDirectory(task.id)
  const trace = read(path.join(dir, 'rule-trace.json')).rows
  assert.equal(trace.length, 2)
  // 精确映射：E1 只挂规则 01，E2 只挂规则 02，不再「两条规则都有全部预期」
  assert.equal(trace[0].expectedIds, 'MARKET-001/E1')
  assert.equal(trace[1].expectedIds, 'MARKET-001/E2')
  // 排除项未签署 → 先卡在排除；签完排除但规则未签 → 卡在规则，两种情况都不执行
  await assert.rejects(continueWorkflow({ task: task.id, approved: true }, deps), /范围排除审核未通过/)
  confirmExclusions(path.join(dir, 'review.xlsx'))
  await assert.rejects(continueWorkflow({ task: task.id, approved: true }, deps), /规则级审核未通过/)
  assert.equal(calls.includes('execute'), false)
  signRules(path.join(dir, 'review.xlsx'), '通过')
  const done = await continueWorkflow({ task: task.id, approved: true }, deps)
  assert.equal(done.state, 'COMPLETED')
  const approval = read(path.join(dir, `approval-r${done.revision}.json`))
  assert.equal(approval.ruleReview.decisions.length, 2)
  assert.equal(approval.ruleReview.decisions[0].decision, '通过')
  const summary = read(path.join(dir, 'summary.json'))
  assert.equal(summary.rules.summary.PASS, 2)
  assert.equal(summary.rules.rows[0].mappingStatus, 'mapped')
  assert.ok(fs.readFileSync(path.join(dir, 'report.md'), 'utf8').includes('## 规则级结论'))
  const run = done.runs.at(-1)
  const traceability = read(path.join(dir, run.runDir, 'traceability.json'))
  assert.equal(traceability.rules.length, 2)
  assert.equal(traceability.ruleSummary.PASS, 2)
})

test('规则被判不通过时阻止批准，理由写进错误信息', async () => {
  const deps = { chat: rulesChat(), execute: fakeExecute([]) }
  const task = await startWorkflow({ doc: rulesDoc(), modules: '成果集市', url: 'http://127.0.0.1:12345', repair: false, explore: true }, deps)
  const dir = taskDirectory(task.id)
  confirmExclusions(path.join(dir, 'review.xlsx'))
  signRules(path.join(dir, 'review.xlsx'), '不通过', '断言只验了弹窗关闭，没验停留详情')
  await assert.rejects(continueWorkflow({ task: task.id, approved: true }, deps), /人工判定不通过.*没验停留详情/)
  assert.equal(read(path.join(dir, 'task.json')).state, 'FAILED')
})

test('输入含公式前缀的业务文本写作 Excel 字符串', () => {
  const payload = path.join(temp, 'literal.json'), file = path.join(temp, 'literal.xlsx')
  write(payload, { version: '1.8.0', requirements: [], rows: [{ 用例编号: 'MARKET-001', 用例标题: '=1+1' }], notes: [] })
  runPythonJson('scripts/workflow/artifacts.py', ['workbook', '--source', payload, '--target', file])
  assert.equal(runPythonJson('scripts/workflow/artifacts.py', ['review', '--source', file]).rows[0].用例标题, '=1+1')
})
