import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { chatTools, toChatRequest, fromChatResponse, startChatBridge } from '../lib/chat-bridge.mjs'
import { QA_ROOT, qaAiSettings, codexCapabilities, runQaAgent } from '../lib/qa-ai.mjs'

const definitions = [{ type: 'namespace', name: 'functions', tools: [
  { type: 'function', name: 'browser_snapshot', description: 'Read browser state', parameters: { type: 'object', properties: {} } },
  { type: 'custom', name: 'apply_patch', description: 'Apply a patch' }
] }]

test('公司 HTTP 网关须显式允许，完整 Chat 地址自动归一化', () => {
  const env = { DEEPSEEK_API_KEY: 'fake', QA_AI_MODEL: 'DeepSeek-V4.1-Flash', DEEPSEEK_BASE_URL: 'http://company.example:33301/v1/chat/completions' }
  assert.throws(() => qaAiSettings(env), /DEEPSEEK_ALLOW_HTTP/)
  const settings = qaAiSettings({ ...env, DEEPSEEK_ALLOW_HTTP: '1' })
  assert.equal(settings.baseUrl, 'http://company.example:33301/v1')
  assert.equal(settings.api, 'chat_completions')
  assert.equal(settings.model, 'DeepSeek-V4.1-Flash')
  assert.equal(settings.catalogModel.slug, 'deepseek-flash')
})

test('协议显式配置优先，HTTP 许可不能放行其它协议或含凭据地址', () => {
  const env = { DEEPSEEK_API_KEY: 'fake', DEEPSEEK_ALLOW_HTTP: '1' }
  assert.equal(qaAiSettings({ ...env, DEEPSEEK_BASE_URL: 'https://example.test/v1/responses' }).baseUrl, 'https://example.test/v1')
  assert.throws(() => qaAiSettings({ ...env, DEEPSEEK_BASE_URL: 'ftp://example.test' }))
  assert.throws(() => qaAiSettings({ ...env, DEEPSEEK_BASE_URL: 'http://user:secret@example.test' }))
  assert.throws(() => qaAiSettings({ ...env, QA_AI_API: 'unknown' }))
})

test('命名空间与自定义工具转换为合法稳定的 Chat function 定义', () => {
  const a = chatTools(definitions), b = chatTools(definitions)
  assert.deepEqual(a.tools, b.tools)
  assert.equal(a.tools.length, 2)
  assert.ok(a.tools.every((t) => /^[A-Za-z0-9_-]{1,64}$/.test(t.function.name)))
  assert.deepEqual(a.tools[1].function.parameters.required, ['input'])
  assert.throws(() => chatTools([{ type: 'web_search' }]), /暂不支持/)
})

test('工具调用、工具结果、开发者提示和图片历史完整转换', () => {
  const request = { model: 'DeepSeek-V4.1-Flash', instructions: 'Follow requirements', tools: definitions, input: [
    { role: 'developer', content: [{ type: 'input_text', text: 'Project rules' }] },
    { role: 'user', content: [{ type: 'input_text', text: 'Inspect' }, { type: 'input_image', image_url: 'data:image/png;base64,AA==' }] },
    { type: 'function_call', name: 'browser_snapshot', namespace: 'functions', call_id: 'c1', arguments: '{}' },
    { type: 'function_call_output', call_id: 'c1', output: 'Snapshot text' },
    { type: 'custom_tool_call', name: 'apply_patch', namespace: 'functions', call_id: 'c2', input: '*** Begin Patch\n*** End Patch' },
    { type: 'custom_tool_call_output', call_id: 'c2', output: 'Done' }
  ] }
  const { body } = toChatRequest(request, new Map([['c1', 'reasoning from upstream']]))
  assert.equal(body.messages[1].role, 'system')
  assert.equal(body.messages[2].content[1].type, 'image_url')
  assert.equal(body.messages[3].reasoning_content, 'reasoning from upstream')
  assert.equal(body.messages[4].tool_call_id, 'c1')
  assert.equal(body.messages[4].content, 'Snapshot text')
  assert.equal(JSON.parse(body.messages[5].tool_calls[0].function.arguments).input, request.input[4].input)
})

test('未支持的会话类型、缺少完整历史和未知工具不能静默忽略', () => {
  assert.throws(() => toChatRequest({ previous_response_id: 'old' }), /完整会话/)
  assert.throws(() => toChatRequest({ input: [{ type: 'unknown' }] }), /拒绝丢弃/)
  assert.throws(() => toChatRequest({ input: [{ type: 'function_call', name: 'missing', call_id: 'x', arguments: '{}' }] }), /未声明工具/)
})

test('Chat 工具调用恢复为原命名空间及自定义调用并保留关联 reasoning', () => {
  const catalog = chatTools(definitions), reasoning = new Map()
  const response = fromChatResponse({ choices: [{ finish_reason: 'tool_calls', message: { reasoning_content: 'tool reasoning', tool_calls: [
    { id: 'c1', function: { name: catalog.tools[0].function.name, arguments: '{}' } },
    { id: 'c2', function: { name: catalog.tools[1].function.name, arguments: JSON.stringify({ input: 'patch text' }) } }
  ] } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }, catalog, 'DeepSeek-V4.1-Flash', reasoning)
  assert.equal(response.output[0].namespace, 'functions')
  assert.equal(response.output[0].name, 'browser_snapshot')
  assert.equal(response.output[1].type, 'custom_tool_call')
  assert.equal(response.output[1].input, 'patch text')
  assert.equal(reasoning.get('c1'), 'tool reasoning')
  assert.equal(response.usage.total_tokens, 15)
})

test('截断不能被报告为完成，空结果与未知工具拒绝执行', () => {
  const catalog = chatTools([])
  const incomplete = fromChatResponse({ choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }, catalog, 'alias')
  assert.equal(incomplete.status, 'incomplete')
  assert.throws(() => fromChatResponse({ choices: [{ message: {} }] }, catalog, 'alias'), /空内容/)
  assert.throws(() => fromChatResponse({ choices: [{ message: { tool_calls: [{ function: { name: 'missing' } }] } }] }, catalog, 'alias'), /未声明/)
})

test('桥接仅监听本机且需要独立令牌，上游 Key 不发给调用方', async () => {
  let calls = 0
  const bridge = await startChatBridge({ endpoint: 'https://gateway.example/v1/chat/completions', apiKey: 'corporate-secret', timeoutMs: 1000,
    fetchImpl: async (_url, options) => { calls++; assert.equal(options.headers.Authorization, 'Bearer corporate-secret'); return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 }) }
  })
  try {
    assert.notEqual(bridge.token, 'corporate-secret')
    const denied = await fetch(`${bridge.baseUrl}/responses`, { method: 'POST', body: '{}' })
    assert.equal(denied.status, 401); assert.equal(calls, 0)
    const response = await fetch(`${bridge.baseUrl}/responses`, { method: 'POST', headers: { Authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ model: 'alias', input: 'Hi', stream: true }) })
    const text = await response.text()
    assert.match(text, /response.completed/)
    assert.equal(text.includes('corporate-secret'), false)
    assert.equal(calls, 1)
  } finally { await bridge.close() }
})

let cliAvailable = process.env.QA_TEST_LEGACY_CODEX === '1'
if (cliAvailable) {
  try { codexCapabilities(process.env.CODEX_BIN || (process.platform === 'win32' ? 'codex.exe' : 'codex')) } catch { cliAvailable = false }
}

test('真实 CLI 经桥接调用 Chat 网关，使用公司模型别名并把工具结果带入下一轮', { timeout: 60000, skip: !cliAvailable }, async () => {
  const received = []
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    received.push({ path: req.url, body, auth: req.headers.authorization })
    const tool = body.tools?.find((t) => /(?:shell_command|exec_command)/.test(t.function.name))
    const result = body.messages.find((m) => m.role === 'tool')
    const message = tool && !result
      ? { content: null, tool_calls: [{ id: 'corporate-call', type: 'function', function: { name: tool.function.name, arguments: JSON.stringify({ [tool.function.parameters?.properties?.cmd ? 'cmd' : 'command']: 'Write-Output QA_CHAT_TOOL_OK' }) } }] }
      : { content: 'QA_DEEPSEEK_OK' }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ finish_reason: message.tool_calls ? 'tool_calls' : 'stop', message }], usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 } }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  fs.mkdirSync(path.join(QA_ROOT, '.tmp-verify'), { recursive: true })
  const dir = fs.mkdtempSync(path.join(QA_ROOT, '.tmp-verify/chat-gateway-'))
  try {
    const result = await runQaAgent({ role: 'probe', taskDir: dir, inherited: { ...process.env,
      DEEPSEEK_API_KEY: 'fake-corporate-key', DEEPSEEK_BASE_URL: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
      QA_AI_API: 'chat_completions', QA_AI_MODEL: 'DeepSeek-V4.1-Flash', QA_AI_TIMEOUT_MS: '45000'
    } })
    assert.equal(result.state, 'COMPLETED')
    assert.equal(received[0].path, '/v1/chat/completions')
    assert.equal(received[0].body.model, 'DeepSeek-V4.1-Flash')
    assert.equal(received[0].auth, 'Bearer fake-corporate-key')
    assert.equal(fs.readFileSync(path.join(dir, 'probe-response.txt'), 'utf8').trim(), 'QA_DEEPSEEK_OK')
    assert.ok(received.some((r) => r.body.messages.some((m) => m.role === 'tool')), `实际执行工具后应携带结果进入下一轮；可用工具：${received[0].body.tools?.map(t=>t.function.name).join(',')}`)
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'model-catalog.json'))).models[0].slug, 'DeepSeek-V4.1-Flash')
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)) }
})
