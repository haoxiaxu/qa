import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { QA_ROOT, qaAiEnvironment, qaAiSettings, buildQaAgentCommand, codexCapabilities, runQaAgent, qaRoleContract } from '../lib/qa-ai.mjs'
import { resolveCodex, codexHome, trustRecordFile, isProjectTrusted } from '../lib/qa-runtime.mjs'

fs.mkdirSync(path.join(QA_ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(QA_ROOT, '.tmp-verify/qa-ai-'))
const fakeEnv = { DEEPSEEK_API_KEY: 'fake-key-for-local-tests-only' }
const settings = () => qaAiSettings({ ...fakeEnv, QA_AI_API: 'responses' })
// Optional developer integration; the formal framework and CI no longer install Codex.
let realCliAvailable = process.env.QA_TEST_LEGACY_CODEX === '1'
if (realCliAvailable) {
  try { codexCapabilities(resolveCodex()) } catch { realCliAvailable = false }
}

test('框架模型显式指向 DeepSeek；运行阶段不丢弃项目配置，也不重复授予信任', () => {
  const previous = process.env.QA_AI_TEST_NOTE
  const dir = path.join(temp, 'command-contract')
  fs.mkdirSync(dir, { recursive: true })
  const root = path.join(temp, 'legacy-command-fixture')
  fs.mkdirSync(path.join(root,'node_modules/playwright/lib/agents'),{recursive:true})
  fs.mkdirSync(path.join(root,'agents/policies'),{recursive:true})
  for (const file of ['node_modules/playwright/lib/agents/playwright-test-planner.agent.md','agents/policies/planner.md']) fs.copyFileSync(path.join(QA_ROOT,file),path.join(root,file))
  fs.mkdirSync(codexHome(root),{recursive:true})
  fs.writeFileSync(trustRecordFile(root),`[projects.'${root.toLowerCase()}']\ntrust_level = "trusted"\n`)
  const args = buildQaAgentCommand({ role: 'planner', taskDir: dir, settings: settings(), root })
  // --ignore-user-config discards the project-local CODEX_HOME config, i.e. the trust
  // record, the DeepSeek provider and the Playwright MCP server. It must never reappear.
  assert.equal(args.includes('--ignore-user-config'), false)
  // Trust is granted once by qa:init; a run must not persist a decision again.
  assert.equal(args.includes('--trust'), false)
  assert.ok(args.includes('--ephemeral'))
  assert.ok(args.includes('deepseek-flash'))
  assert.ok(args.includes('model_provider="qa_deepseek"'))
  assert.ok(args.includes('model_providers.qa_deepseek.requires_openai_auth=false'))
  assert.ok(args.some((v) => v.startsWith('mcp_servers.playwright-test=')))
  assert.equal(args.some((v) => v.includes(fakeEnv.DEEPSEEK_API_KEY)), false)
  assert.equal(args.includes('--profile'), false)
  assert.ok(args.includes('features.multi_agent=false'))
  assert.ok(args.includes('features.multi_agent_v2=false'))
  assert.equal(process.env.QA_AI_TEST_NOTE, previous)
})

test('三个阶段使用官方角色说明及各自工具，忽略官方定义的其它模型标记', () => {
  for (const role of ['planner', 'generator', 'healer']) {
    const contract = qaRoleContract(role)
    assert.ok(contract.tools.length)
    assert.match(contract.instructions, /Repository.*contract/)
    assert.equal(contract.instructions.includes('model: sonnet'), false)
  }
  assert.ok(qaRoleContract('planner').tools.includes('planner_setup_page'))
  assert.ok(qaRoleContract('generator').tools.includes('generator_setup_page'))
  assert.ok(qaRoleContract('healer').tools.includes('test_debug'))
})

test('缺少 Key 时失败；兼容提供方必须显式指定模型，不回退到 Codex', () => {
  assert.throws(() => qaAiSettings({}), /DEEPSEEK_API_KEY/)
  assert.throws(() => qaAiSettings({ ...fakeEnv, QA_AI_PROVIDER: 'openai' }), /QA_AI_MODEL/)
  assert.equal(qaAiSettings({QA_AI_PROVIDER:'openai',QA_AI_MODEL:'test',QA_AI_API_KEY:'test-key'}).api,'chat_completions')
  assert.equal(qaAiSettings({}, QA_ROOT, { requireKey: false }).keyPresent, false)
})

test('本地 .env 只加载到副本，环境变量优先，调用方环境不被修改', () => {
  const root = path.join(temp, 'environment')
  fs.mkdirSync(root)
  fs.writeFileSync(path.join(root, '.env'), 'DEEPSEEK_API_KEY=local-test-key\nQA_AI_MODEL=deepseek-flash\n')
  const inherited = { QA_AI_MODEL: 'environment-model', UNRELATED: 'keep' }
  const env = qaAiEnvironment(root, inherited)
  assert.equal(env.DEEPSEEK_API_KEY, 'local-test-key')
  assert.equal(env.QA_AI_MODEL, 'environment-model')
  assert.equal(inherited.DEEPSEEK_API_KEY, undefined)
  assert.equal(env.UNRELATED, 'keep')
})

test('缺少执行器信任记录时明确失败，而不是静默地没有浏览器工具', () => {
  const bare = path.join(temp, 'untrusted-root')
  fs.mkdirSync(bare, { recursive: true })
  assert.equal(isProjectTrusted(bare), false)
  // The guard runs before any spawn, so building the command must already refuse.
  assert.throws(() => buildQaAgentCommand({ role: 'planner', taskDir: bare, settings: settings(), root: bare }), /qa:init/)
})

test('信任记录按项目核对：只认本项目，不认其它项目', () => {
  const bare = path.join(temp, 'trust-records')
  fs.mkdirSync(bare, { recursive: true })
  assert.equal(isProjectTrusted(bare), false)
  fs.mkdirSync(codexHome(bare), { recursive: true })
  fs.writeFileSync(trustRecordFile(bare), "[projects.'d:\\somewhere\\else']\ntrust_level = \"trusted\"\n")
  assert.equal(isProjectTrusted(bare), false)
  // The record written by `codex exec --trust` for this project satisfies the check.
  fs.writeFileSync(trustRecordFile(bare), `[projects.'${bare.toLowerCase()}']\ntrust_level = "trusted"\n`)
  assert.equal(isProjectTrusted(bare), true)
})

test('过期 CLI、错误 URL、模型元数据缺失和非法超时被前置拦截', () => {
  assert.throws(() => codexCapabilities('fake', () => ({ status: 0, stdout: 'old help' })), /升级/)
  assert.throws(() => codexCapabilities('fake', () => ({ status: 0, stdout: '--ignore-user-config --config' })), /升级/)
  for (const url of ['http://external.example', 'https://user:secret@example.test', 'https://example.test?key=secret']) {
    assert.throws(() => qaAiSettings({ ...fakeEnv, DEEPSEEK_BASE_URL: url }))
  }
  assert.throws(() => qaAiSettings({ ...fakeEnv, QA_AI_MODEL: 'unknown', QA_AI_MODEL_CATALOG: 'config/deepseek-models.json' }), /模型目录/)
  assert.throws(() => qaAiSettings({ ...fakeEnv, QA_AI_TIMEOUT_MS: 'NaN' }), /TIMEOUT/)
})

test('真实 CLI 向本机 Responses 服务发送 DeepSeek 请求，用户配置保持不变', { timeout: 60000, skip: !realCliAvailable }, async () => {
  const requests = []
  const server = http.createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const body = text ? JSON.parse(text) : {}
    requests.push({ path: req.url, authorization: req.headers.authorization, body })
    if (!req.url.includes('responses')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [] }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (type, payload) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`)
    const message = { id: 'local-message', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'QA_DEEPSEEK_OK', annotations: [] }] }
    send('response.created', { response: { id: 'local-response', model: 'deepseek-flash', status: 'in_progress', output: [] } })
    send('response.output_item.added', { output_index: 0, item: { ...message, status: 'in_progress', content: [] } })
    send('response.content_part.added', { item_id: message.id, output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } })
    send('response.output_text.delta', { item_id: message.id, output_index: 0, content_index: 0, delta: 'QA_DEEPSEEK_OK' })
    send('response.output_text.done', { item_id: message.id, output_index: 0, content_index: 0, text: 'QA_DEEPSEEK_OK' })
    send('response.content_part.done', { item_id: message.id, output_index: 0, content_index: 0, part: message.content[0] })
    send('response.output_item.done', { output_index: 0, item: message })
    send('response.completed', { response: { id: 'local-response', model: 'deepseek-flash', status: 'completed', output: [message], usage: { input_tokens: 8, output_tokens: 4, total_tokens: 12 } } })
    res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const config = path.join(os.homedir(), '.codex/config.toml')
  const hashConfig = () => fs.existsSync(config) ? createHash('sha256').update(fs.readFileSync(config)).digest('hex') : 'absent'
  const before = hashConfig()
  try {
    const record = await runQaAgent({ role: 'probe', taskDir: temp, inherited: {
      ...process.env, ...fakeEnv, QA_AI_PROVIDER: 'deepseek', QA_AI_MODEL: 'deepseek-flash',
      QA_AI_API: 'responses',
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${server.address().port}`, QA_AI_TIMEOUT_MS: '45000'
    } })
    assert.equal(record.state, 'COMPLETED')
    assert.equal(fs.readFileSync(path.join(temp, 'probe-response.txt'), 'utf8').trim(), 'QA_DEEPSEEK_OK')
    const response = requests.find((r) => r.path.includes('responses'))
    assert.equal(response.body.model, 'deepseek-flash')
    assert.equal(response.authorization, `Bearer ${fakeEnv.DEEPSEEK_API_KEY}`)
    const plannerDir = path.join(temp, 'planner-tools')
    fs.mkdirSync(plannerDir)
    fs.writeFileSync(path.join(plannerDir, 'request.md'), '只检查角色与工具是否已加载，不操作浏览器，回复 QA_DEEPSEEK_OK。')
    const planner = await runQaAgent({ role: 'planner', taskDir: plannerDir, inherited: {
      ...process.env, ...fakeEnv, QA_AI_PROVIDER: 'deepseek', QA_AI_MODEL: 'deepseek-flash',
      QA_AI_API: 'responses',
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${server.address().port}`, QA_AI_TIMEOUT_MS: '45000'
    } })
    assert.equal(planner.state, 'COMPLETED')
    const plannerRequest = requests.filter((r) => r.path.includes('responses')).at(-1)
    assert.match(JSON.stringify(plannerRequest.body.tools), /planner_setup_page/)
    assert.ok(requests.filter((r) => r.path.includes('responses')).every((r) => r.body.model === 'deepseek-flash'))
    assert.equal(hashConfig(), before)
    assert.equal(fs.readFileSync(path.join(temp, 'probe-runtime.json'), 'utf8').includes(fakeEnv.DEEPSEEK_API_KEY), false)
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})
