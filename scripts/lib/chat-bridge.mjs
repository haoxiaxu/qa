import http from 'node:http'
import { createHash, randomUUID, randomBytes } from 'node:crypto'

const asString = (v) => typeof v === 'string' ? v : JSON.stringify(v ?? '')
const toolKey = (name, namespace) => [namespace, name].filter(Boolean).join('.')

/** A stable alias preserves namespaces while fitting Chat Completions' 64-character limit. */
export function chatTools(definitions = []) {
  const byAlias = new Map()
  const byOriginal = new Map()
  function visit(tool, namespace = '') {
    if (tool.type === 'namespace') {
      for (const child of tool.tools || []) visit(child, toolKey(tool.name, namespace))
      return
    }
    if (!['function', 'custom'].includes(tool.type)) throw new Error(`Chat 协议暂不支持工具类型 ${tool.type}；请使用支持 Responses 的网关`)
    const key = toolKey(tool.name, namespace)
    const alias = `${key.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48)}_${createHash('sha256').update(key).digest('hex').slice(0, 10)}`
    const record = { ...tool, namespace, alias }
    byAlias.set(alias, record)
    byOriginal.set(key, record)
  }
  for (const tool of definitions) visit(tool)
  const tools = [...byAlias.values()].map((t) => ({ type: 'function', function: {
    name: t.alias,
    description: `${toolKey(t.name, t.namespace)}: ${t.description || ''}`,
    parameters: t.type === 'custom'
      ? { type: 'object', properties: { input: { type: 'string', description: 'The complete tool input, preserving all whitespace and newlines.' } }, required: ['input'], additionalProperties: false }
      : (t.parameters || { type: 'object', properties: {} })
  } }))
  return { tools, byAlias, byOriginal }
}

function chatContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return asString(content)
  const parts = content.map((p) => {
    if (['input_text', 'output_text', 'text'].includes(p.type)) return { type: 'text', text: p.text || '' }
    if (p.type === 'input_image' && typeof p.image_url === 'string') return { type: 'image_url', image_url: { url: p.image_url } }
    throw new Error(`Chat 协议不支持内容类型 ${p.type}，拒绝丢弃输入内容`)
  })
  return parts.every((p) => p.type === 'text') ? parts.map((p) => p.text).join('\n') : parts
}

export function toChatRequest(request, reasoningByCall = new Map()) {
  if (request.previous_response_id) throw new Error('Chat 网关需要完整会话历史，不能只传 previous_response_id')
  const catalog = chatTools(request.tools)
  const messages = []
  if (request.instructions) messages.push({ role: 'system', content: request.instructions })
  const input = typeof request.input === 'string' ? [{ role: 'user', content: request.input }] : (request.input || [])
  for (const item of input) {
    if (item.type === 'reasoning') continue // Tool-associated reasoning is restored from the upstream response below.
    if (item.type === 'message' || (!item.type && item.role)) {
      messages.push({ role: item.role === 'developer' ? 'system' : item.role, content: chatContent(item.content) })
    } else if (['function_call', 'custom_tool_call'].includes(item.type)) {
      const tool = catalog.byOriginal.get(toolKey(item.name, item.namespace))
      if (!tool) throw new Error(`会话历史引用了未声明工具 ${toolKey(item.name, item.namespace)}`)
      let assistant = messages.at(-1)
      if (assistant?.role !== 'assistant' || assistant.tool_call_id) {
        assistant = { role: 'assistant', content: null, tool_calls: [] }
        messages.push(assistant)
      }
      assistant.tool_calls ||= []
      assistant.tool_calls.push({ id: item.call_id, type: 'function', function: {
        name: tool.alias,
        arguments: item.type === 'custom_tool_call' ? JSON.stringify({ input: item.input }) : item.arguments
      } })
      const reasoning = reasoningByCall.get(item.call_id)
      if (reasoning) assistant.reasoning_content = reasoning
    } else if (['function_call_output', 'custom_tool_call_output'].includes(item.type)) {
      messages.push({ role: 'tool', tool_call_id: item.call_id, content: chatContent(item.output) })
    } else throw new Error(`Chat 协议不支持会话项 ${item.type}，拒绝丢弃会话历史`)
  }
  const body = { model: request.model, messages, stream: false }
  if (catalog.tools.length) body.tools = catalog.tools
  if (typeof request.tool_choice === 'string' && catalog.tools.length) body.tool_choice = request.tool_choice
  else if (request.tool_choice?.name) {
    const tool = catalog.byOriginal.get(toolKey(request.tool_choice.name, request.tool_choice.namespace))
    if (!tool) throw new Error('tool_choice 引用了未声明工具')
    body.tool_choice = { type: 'function', function: { name: tool.alias } }
  }
  if (request.max_output_tokens !== undefined) body.max_tokens = request.max_output_tokens
  if (request.temperature !== undefined) body.temperature = request.temperature
  return { body, catalog }
}

export function fromChatResponse(chat, catalog, model, reasoningByCall = new Map()) {
  const choice = chat.choices?.[0]
  if (!choice?.message) throw new Error('公司网关没有返回有效 choices[0].message')
  const output = []
  const message = choice.message
  if (message.content) output.push({ id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: typeof message.content === 'string' ? message.content : asString(message.content), annotations: [] }] })
  for (const call of message.tool_calls || []) {
    const tool = catalog.byAlias.get(call.function?.name)
    if (!tool) throw new Error(`公司模型返回了未声明工具 ${call.function?.name || '(空)'}`)
    const item = { id: `call_${randomUUID()}`, call_id: call.id || `call_${randomUUID()}`, name: tool.name,
      ...(tool.namespace ? { namespace: tool.namespace } : {}), status: 'completed' }
    if (tool.type === 'custom') {
      const args = JSON.parse(call.function.arguments)
      if (typeof args.input !== 'string') throw new Error('自定义工具 input 必须为字符串')
      output.push({ ...item, type: 'custom_tool_call', input: args.input })
    } else {
      JSON.parse(call.function.arguments) // Reject invalid arguments instead of executing ambiguous tool inputs.
      output.push({ ...item, type: 'function_call', arguments: call.function.arguments })
    }
    if (message.reasoning_content) reasoningByCall.set(item.call_id, message.reasoning_content)
  }
  if (!output.length) throw new Error('公司网关返回空内容，不能视为任务完成')
  const incomplete = choice.finish_reason === 'length'
  return { id: `resp_${randomUUID()}`, object: 'response', created_at: Math.floor(Date.now() / 1000), model,
    status: incomplete ? 'incomplete' : 'completed', output,
    ...(incomplete ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    usage: { input_tokens: chat.usage?.prompt_tokens || 0, output_tokens: chat.usage?.completion_tokens || 0,
      total_tokens: chat.usage?.total_tokens || 0,
      input_tokens_details: { cached_tokens: chat.usage?.prompt_tokens_details?.cached_tokens || chat.usage?.prompt_cache_hit_tokens || 0 } }
  }
}

export function writeResponseEvents(res, response) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  let sequence = 0
  const send = (type, payload) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...payload })}\n\n`)
  send('response.created', { response: { ...response, status: 'in_progress', output: [] } })
  for (const [index, item] of response.output.entries()) {
    const key = item.type === 'function_call' ? 'arguments' : item.type === 'custom_tool_call' ? 'input' : null
    send('response.output_item.added', { output_index: index, item: { ...item, status: 'in_progress', ...(key ? { [key]: '' } : { content: [] }) } })
    if (key) {
      const prefix = item.type === 'function_call' ? 'response.function_call_arguments' : 'response.custom_tool_call_input'
      send(`${prefix}.delta`, { item_id: item.id, output_index: index, delta: item[key] })
      send(`${prefix}.done`, { item_id: item.id, output_index: index, [key]: item[key] })
    } else {
      send('response.content_part.added', { item_id: item.id, output_index: index, content_index: 0, part: { ...item.content[0], text: '' } })
      send('response.output_text.delta', { item_id: item.id, output_index: index, content_index: 0, delta: item.content[0].text })
      send('response.output_text.done', { item_id: item.id, output_index: index, content_index: 0, text: item.content[0].text })
      send('response.content_part.done', { item_id: item.id, output_index: index, content_index: 0, part: item.content[0] })
    }
    send('response.output_item.done', { output_index: index, item })
  }
  send(response.status === 'completed' ? 'response.completed' : 'response.incomplete', { response })
  res.end()
}

/** Task-local Responses → Chat Completions adapter. Neither secrets nor prompts are persisted. */
export async function startChatBridge({ endpoint, apiKey, timeoutMs, fetchImpl = fetch }) {
  const token = randomBytes(32).toString('hex')
  const reasoning = new Map()
  const active = new Set()
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); res.end(); return }
    if (req.method !== 'POST' || req.url !== '/responses') { res.writeHead(404); res.end(); return }
    const controller = new AbortController()
    active.add(controller)
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (Buffer.byteLength(raw) > 32 * 1024 * 1024) throw new Error('请求超过 32 MiB，停止转发')
      }
      const request = JSON.parse(raw)
      const { body, catalog } = toChatRequest(request, reasoning)
      const upstream = await fetchImpl(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body), redirect: 'error', signal: controller.signal })
      const data = await upstream.json().catch(() => ({}))
      if (!upstream.ok) {
        const message = `公司 Chat 网关 HTTP ${upstream.status}: ${asString(data.error?.message || data.error?.code || '请求失败').split(apiKey).join('[REDACTED]').slice(0, 400)}`
        res.writeHead(upstream.status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message, type: 'upstream_error' } }))
        return
      }
      const response = fromChatResponse(data, catalog, request.model, reasoning)
      if (request.stream) writeResponseEvents(res, response)
      else { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(response)) }
    } catch (error) {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' })
      const message = String(error.message).split(apiKey).join('[REDACTED]')
      res.end(JSON.stringify({ error: { message, type: 'chat_bridge_error' } }))
    } finally {
      clearTimeout(timer)
      active.delete(controller)
    }
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, token,
    async close() { for (const c of active) c.abort(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); reasoning.clear() }
  }
}
