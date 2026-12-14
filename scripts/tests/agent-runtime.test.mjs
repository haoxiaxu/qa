import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawnSync } from 'node:child_process'
import { normalizeCaseModel, projectCaseModel } from '../../src/domain/case-model.mjs'
import { validateDraft } from '../ai/lib.mjs'
import { agentVerdict } from '../workflow/agent-verdict.mjs'
import { executeAgentCase } from '../workflow/agent-executor.mjs'
import { createBrowserTools, BROWSER_TOOLS, writePathAllowed } from '../workflow/browser-tools.mjs'
import { executionPolicy } from '../workflow/execution-policy.mjs'
import { executeTask, workflowEnvironment, normalizeReport } from '../workflow/execution.mjs'
import { callQaChat } from '../lib/qa-ai.mjs'
import { createScreenshotDescriber } from '../workflow/evidence/vision-client.mjs'
import { buildCoverageMap, validateCoverageMap, ruleVerdict } from '../workflow/trace.mjs'
import { read, write, modulesOf, inspectReview } from '../workflow/model.mjs'
import { loadCaseFile } from '../lib/case-source.mjs'
import { definitionHash } from '../lib/case-binding.mjs'
import { runPythonJson, runPython } from '../lib/python.mjs'
import { generateWorkbook } from '../workflow/engine.mjs'
import { buildCoverage } from '../workflow/coverage.mjs'
import { preflight } from '../workflow/preflight.mjs'

const ROOT = path.resolve('.')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify/agent-runtime-'))
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(ROOT, '.runtime/browsers')
const { chromium } = await import('playwright')
const agentVerification = { kind: 'textEquals', targetHint: '收藏状态', value: '已收藏', requiresReload: true }
const makeCase = (extra = {}) => {
  const merged = { schemaVersion: 3, executionMode: 'agent', sideEffects: 'write', identity: 'anonymous',
    id: 'MARKET-901', module: '成果集市', title: '收藏状态刷新后保留', reqs: ['REQ-181-0001-01'], tier: 'ui', prio: 'P1', dimension: 'consistency',
    fingerprint: 'REQ-181-0001-01|consistency|favoritePersist', preconditions: [], inputs: [],
    steps: [{ id: 'S1', text: '收藏样本后刷新页面' }],
    expected: [{ id: 'E1', text: '刷新后同一条成果仍显示已收藏', ruleId: 'RULE-1', verification: agentVerification }], ...extra }
  // 人工用例不参与自动验证：生成时去掉 verification，与真实生成器行为一致。
  if (merged.executionMode === 'manual') merged.expected = (merged.expected || []).map(({ verification, ...rest }) => rest)
  return normalizeCaseModel(merged)
}
const toolCall = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })
const favoriteCalls = () => [toolCall('s1', 'snapshot'), toolCall('c1', 'click', { target: { role: 'button', name: '收藏' } }),
  toolCall('s2', 'snapshot'), toolCall('w1', 'wait', { target: { role: 'status' }, state: 'visible' }), toolCall('s3', 'snapshot'),
  toolCall('r1', 'reload'), toolCall('s4', 'snapshot'), toolCall('check1', 'check', { expectedId: 'E1', target: { role: 'status' }, predicate: 'textEquals' }),
  toolCall('done', 'finish', { reason: '已完成实际检查' })]
const review = { stepsAdequate: true, expected: [{ expectedId: 'E1', adequate: true, checkIds: ['check1'], reason: '同一记录刷新后的状态文本检查' }] }
// U5：服务端持久化必须同时有「业务写接口成功响应」与「刷新后读取」两类证据。
// 单测里的状态显式带上点击时间、写响应与白名单，避免把「刷新后还在」当成持久化。
const persistActions = [{ name: 'click', ok: true, seq: 1, pageId: 1, at: '2026-12-13T00:00:00Z' },
  { name: 'reload', ok: true, seq: 2, pageId: 1, at: '2026-12-13T00:00:02Z' }]
const persistRequests = [{ kind: 'response', method: 'POST', status: 200, path: '/api/favorite', at: '2026-12-13T00:00:01Z' }]
const writePaths = ['/api/favorite']
const persisted = (state = {}) => ({ ...state, actions: persistActions, requests: persistRequests, writePaths })

test('自然语言用例脱离固定能力目录，旧脚本仍按严格契约校验', () => {
  const c = makeCase()
  assert.equal(c.assert, null)
  assert.deepEqual(validateDraft(c, { index: { requirements: [{ id: c.reqs[0] }] }, cases: [] }).errors, [])
  assert.throws(() => makeCase({ schemaVersion: 2 }), /schemaVersion/)
  assert.throws(() => makeCase({ sideEffects: undefined }), /sideEffects/)
  assert.throws(() => makeCase({ assert: { type: 'agent' } }), /固定 assert/)
  assert.throws(() => makeCase({ executionMode: 'manual' }), /manualReason/)
  assert.ok(modulesOf('数据治理').includes('GOVERN'))
})

test('PASS 需要实际检查、逐条映射、完成步骤和刷新后的验证', () => {
  const c = makeCase(), check = { expectedId: 'E1', toolCallId: 'check1', observed: true, passed: true, seq: 3, pageId: 1,
    predicate: 'textEquals', value: '已收藏' }
  const state = persisted({ checks: [check], finished: true, review })
  assert.equal(agentVerdict(c, state).result, 'PASS')
  assert.equal(agentVerdict(c, { ...state, checks: [] }).result, 'INCONCLUSIVE')
  assert.equal(agentVerdict(c, { ...state, actions: [] }).result, 'INCONCLUSIVE')
  assert.equal(agentVerdict(c, { ...state, review: { ...review, stepsAdequate: false } }).result, 'INCONCLUSIVE')
  assert.equal(agentVerdict(c, { ...state, checks: [{ ...check, passed: false }] }).result, 'FAIL')
  assert.equal(agentVerdict(c, { ...state, checks: [{ ...check, passed: false }], review:{...review,stepsAdequate:false} }).result,'INCONCLUSIVE')
  assert.equal(agentVerdict(c, { ...state, actions: [...state.actions, { name: 'requestBlocked' }] }).result, 'INCONCLUSIVE')
  assert.equal(agentVerdict(c, { ...state, review: { ...review, expected: [{ ...review.expected[0], checkIds: ['made-up'] }] } }).result, 'INCONCLUSIVE')
})

test('验证契约决定谓词与预期值，刷新要求只来自 requiresReload', () => {
  const c = makeCase()
  const shot = path.join(temp, 'check.png'); fs.writeFileSync(shot, 'evidence')
  const base = { expectedId: 'E1', toolCallId: 'check1', observed: true, passed: true, seq: 3, pageId: 1,
    predicate: 'textEquals', value: '已收藏', evidence: shot }
  const state = persisted({ checks: [base], finished: true, review, evidenceExists: fs.existsSync })
  assert.equal(agentVerdict(c, state).result, 'PASS')
  // 执行期把预期值改成实际值，检查就变成恒真：契约不一致必须 INCONCLUSIVE。
  assert.equal(agentVerdict(c, { ...state, checks: [{ ...base, value: '未收藏' }] }).result, 'INCONCLUSIVE')
  assert.match(agentVerdict(c, { ...state, checks: [{ ...base, value: '未收藏' }] }).expected[0].reason, /契约/)
  assert.equal(agentVerdict(c, { ...state, checks: [{ ...base, predicate: 'textContains' }] }).result, 'INCONCLUSIVE')
  assert.equal(agentVerdict(c, { ...state, checks: [{ ...base, evidence: path.join(temp, 'missing.png') }] }).result, 'INCONCLUSIVE', '证据文件缺失不能 PASS')
  // 文本里没有「刷新」但契约要求刷新：仍必须有 reload 之后的检查。
  const noText = makeCase({ expected: [{ id: 'E1', text: '再次进入同一成果仍为收藏', ruleId: 'RULE-1',
    verification: { kind: 'textEquals', value: '已收藏', requiresReload: true } }] })
  assert.equal(agentVerdict(noText, { ...state, actions: [] }).result, 'INCONCLUSIVE')
  assert.equal(agentVerdict(noText, state).result, 'PASS')
  // 预期缺契约（历史任务）不能产生 PASS。
  const bare = JSON.parse(JSON.stringify(c)); delete bare.expected[0].verification
  assert.equal(agentVerdict(bare, state).result, 'INCONCLUSIVE')
  assert.match(agentVerdict(bare, state).expected[0].reason, /验证契约/)
})

test('写授权来自测试环境策略，前置检查和运行环境不再互相覆盖', () => {
  const policy = executionPolicy({ ALLOW_WRITE: '1', QA_TEST_ENVIRONMENT: '1', QA_AGENT_AUTH_MODE: 'none' })
  assert.equal(policy.allowWrite, true)
  assert.equal(policy.maxWriteRequests, 8)
  assert.deepEqual(policy.writePaths, [])
  assert.equal(executionPolicy({ ALLOW_WRITE: '1' }).allowWrite, false)
  // 写预算/白名单是冻结策略的一部分，非法配置在批准前就失败。
  assert.equal(executionPolicy({ QA_AGENT_MAX_WRITE_REQUESTS: '3' }).maxWriteRequests, 3)
  assert.throws(() => executionPolicy({ QA_AGENT_MAX_WRITE_REQUESTS: '0' }), /1–50/)
  assert.throws(() => executionPolicy({ QA_AGENT_WRITE_PATHS: 'api/favorite' }), /完整路径/)
  assert.deepEqual(executionPolicy({ QA_AGENT_WRITE_PATHS: '/api/favorite,/api/outcome/*' }).writePaths, ['/api/favorite', '/api/outcome/*'])
  const task = { baseUrl: 'http://127.0.0.1', approval: { executionPolicy: policy } }
  assert.equal(workflowEnvironment(task, temp, { ALLOW_WRITE: '0' }).ALLOW_WRITE, '1')
  task.approval.executionPolicy.allowWrite = false
  assert.equal(workflowEnvironment(task, temp, { ALLOW_WRITE: '1' }).ALLOW_WRITE, '0')
  const blocked = preflight({dir:temp,cases:[makeCase({identity:'viewer'})],env:{VIEWER_TOKEN:'local-viewer',ALLOW_WRITE:'0'}})
  assert.ok(blocked.blocked['MARKET-901'].reasons.some((reason)=>reason.includes('USER_INFO')))
  assert.ok(blocked.blocked['MARKET-901'].reasons.some((reason)=>reason.includes('ALLOW_WRITE')))
  // 历史 Agent 用例没有验证契约：开浏览器之前就拦下，避免带病执行后只得到 INCONCLUSIVE。
  const bare = JSON.parse(JSON.stringify(makeCase())); delete bare.expected[0].verification
  const legacy = normalizeCaseModel(bare, { legacy: true })
  const noContract = preflight({ dir: temp, cases: [legacy], env: { QA_AGENT_AUTH_MODE: 'none', ALLOW_WRITE: '1', QA_TEST_ENVIRONMENT: '1' } })
  assert.ok(noContract.blocked['MARKET-901'].reasons.some((reason) => reason.includes('验证契约')))
})

test('设计追溯保留规则和预期，不能将未验证结果算作通过', () => {
  const c = makeCase(), scenario = { id: 'SC-1', reqs: c.reqs, rules: ['RULE-1'] }
  const map = buildCoverageMap({ cases: [c], mapping: [{ fingerprint: c.fingerprint, scenarioId: 'SC-1' }] })
  assert.equal(map.cases[c.id].expected.E1.ruleId, 'RULE-1')
  assert.doesNotThrow(() => validateCoverageMap(map, { cases: [c], plan: { scenarios: [scenario] }, rules: [{ id: 'RULE-1', requirementId: c.reqs[0] }] }))
  assert.equal(ruleVerdict({ status: '可执行', caseIds: [c.id], results: { [c.id]: { result: 'INCONCLUSIVE' } } }).verdict, 'INCONCLUSIVE')
  map.cases[c.id].expected.E1.ruleId = 'OTHER'
  assert.throws(() => validateCoverageMap(map, { cases: [c], plan: { scenarios: [scenario] } }), /规则/)
})

test('Agent/人工用例经过 Excel 审核、读取、审批哈希及 INCONCLUSIVE 回填', () => {
  const dir = path.join(temp, 'workbook'); fs.mkdirSync(dir)
  const c = makeCase(), manual = makeCase({ id: 'MARKET-902', executionMode: 'manual', manualReason: '需要人工核对视觉', sideEffects: 'read' })
  const payload = path.join(dir, 'payload.json'), file = path.join(dir, 'review.xlsx')
  write(payload, { version: '1.8.1', requirements: [{ id: c.reqs[0], module: c.module, text: '收藏持久化' }], rows: [c, manual].map(projectCaseModel) })
  runPythonJson('scripts/workflow/artifacts.py', ['workbook', '--source', payload, '--target', file])
  const loaded = loadCaseFile({ file, refresh: true })
  assert.deepEqual(loaded.cases.map((item) => item.executionMode), ['agent', 'manual'])
  const reviewed = runPythonJson('scripts/workflow/artifacts.py', ['review', '--source', file])
  // 审核人必须能直接看到「准备怎么证明通过」，而不是只看到自然语言的预期。
  assert.match(String(reviewed.rows[0].验证方式), /textEquals：已收藏/)
  assert.match(String(reviewed.rows[0].验证方式), /刷新后验证/)
  assert.ok(reviewed.rows[1].验证方式 == null || reviewed.rows[1].验证方式 === '', '人工用例不声明自动验证方式')
  assert.equal(inspectReview(reviewed, { requirements: [{ id: c.reqs[0] }] }).changes.length, 0)
  const hash = definitionHash(file), snapshot = path.join(dir, 'approved.xlsx'); fs.copyFileSync(file, snapshot)
  const results = path.join(dir, 'results.json')
  write(results, { cases: { [c.id]: { result: 'INCONCLUSIVE', runId: 'test', error: '证据不足' } } })
  assert.equal(runPython('scripts/case-table/backfill_xlsx.py', ['--xlsx', file, '--snapshot', snapshot, '--expected-definition', hash, '--results', results, '--run', 'test']), 0)
  assert.equal(definitionHash(file), hash)
  assert.equal(runPythonJson('scripts/workflow/artifacts.py', ['review', '--source', file]).rows[0].执行状态, 'INCONCLUSIVE')
  const edited = runPythonJson('scripts/workflow/artifacts.py', ['review', '--source', file])
  edited.rows[0].执行模式 = 'script'
  assert.equal(inspectReview(edited, {requirements:[{id:c.reqs[0]}]}).changes.length, 1)
  // 改验证方式同样等于改执行契约：必须回到重新审核，不能悄悄按新口径执行。
  const tampered = runPythonJson('scripts/workflow/artifacts.py', ['review', '--source', file])
  tampered.rows[0].验证方式 = 'visible'
  assert.equal(inspectReview(tampered, { requirements: [{ id: c.reqs[0] }] }).changes.length, 1)
})

test('无固定 Oracle 的自然语言用例可生成审核表，一个场景允许多个独立测试', async () => {
  const dir = path.join(temp, 'generate'); fs.mkdirSync(dir)
  const c = makeCase(), requirement = { id:c.reqs[0], module:c.module, prefix:'MARKET', text:'收藏并刷新验证状态' }
  const rule = {id:'RULE-1',requirementId:c.reqs[0],status:'confirmed',condition:'有成果样本',expected:'刷新后仍已收藏',sourceBlock:'B0001'}
  const plan = {schemaVersion:1,scenarios:[{id:'SC-1',title:c.title,reqs:c.reqs,rules:['RULE-1'],steps:['收藏并刷新'],expected:['状态保留'],observed:['未验证：本地测试'],checks:[{ruleId:'RULE-1',check:'agent.verify',status:'可执行'}]}]}
  write(path.join(dir,'index.json'),{requirements:[requirement],exclusions:[],notes:[]})
  write(path.join(dir,'rules.json'),{rules:[rule]});write(path.join(dir,'plan.json'),plan)
  write(path.join(dir,'coverage-plan.json'),buildCoverage(plan,[rule]));write(path.join(dir,'context.json'),{dataKeys:{}})
  const chat = async (args) => {
    assert.match(args.messages[0].content,/不要求 Page Object/)
    return {content:JSON.stringify({cases:[{...c,scenarioId:'SC-1'},{...c,title:'另一成果收藏后刷新',fingerprint:`${c.reqs[0]}|consistency|otherFavorite`,scenarioId:'SC-1'}],gaps:[]})}
  }
  const task = {id:'generate-local',version:'1.8.1',modules:['MARKET'],revision:0}
  await generateWorkbook(dir,task,{chat,env:process.env})
  const cases = loadCaseFile({file:path.join(dir,'review.xlsx'),refresh:true}).cases
  assert.equal(cases.length,2);assert.ok(cases.every((item)=>item.executionMode==='agent'&&!item.assert))
  assert.equal(read(path.join(dir,'capability-gaps.json')).gaps.length,0)
})

let server, browser, baseUrl, favorite = false, writeCount = 0, credentialRequests = 0, ignoreWrite = false
test.before(async () => {
  server = http.createServer(async (req, res) => {
    if (req.headers.token || req.headers.authorization) credentialRequests++
    if (req.url === '/favorite' && req.method === 'POST') { writeCount++; if (!ignoreWrite) favorite = true; res.end('{}'); return }
    if (req.url === '/state') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ favorite })); return }
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end('<h1>样本 QA-901</h1><button onclick="fetch(\'/favorite\',{method:\'POST\'}).then(update)">收藏</button><span role="status">加载中</span><script>async function update(){const s=await(await fetch(\'/state\')).json();document.querySelector(\'[role=status]\').textContent=s.favorite?\'已收藏\':\'未收藏\'}update()</script>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); baseUrl = `http://127.0.0.1:${server.address().port}`
  browser = await chromium.launch({ headless: true })
})
test.after(async () => { await browser?.close(); server?.closeAllConnections(); if (server) await new Promise((resolve) => server.close(resolve)) })

async function executeWith(calls, reviewer = review, extra = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const evidenceDir = fs.mkdtempSync(path.join(temp, 'browser-'))
  const chat = async ({ role }) => role === 'verification-review' ? { content: JSON.stringify(reviewer) }
    : { message: { role: 'assistant', content: null, tool_calls: [calls.shift() || toolCall('end', 'finish', { reason: '停止' })] } }
  try { return await executeAgentCase({ page: await context.newPage(), testCase: makeCase(), baseUrl, evidenceDir, chat,
    timeoutMs: 20000, toolTimeoutMs: 250, policy: { allowWrite: true, writePaths: ['/favorite'] }, ...extra }) }
  finally { await context.close() }
}

test('真实浏览器完成收藏、刷新、持久化检查，重复工具调用不重复提交', async () => {
  favorite = false; writeCount = 0
  const calls = favoriteCalls(); calls.splice(2, 0, calls[1])
  const result = await executeWith(calls)
  assert.equal(result.result, 'PASS', JSON.stringify(result))
  assert.equal(writeCount, 1)
  assert.equal(result.checks[0].actual, '已收藏')
  assert.ok(result.evidence.every((file) => fs.existsSync(file)))
})

test('模型只宣称完成，没有检查时必须 INCONCLUSIVE', async () => {
  const result = await executeWith([toolCall('finish', 'finish', { reason: 'PASS，已经全部通过' })])
  assert.equal(result.result, 'INCONCLUSIVE')
})

test('先刷新再收藏，即使页面已经显示已收藏也不能证明持久化', async () => {
  favorite = false
  const calls = favoriteCalls()
  calls.splice(1, 0, ...calls.splice(5, 2))
  const result = await executeWith(calls)
  assert.equal(result.checks[0].actual, '已收藏')
  assert.equal(result.result, 'INCONCLUSIVE')
  assert.match(result.error, /刷新/)
})

test('预算耗尽和中断的模型调用保留已执行轨迹并判 INCONCLUSIVE', async () => {
  const rounds = await executeWith([toolCall('only-observe','snapshot')],review,{maxRounds:1})
  assert.equal(rounds.result,'INCONCLUSIVE');assert.match(rounds.error,/轮数/)
  assert.equal(rounds.failureCategory,'BUDGET')
  const aborted = await executeWith([],review,{timeoutMs:30,chat:async({signal})=>{
    await new Promise((resolve,reject)=>{if(signal.aborted)reject(new Error('aborted'));else signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true})})
  }})
  assert.equal(aborted.result,'INCONCLUSIVE');assert.ok(aborted.evidence.every((file)=>fs.existsSync(file)))
  assert.equal(aborted.failureCategory,'BUDGET')
})

test('真实不符产生 FAIL；复核不足不会将弱检查变成 PASS', async () => {
  favorite = false; ignoreWrite = true
  try {
    // 写接口返回 200 但服务端没落库：有完整的写响应与刷新读取证据，断言不符才是可归因的 FAIL。
    const calls = favoriteCalls()
    assert.equal((await executeWith([...calls])).result, 'FAIL')
    const insufficient = { ...review, expected: [{ ...review.expected[0], adequate: false, reason: '缺少收藏操作' }] }
    assert.equal((await executeWith([...favoriteCalls()], insufficient)).result, 'INCONCLUSIVE')
  } finally { ignoreWrite = false }
})

test('工具层拒绝未知参数、环境外导航、未授权写请求，并要求重新观察', async () => {
  const context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage()
  const tools = createBrowserTools({ page, testCase: makeCase(), baseUrl, evidenceDir: path.join(temp, 'guard'), timeoutMs: 200 })
  try {
    await assert.rejects(tools.execute('navigate', { url: 'https://example.invalid' }, 'out'), /测试环境/)
    await tools.execute('navigate', { url: baseUrl }, 'home')
    await assert.rejects(tools.execute('click', { target: { role: 'button', name: '收藏' } }, 'dirty'), /snapshot/)
    await tools.execute('snapshot', {}, 's')
    await assert.rejects(tools.execute('fill', { target: { selector: 'button' }, value: 'x', code: 'evil()' }, 'unknown'), /未声明/)
    const before = writeCount
    await tools.execute('click', { target: { role: 'button', name: '收藏' } }, 'click')
    await tools.execute('snapshot', {}, 's2')
    assert.equal(writeCount, before)
    assert.ok(tools.actions.some((item) => item.name === 'requestBlocked'))
  } finally { await tools.close(); await context.close() }
})

test('check 工具只按审核契约执行：模型自带预期值或换谓词都被拒绝', async () => {
  favorite = false
  const context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage()
  const tools = createBrowserTools({ page, testCase: makeCase(), baseUrl, evidenceDir: path.join(temp, 'contract'), timeoutMs: 200 })
  try {
    await tools.execute('navigate', { url: baseUrl }, 'home')
    await tools.execute('snapshot', {}, 's1')
    // 模型自带的 value 现在是未声明字段：预期值只能来自审核契约。
    await assert.rejects(tools.execute('check', { expectedId: 'E1', target: { role: 'status' },
      predicate: 'textEquals', value: '未收藏' }, 'tamper'), /未声明/)
    await assert.rejects(tools.execute('check', { expectedId: 'E1', target: { role: 'status' },
      predicate: 'textContains' }, 'swap'), /不一致/)
    await assert.rejects(tools.execute('check', { expectedId: 'E9', target: { role: 'status' },
      predicate: 'textEquals' }, 'unknown'), /不在已审核用例/)
    const observed = await tools.execute('check', { expectedId: 'E1', target: { role: 'status' },
      predicate: 'textEquals' }, 'real')
    // 真实值是浏览器读出来的「未收藏」，预期值来自契约「已收藏」：检查必须失败而不是被模型改写。
    assert.equal(observed.value, '已收藏')
    assert.equal(observed.actual, '未收藏')
    assert.equal(observed.passed, false)
    assert.equal(observed.contract.requiresReload, true)
    assert.ok(observed.evidence && fs.existsSync(observed.evidence))
  } finally { await tools.close(); await context.close() }
})

test('写请求预算与写路径白名单在浏览器工具层生效', async () => {
  favorite = false; writeCount = 0
  const context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage()
  const tools = createBrowserTools({ page, testCase: makeCase(), baseUrl, evidenceDir: path.join(temp, 'write-budget'),
    timeoutMs: 200, allowWrite: true, maxWriteRequests: 1, writePaths: ['/favorite'] })
  try {
    await tools.execute('navigate', { url: baseUrl }, 'home')
    await tools.execute('snapshot', {}, 's1')
    await tools.execute('click', { target: { role: 'button', name: '收藏' } }, 'c1')
    await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent === '已收藏', null, { timeout: 5000 })
    assert.equal(writeCount, 1)
    await tools.execute('snapshot', {}, 's2')
    await tools.execute('click', { target: { role: 'button', name: '收藏' } }, 'c2')
    await page.waitForTimeout(400)
    // 第二次写请求超出预算：请求被拦下，环境里的写次数不再增加。
    assert.equal(writeCount, 1)
    assert.ok(tools.actions.some((item) => item.name === 'requestBlocked' && /预算/.test(String(item.error))))
  } finally { await tools.close(); await context.close() }
  const other = await browser.newContext({ serviceWorkers: 'block' }), page2 = await other.newPage()
  const whitelist = createBrowserTools({ page: page2, testCase: makeCase(), baseUrl, evidenceDir: path.join(temp, 'write-path'),
    timeoutMs: 200, allowWrite: true, maxWriteRequests: 5, writePaths: ['/api/*'] })
  try {
    await whitelist.execute('navigate', { url: baseUrl }, 'home')
    await whitelist.execute('snapshot', {}, 's')
    await whitelist.execute('click', { target: { role: 'button', name: '收藏' } }, 'c')
    await page2.waitForTimeout(400)
    assert.ok(whitelist.actions.some((item) => item.name === 'requestBlocked' && /白名单/.test(String(item.error))))
  } finally { await whitelist.close(); await other.close() }
  assert.equal(writePathAllowed('/api/favorite', ['/api/*']), true)
  assert.equal(writePathAllowed('/favorite', ['/api/*']), false)
})

test('滚动、悬停、网络观察可用，且观察类工具不绕过重新观察要求', async () => {
  const context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage()
  const tools = createBrowserTools({ page, testCase: makeCase(), baseUrl, evidenceDir: path.join(temp, 'extended'), timeoutMs: 200 })
  try {
    await tools.execute('navigate', { url: baseUrl }, 'home')
    const snapshot = await tools.execute('snapshot', {}, 's1')
    const summary = await tools.execute('networkSummary', { limit: 5 }, 'net')
    assert.ok(Array.isArray(summary.entries) && summary.entries.every((item) => item.url.startsWith('http')))
    assert.equal(snapshot.tabs.length, 1)
    await tools.execute('hover', { target: { role: 'button', name: '收藏' } }, 'hover')
    await assert.rejects(tools.execute('click', { target: { role: 'button', name: '收藏' } }, 'dirty'), /snapshot/)
    await tools.execute('snapshot', {}, 's2')
    await tools.execute('scroll', { direction: 'down', amount: 120 }, 'scroll')
    assert.ok(BROWSER_TOOLS.some((tool) => tool.function.name === 'waitForResponse'))
    await tools.execute('snapshot', {}, 's3')
    await tools.execute('doubleClick', { target: { role: 'button', name: '收藏' } }, 'dbl')
  } finally { await tools.close(); await context.close() }
})

test('通用 API 接受 content:null 的工具调用并保留 tool_call_id 续传', async () => {
  const requests = []
  const gateway = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw); requests.push(body)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ finish_reason: body.messages.some((m) => m.role === 'tool') ? 'stop' : 'tool_calls',
      message: body.messages.some((m) => m.role === 'tool') || !body.tools ? { role: 'assistant', content: '{"ok":true}' }
        : { role: 'assistant', content: null, tool_calls: [toolCall('probe-1', 'snapshot')] } }] }))
  })
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve))
  try {
    const inherited = { QA_AI_PROVIDER: 'compatible', QA_AI_MODEL: 'test-model', QA_AI_API_KEY: 'local-test-key', QA_AI_BASE_URL: `http://127.0.0.1:${gateway.address().port}` }
    const messages = [{ role: 'user', content: '使用工具探测' }]
    const first = await callQaChat({ root: temp, inherited, messages, tools: BROWSER_TOOLS, retries: 0 })
    assert.equal(first.toolCalls[0].id, 'probe-1')
    assert.equal(requests[0].response_format, undefined)
    const next = await callQaChat({ root: temp, inherited, tools: BROWSER_TOOLS, retries: 0,
      messages: [...messages, first.message, { role: 'tool', tool_call_id: 'probe-1', content: '{}' }] })
    assert.equal(JSON.parse(next.content).ok, true)
    assert.equal(requests[1].messages[2].tool_call_id, 'probe-1')
    // 分阶段模型：显式配置的执行模型只影响 model 字段，不影响网关与协议。
    const execEnv = { ...inherited, QA_AI_MODEL_EXECUTOR: 'exec-model' }
    await callQaChat({ root: temp, inherited: execEnv, role: 'executor', retries: 0, messages: [{ role: 'user', content: '分阶段模型' }] })
    assert.equal(requests.at(-1).model, 'exec-model')
    await callQaChat({ root: temp, inherited: { ...inherited, QA_AI_MODEL_REVIEWER: 'review-model' }, role: 'verification-review', retries: 0,
      messages: [{ role: 'user', content: '复核模型' }] })
    assert.equal(requests.at(-1).model, 'review-model')
  } finally { gateway.closeAllConnections(); await new Promise((resolve) => gateway.close(resolve)) }
})

test('截图视觉描述只做观察，调用元数据可审计且不含密钥', async () => {
  const auditFile = path.join(temp, 'vision-audit.json')
  let sent = null
  const describer = createScreenshotDescriber({
    settings: { endpoint: 'http://127.0.0.1:9/v1/chat/completions', model: 'vision-x', apiKey: 'secret-key', provider: 'compatible', timeoutMs: 2000 },
    auditFile,
    fetchImpl: async (url, init) => { sent = JSON.parse(init.body)
      return { ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: '{"summary":"列表为空","visibleTexts":[],"elements":[]}' } }] }) } }
  })
  const result = await describer.describe(Buffer.from('fake-png'), { label: '1-page.png' })
  assert.equal(result.json.summary, '列表为空')
  assert.equal(result.model, 'vision-x')
  assert.equal(sent.model, 'vision-x')
  assert.equal(sent.messages[1].content[1].type, 'image_url')
  const audit = JSON.parse(fs.readFileSync(auditFile, 'utf8'))
  assert.equal(audit.calls[0].status, 'COMPLETED')
  assert.ok(!fs.readFileSync(auditFile, 'utf8').includes('secret-key'), '审计文件不能写入密钥')
})

test('项目配置可增加新模块和页面，不依赖预先创建 Page Object', () => {
  const config = path.join(temp, 'project.json')
  write(config, { modules: { DEMO: { name: '示例模块' } }, routes: [{ key: 'demo', module: 'DEMO', route: '/new-page' }] })
  const code = `import {modulesOf} from './scripts/workflow/model.mjs'; import {pageRoutes} from './scripts/workflow/snapshots.mjs'; console.log(JSON.stringify({modules:modulesOf(),routes:pageRoutes(${JSON.stringify(temp)})}));`
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: ROOT, env: { ...process.env, QA_PROJECT_CONFIG: config }, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  const data = JSON.parse(run.stdout)
  assert.deepEqual(data.modules, ['DEMO']); assert.equal(data.routes[0].route, '/new-page')
})

test('正式执行链：审核表 → 生成 spec → 模型 API → Playwright → 归一化结果', async () => {
  favorite = false; writeCount = 0; credentialRequests = 0
  const calls = favoriteCalls(), gateway = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    res.setHeader('content-type', 'application/json')
    const message = body.tools ? { role: 'assistant', content: null, tool_calls: [calls.shift() || toolCall('end', 'finish', {reason:'结束'})] }
      : { role: 'assistant', content: JSON.stringify(review) }
    res.end(JSON.stringify({ choices: [{ message, finish_reason: body.tools ? 'tool_calls' : 'stop' }] }))
  })
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve))
  try {
    const dir = path.join(temp, 'formal'); fs.mkdirSync(dir)
    const c = makeCase(), manual = makeCase({ id: 'MARKET-902', executionMode: 'manual', sideEffects: 'read', manualReason: '人工核对' })
    const payload = path.join(dir, 'payload.json')
    write(payload, { version: '1.8.1', requirements: [{ id: c.reqs[0], module: c.module, text: c.title }], rows: [c, manual].map(projectCaseModel) })
    runPythonJson('scripts/workflow/artifacts.py', ['workbook', '--source', payload, '--target', path.join(dir, 'approved.xlsx')])
    const env = { ...process.env, QA_AI_PROVIDER: 'compatible', QA_AI_MODEL: 'local-test', QA_AI_API: 'chat_completions',
      QA_AI_BASE_URL: `http://127.0.0.1:${gateway.address().port}/v1`, QA_AI_API_KEY: 'local-only-test-key',
      QA_AGENT_AUTH_MODE: 'none', QA_AGENT_CASE_TIMEOUT_MS: '20000', QA_AGENT_TOOL_TIMEOUT_MS: '500', QA_TEST_ENVIRONMENT: '1', ALLOW_WRITE: '1',
      QA_AGENT_WRITE_PATHS: '/favorite',
      QA_AGENT_ALLOWED_ORIGINS: '', QA_AGENT_READ_POST_PATHS: '', TOKEN:'local-admin-must-not-leak' }
    const task = { id: 'local-agent-test', baseUrl, runs: [], approval: { executionPolicy: executionPolicy(env) } }
    const run = await executeTask({ task, dir, cases: [c, manual], env })
    assert.deepEqual(run.results.errors, [])
    assert.equal(run.results.cases[c.id].result, 'PASS', JSON.stringify(run.results))
    assert.equal(run.results.cases[manual.id].result, 'BLOCKED')
    assert.equal(writeCount, 1)
    assert.equal(credentialRequests,0,'anonymous 上下文不能继承项目管理员凭据')
    assert.ok(run.results.cases[c.id].evidence.some((file) => /trace\.zip$/.test(file)))
    // A Playwright skip alone is not a passing Agent result.
    const noEvidence = normalizeReport({ suites: [{ specs: [{ title: `${c.id} x`, tests: [{ results: [{ status: 'skipped' }] }] }] }] }, [c], 'no-evidence')
    assert.equal(noEvidence.cases[c.id].result, 'INCONCLUSIVE')
  } finally { gateway.closeAllConnections(); await new Promise((resolve) => gateway.close(resolve)) }
})

test('U5 持久化证据分级：点击失败后刷新、先刷新后点击均为 INCONCLUSIVE', () => {
  const c = makeCase()
  const passCheck = { expectedId: 'E1', toolCallId: 'check1', observed: true, passed: true, seq: 3, pageId: 1,
    predicate: 'textEquals', value: '已收藏', actual: '已收藏', at: '2026-12-13T00:00:03Z' }
  const failedClick = agentVerdict(c, { checks: [passCheck], finished: true, review,
    actions: [{ name: 'click', ok: false, seq: 1, pageId: 1, at: '2026-12-13T00:00:00Z' },
      { name: 'reload', ok: true, seq: 2, pageId: 1, at: '2026-12-13T00:00:02Z' }] })
  assert.equal(failedClick.result, 'INCONCLUSIVE')
  assert.match(failedClick.error, /刷新/)
  const reloadFirst = agentVerdict(c, { checks: [{ ...passCheck, seq: 4 }], finished: true, review,
    actions: [{ name: 'reload', ok: true, seq: 1, pageId: 1, at: '2026-12-13T00:00:01Z' },
      { name: 'click', ok: true, seq: 2, pageId: 1, at: '2026-12-13T00:00:02Z' }] })
  assert.equal(reloadFirst.result, 'INCONCLUSIVE')
})

test('U5 写请求成功后刷新再读取：PASS；缺少网络证据不得认定服务端持久化', () => {
  const c = makeCase()
  const check = { expectedId: 'E1', toolCallId: 'check1', observed: true, passed: true, seq: 3, pageId: 1,
    predicate: 'textEquals', value: '已收藏', actual: '已收藏', at: '2026-12-13T00:00:03Z' }
  const actions = [{ name: 'click', ok: true, seq: 1, pageId: 1, at: '2026-12-13T00:00:00.500Z' },
    { name: 'reload', ok: true, seq: 2, pageId: 1, at: '2026-12-13T00:00:02Z' }]
  const requests = [{ kind: 'response', method: 'POST', status: 200, path: '/api/favorite', at: '2026-12-13T00:00:01Z' }]
  const confirmed = agentVerdict(c, { checks: [check], finished: true, review, actions, requests, writePaths })
  assert.equal(confirmed.result, 'PASS')
  assert.equal(confirmed.expected[0].persistenceEvidence, 'read-after-write-confirmed')
  // 没有写接口响应 / 路径未批准：刷新后还在只能证明「当前页面还在」，不能宣称服务端已持久化。
  const noNetwork = agentVerdict(c, { checks: [check], finished: true, review, actions })
  assert.equal(noNetwork.expected[0].persistenceEvidence, 'ordering-only')
  assert.equal(noNetwork.expected[0].persistenceVerified, false)
  assert.equal(noNetwork.result, 'INCONCLUSIVE')
  const unapproved = agentVerdict(c, { checks: [check], finished: true, review, actions,
    requests: [{ ...requests[0], path: '/api/log/report' }], writePaths })
  assert.equal(unapproved.result, 'INCONCLUSIVE')
})

test('U5 FAIL 仍然是 FAIL，归因状态为 PENDING 而不是新结果', () => {
  const c = makeCase()
  const result = agentVerdict(c, { checks: [{ expectedId: 'E1', toolCallId: 'check1', observed: true,
    passed: false, seq: 3, pageId: 1, predicate: 'textEquals', value: '已收藏', actual: '未收藏' }],
  finished: true, review, actions: persistActions, requests: persistRequests, writePaths })
  assert.equal(result.result, 'FAIL')
  assert.notEqual(result.result, 'UNATTRIBUTED')
  assert.equal(result.attribution.status, 'PENDING')
  assert.equal(result.attribution.classification, null)
  assert.equal(result.failureCategory, null)
  assert.deepEqual(result.mismatch, undefined)
  assert.deepEqual(result.mismatches[0], { expectedId: 'E1', expected: '已收藏', actual: '未收藏' })
  // 证据不全时不能判产品 FAIL：只能 INCONCLUSIVE，等补齐写响应/刷新证据。
  const noEvidence = agentVerdict(c, { checks: [{ expectedId: 'E1', toolCallId: 'check1', observed: true,
    passed: false, seq: 3, pageId: 1, predicate: 'textEquals', value: '已收藏', actual: '未收藏' }],
  finished: true, review, actions: [{ name: 'reload', ok: true, seq: 2, pageId: 1 }] })
  assert.equal(noEvidence.result, 'INCONCLUSIVE')
})
