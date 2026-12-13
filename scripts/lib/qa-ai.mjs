import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { spawnSync, spawn } from 'node:child_process'
import dotenv from 'dotenv'
import { startChatBridge } from './chat-bridge.mjs'
import { resolveCodex, codexHome, isProjectTrusted } from './qa-runtime.mjs'

export const QA_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PROVIDER_ID = 'qa_deepseek'

/**
 * 分阶段模型：同一套网关配置下，规划、生成、执行、复核、视觉可以各用各的模型。
 * 未设置时回落到 QA_AI_MODEL，保持原有行为；真正使用的模型名会写进调用台账。
 */
export const ROLE_MODEL_ENV = Object.freeze({
  planner: 'QA_AI_MODEL_PLANNER', generator: 'QA_AI_MODEL_GENERATOR', executor: 'QA_AI_MODEL_EXECUTOR',
  'verification-review': 'QA_AI_MODEL_REVIEWER', 'design-review': 'QA_AI_MODEL_DESIGN_REVIEW',
  vision: 'QA_AI_MODEL_VISION', probe: 'QA_AI_MODEL_EXECUTOR'
})

export function modelForRole(role, settings, env = {}) {
  const key = ROLE_MODEL_ENV[role]
  const override = key ? String(env[key] || '').trim() : ''
  return override || settings.model
}

/** Project variables are loaded into the child environment, never into the calling Codex session. */
export function qaAiEnvironment(root = QA_ROOT, inherited = process.env) {
  const file = path.join(root, '.env')
  const local = fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {}
  return { ...local, ...Object.fromEntries(Object.entries(inherited).filter(([, v]) => v !== undefined)) }
}

export function qaAiSettings(env, root = QA_ROOT, { requireKey = true } = {}) {
  const provider = String(env.QA_AI_PROVIDER || 'deepseek').trim()
  const model = String(env.QA_AI_MODEL || (provider === 'deepseek' ? 'deepseek-flash' : '')).trim()
  if (!model) throw new Error('请设置 QA_AI_MODEL')
  const baseUrl = new URL(String(env.QA_AI_BASE_URL || env.DEEPSEEK_BASE_URL || (provider === 'deepseek' ? 'https://api.deepseek.com' : 'https://api.openai.com/v1')).trim())
  if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) throw new Error('DEEPSEEK_BASE_URL 不能包含凭据或查询参数')
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(baseUrl.hostname)
  const allowHttp = ['1', 'true'].includes(String(env.QA_AI_ALLOW_HTTP || env.DEEPSEEK_ALLOW_HTTP || '').toLowerCase())
  if (baseUrl.protocol !== 'https:' && !(baseUrl.protocol === 'http:' && (loopback || allowHttp))) {
    throw new Error('公司 HTTP 网关请在项目 .env 设置 DEEPSEEK_ALLOW_HTTP=1；否则 DEEPSEEK_BASE_URL 必须使用 HTTPS')
  }
  const api = String(env.QA_AI_API || 'chat_completions').trim()
  if (!['responses', 'chat_completions'].includes(api)) throw new Error('QA_AI_API 必须为 responses/chat_completions')
  baseUrl.pathname = baseUrl.pathname.replace(/\/(?:chat\/completions|responses)\/?$/, '').replace(/\/$/, '')
  const effort = env.QA_AI_REASONING_EFFORT || 'high'
  if (!['low', 'high', 'max'].includes(effort)) throw new Error('QA_AI_REASONING_EFFORT 必须为 low/high/max')
  const timeoutMs = Number(env.QA_AI_TIMEOUT_MS || 900000)
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000) throw new Error('QA_AI_TIMEOUT_MS 必须为至少 1000 的整数')
  // Agent 侧不做 OS 级沙箱：Codex 的 Windows 沙箱需要管理员一次性装箱（codex sandbox setup），
  // 未装箱时任何命令都会以 orchestrator_helper_exit_nonzero 失败，表现为「模型只说一句话就结束」，
  // 且 MCP 子进程写 Playwright 转换缓存会被拒（EPERM）。写权限边界由工作流自身保证：
  // repairBaseline 差异校验、ALLOW_WRITE=0、protectedFiles 校验。需要隔离时显式设 QA_AGENT_SANDBOX。
  const sandbox = String(env.QA_AGENT_SANDBOX || 'danger-full-access').trim()
  if (!['read-only', 'workspace-write', 'danger-full-access'].includes(sandbox)) {
    throw new Error('QA_AGENT_SANDBOX 必须为 read-only/workspace-write/danger-full-access')
  }
  const keyPresent = Boolean(String(env.QA_AI_API_KEY || env.DEEPSEEK_API_KEY || '').trim())
  if (requireKey && !keyPresent) throw new Error('请在 qa-automation/.env 填写 QA_AI_API_KEY（兼容 DEEPSEEK_API_KEY）；不会使用当前 Codex 账号兜底')
  const catalog = path.resolve(root, env.QA_AI_MODEL_CATALOG || 'config/deepseek-models.json')
  const models = (provider === 'deepseek' || env.QA_AI_MODEL_CATALOG) && fs.existsSync(catalog) ? JSON.parse(fs.readFileSync(catalog, 'utf8')).models : []
  const registeredModel = models?.find((m) => m.slug === model)
  if (!registeredModel && env.QA_AI_MODEL_CATALOG) throw new Error(`项目模型目录没有 ${model}，请检查 QA_AI_MODEL 或 QA_AI_MODEL_CATALOG`)
  // Legacy CLI helpers need a model template for corporate aliases. Direct calls do not infer its token limit/capabilities.
  const catalogModel = registeredModel || (provider === 'deepseek' ? models?.find((m) => m.slug === 'deepseek-flash') : undefined)
  return { provider, model, api, baseUrl: baseUrl.href.replace(/\/$/, ''), effort, timeoutMs, sandbox, keyPresent, catalog, catalogModel, modelRegistered: Boolean(registeredModel) }
}

// 同一个可执行文件在一次进程里探测一次就够。原来每个 AI 阶段都跑一遍 `exec --help`，
// 等于每个阶段多起一个 codex 进程，纯开销。
const capabilityProbes = new Map()

export function codexCapabilities(executable, spawnImpl = spawnSync) {
  const cli = typeof executable === 'string' ? { cmd: executable, pre: [] } : executable
  const key = `${cli.cmd}|${(cli.pre || []).join(' ')}`
  // 注入的 spawnImpl 用于单测，结果不缓存，避免改变调用方观察到的调用次数。
  const cacheable = spawnImpl === spawnSync
  if (cacheable && capabilityProbes.has(key)) return capabilityProbes.get(key)
  const home = cli.home || path.join(QA_ROOT, '.runtime/codex')
  fs.mkdirSync(home, { recursive: true })
  const result = spawnImpl(cli.cmd, [...cli.pre, 'exec', '--help'], { encoding: 'utf8', windowsHide: true, env: { ...process.env, CODEX_HOME: home } })
  if (result.error) throw new Error('无法启动 Codex CLI；请安装 CLI 或通过 CODEX_BIN 指定其可执行文件')
  const help = String(result.stdout)
  // Trust is recorded once by qa:init; runs must load that record, so they need --trust
  // and must NOT use --ignore-user-config (which drops the record and the provider).
  if (result.status !== 0 || !help.includes('--trust') || !help.includes('--config')) {
    throw new Error('当前 Codex CLI 不支持 --trust/--config，请升级后使用框架 AI；不会修改用户全局配置')
  }
  if (cacheable) capabilityProbes.set(key, true)
  return true
}

/**
 * Grant the project trust inside this project's CODEX_HOME. Idempotent: returns
 * `recorded: false` when the record is already present, so qa:init can run repeatedly.
 */
export function ensureProjectTrust({ root = QA_ROOT, executable, spawnImpl = spawnSync } = {}) {
  if (isProjectTrusted(root)) return { recorded: false }
  const cli = executable && typeof executable === 'object' ? executable
    : resolveCodex({ ...process.env }, root)
  const home = codexHome(root)
  fs.mkdirSync(home, { recursive: true })
  // A deliberately unusable provider keeps this a pure configuration step: it must fail
  // fast at provider resolution, never send a request or explore the product.
  const result = spawnImpl(cli.cmd, [...cli.pre, 'exec', '--trust', '--ephemeral', '--json',
    '--sandbox', 'read-only', '--cd', root, '-c', 'model_provider="qa_trust_bootstrap"',
    '-c', 'approval_policy="never"'], {
    cwd: root, env: { ...process.env, CODEX_HOME: home }, encoding: 'utf8', windowsHide: true, input: '', timeout: 120000,
  })
  if (result.error) throw result.error
  if (!isProjectTrusted(root)) {
    throw new Error(`未能写入项目信任记录（退出码 ${result.status}）：${String(result.stderr || '').trim().slice(0, 400)}`)
  }
  return { recorded: true, home }
}

export function qaRoleContract(role, root = QA_ROOT) {
  const file = path.join(root, 'node_modules/playwright/lib/agents', `playwright-test-${role}.agent.md`)
  const asset = fs.readFileSync(file, 'utf8')
  const parts = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(asset)
  if (!parts) throw new Error('Playwright 官方角色定义格式发生变化，请更新框架适配器')
  const tools = [...parts[1].matchAll(/^\s+- playwright-test\/([\w]+)\s*$/gm)].map((m) => m[1])
  if (!tools.length) throw new Error(`Playwright ${role} 没有有效 MCP 工具定义`)
  const policy = fs.readFileSync(path.join(root, 'agents/policies', `${role}.md`), 'utf8')
  return { instructions: `${policy}\n\n${parts[2]}`, tools }
}

export function buildQaAgentCommand({ role, taskDir, settings, root = QA_ROOT, instructions = '', agentConfig, mcp = role !== 'generator' }) {
  if (!['planner', 'generator', 'healer', 'probe'].includes(role)) throw new Error(`未知框架 AI 角色：${role}`)
  // No --ignore-user-config and no --trust here: the run must load the project-local
  // CODEX_HOME config (provider + trust record + MCP) that qa:init established.
  if (!isProjectTrusted(root)) {
    throw new Error('项目尚未受信任，AI 执行器不会加载浏览器工具；请先运行 npm run qa:init（只需一次）')
  }
  const args = [
    'exec', '--ephemeral', '--json', '--color', 'never',
    '--cd', root, '--sandbox', settings.sandbox || 'danger-full-access',
    '--model', settings.model, '--output-last-message', path.join(taskDir, `${role}-response.txt`)
  ]
  const overrides = {
    model_provider: PROVIDER_ID,
    [`model_providers.${PROVIDER_ID}.name`]: 'QA DeepSeek',
    [`model_providers.${PROVIDER_ID}.base_url`]: settings.runtimeBaseUrl || settings.baseUrl,
    [`model_providers.${PROVIDER_ID}.wire_api`]: 'responses',
    [`model_providers.${PROVIDER_ID}.env_key`]: settings.authEnvKey || 'DEEPSEEK_API_KEY',
    [`model_providers.${PROVIDER_ID}.requires_openai_auth`]: false,
    [`model_providers.${PROVIDER_ID}.stream_idle_timeout_ms`]: settings.timeoutMs,
    model_reasoning_effort: settings.effort,
    model_catalog_json: settings.catalog,
    web_search: 'disabled',
    approval_policy: 'never',
    'features.multi_agent': false,
    'features.multi_agent_v2': false
  }
  if (role !== 'probe') {
    const contract = qaRoleContract(role, root)
    overrides.developer_instructions = instructions || contract.instructions
    // generator 只做「读计划 → 写用例文件」，不碰浏览器：官方 generator 契约里的 browser_*
    // 会让它一边生成一边翻页面（每次快照 20KB 级），是本阶段最贵、最慢的来源。
    if (mcp) {
      overrides['mcp_servers.playwright-test'] = {
        command: process.execPath,
        args: [path.join(root, 'node_modules/playwright/cli.js'), 'run-test-mcp-server', '--config', agentConfig || path.join(root, 'playwright.agents.config.ts')],
        // Codex 拉起 MCP 子进程时带受控令牌：写 %TEMP% 会 EPERM，转换缓存写不进去 MCP 会直接崩。
        // 全部落到工程内的 .runtime，既避开权限问题，也让缓存随工程走。
        env: { DOTENV_CONFIG_PATH: path.join(root, '.env'),
          PLAYWRIGHT_TRANSFORM_CACHE_DIR: path.join(root, '.runtime/pw-transform-cache'),
          PWTEST_CACHE_DIR: path.join(root, '.runtime/pw-transform-cache'),
          TMP: path.join(root, '.runtime/pw-tmp'), TEMP: path.join(root, '.runtime/pw-tmp') },
        enabled_tools: contract.tools
      }
    }
  }
  // Encode TOML values, not shell commands. spawn receives an argument array.
  const toml = (value) => {
    if (Array.isArray(value)) return `[${value.map(toml).join(', ')}]`
    if (value && typeof value === 'object') return `{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)} = ${toml(v)}`).join(', ')} }`
    return JSON.stringify(value)
  }
  for (const [key, value] of Object.entries(overrides)) args.push('-c', `${key}=${toml(value)}`)
  args.push('-')
  return args
}

/**
 * Execute only the framework's task; provider/key choices never write ~/.codex/config.toml.
 *
 * timeoutMs 由调用方按阶段给：规划阶段要开浏览器，给足预算；纯文本阶段给短预算。
 * 不传则用 QA_AI_TIMEOUT_MS（默认 15 分钟）——那是全局兜底，不是各阶段的合理值。
 */
export async function runQaAgent({ role, taskDir, root = QA_ROOT, inherited = process.env, instructions = '', agentConfig, mcp, timeoutMs }) {
  const env = qaAiEnvironment(root, inherited)
  const settings = qaAiSettings(env, root)
  const executable = resolveCodex(env, root)
  // Framework runtime state is project-local; never depends on a user's Codex installation/auth.
  env.CODEX_HOME = codexHome(root)
  fs.mkdirSync(env.CODEX_HOME, { recursive: true })
  // MCP 子进程的缓存与临时目录落在工程内，见 buildQaAgentCommand 里的 env 说明。
  fs.mkdirSync(path.join(root, '.runtime/pw-transform-cache'), { recursive: true })
  fs.mkdirSync(path.join(root, '.runtime/pw-tmp'), { recursive: true })
  codexCapabilities(executable)
  // Fail here, not mid-exploration: without the trust record Codex silently omits the
  // Playwright MCP server, leaving the agent with no browser tools.
  if (!isProjectTrusted(root)) throw new Error('项目尚未受信任；请先运行 npm run qa:init（只需一次）')
  // Corporate gateways may publish a model alias. Reuse DeepSeek capabilities with that exact wire name.
  if (settings.catalogModel.slug !== settings.model) {
    const catalog = path.join(taskDir, 'model-catalog.json')
    fs.writeFileSync(catalog, JSON.stringify({ models: [{ ...settings.catalogModel, slug: settings.model, display_name: settings.model }] }, null, 2))
    settings.catalog = catalog
  }
  const budget = Number(timeoutMs || settings.timeoutMs)
  if (!Number.isInteger(budget) || budget < 1000) throw new Error('阶段超时必须是至少 1000 的整数毫秒')
  const runtimeFile = path.join(taskDir, `${role}-runtime.json`)
  // 进程级输出必须落盘。原来 stdio 是 inherit：0 字节的 response.txt 既可能是「模型空转」
  // 也可能是「被超时杀掉」，事后完全无法区分，只能重跑一遍再猜。
  const stdoutFile = path.join(taskDir, `${role}-stdout.jsonl`)
  const stderrFile = path.join(taskDir, `${role}-stderr.txt`)
  const record = { role, provider: settings.provider, model: settings.model, api: settings.api,
    baseUrl: settings.baseUrl, state: 'RUNNING', timeoutMs: budget, startedAt: new Date().toISOString(),
    logs: { stdout: path.relative(root, stdoutFile), stderr: path.relative(root, stderrFile) } }
  const save = () => fs.writeFileSync(runtimeFile, JSON.stringify(record, null, 2) + '\n')
  save()
  console.log(`[qa-ai] ${role} → ${settings.provider}/${settings.model}；项目内独立 CODEX_HOME，不读取用户全局 Codex 配置`)
  const prompt = role === 'probe' ? 'Reply with exactly QA_DEEPSEEK_OK. Do not use tools.' :
    `当前进程直接承担 Playwright ${role} 角色，已加载官方角色说明及工具。自行完成任务，不再创建子智能体，不改模型。
你的第一条回复必须已经是工具调用；不要复述计划或说「我先读取」。任务未把结果写入目标文件之前不要结束。\n\n${fs.readFileSync(path.join(taskDir, 'request.md'), 'utf8')}`
  const bridge = settings.api === 'chat_completions'
    ? await startChatBridge({ endpoint: `${settings.baseUrl}/chat/completions`, apiKey: env.DEEPSEEK_API_KEY, timeoutMs: settings.timeoutMs }) : null
  if (bridge) {
    settings.runtimeBaseUrl = bridge.baseUrl
    settings.authEnvKey = 'QA_AI_BRIDGE_TOKEN'
    env.QA_AI_BRIDGE_TOKEN = bridge.token
  }
  const args = buildQaAgentCommand({ role, taskDir, settings, root, instructions, agentConfig, mcp })
  try { await new Promise((resolve, reject) => {
    const child = spawn(executable.cmd, [...executable.pre, ...args], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const stdout = fs.createWriteStream(stdoutFile, { flags: 'w' })
    const stderr = fs.createWriteStream(stderrFile, { flags: 'w' })
    // 同时回显父终端并落盘：终端仍然是实时可观测的，文件是可复盘的。
    child.stdout.on('data', (chunk) => { stdout.write(chunk); process.stdout.write(chunk) })
    child.stderr.on('data', (chunk) => { stderr.write(chunk); process.stderr.write(chunk) })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      if (process.platform === 'win32' && Number.isInteger(child.pid) && child.pid > 0) {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      } else child.kill()
    }, budget)
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
    child.on('error', (error) => {
      clearTimeout(timer)
      stdout.end(); stderr.end()
      record.state = 'FAILED'
      record.finishedAt = new Date().toISOString()
      record.error = String(error?.message || error)
      save()
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      stdout.end(); stderr.end()
      record.finishedAt = new Date().toISOString()
      record.exitCode = code
      record.state = timedOut ? 'TIMEOUT' : code === 0 ? 'COMPLETED' : 'FAILED'
      save()
      if (record.state === 'COMPLETED') return resolve()
      // 超时不再回退其他模型，也不由上层重试：重试只会把同样的预算再烧一遍。
      const error = new Error(timedOut
        ? `框架 AI 超过阶段预算 ${Math.round(budget / 1000)}s 被终止，未回退其他模型；现场见 ${record.logs.stdout}`
        : `框架 AI 退出码 ${code}，请查看 ${role}-runtime.json 与 ${record.logs.stdout}；未回退其他模型`)
      error.timeout = timedOut
      error.logs = record.logs
      reject(error)
    })
  }) } finally { if (bridge) await bridge.close() }
  return record
}

/**
 * 纯文本阶段的直连网关调用 —— 不启动 Codex，一次 HTTP 就是一次模型调用。
 *
 * 为什么需要它：generator 只做「读计划 + 契约 → 写 JSON 用例」，不需要浏览器、不需要
 * 本地命令、不需要多轮工具编排。走 Codex 时每批的固定开销是进程启动 + 目录扫描 +
 * 反复读 `src/pages/*.ts` 与 `config/*.mjs` 找动作签名，这正是 generate 慢到几十分钟的主因。
 * 直连后上下文完全由批次输入决定，超时和重试也由工作流自己控制。
 */
const digestText = (value) => createHash('sha256').update(String(value)).digest('hex')

export async function callQaChat({ role = 'generator', taskDir, root = QA_ROOT, inherited = process.env, messages,
  timeoutMs = 180000, retries = 1, label = '', tools, toolChoice = 'auto', signal, responseFormat = { type: 'json_object' } } = {}) {
  const env = qaAiEnvironment(root, inherited)
  const settings = qaAiSettings(env, root)
  if (settings.api !== 'chat_completions') {
    throw new Error('直连模式需要 QA_AI_API=chat_completions；不回退 Codex 执行器')
  }
  const apiKey = String(env.QA_AI_API_KEY || env.DEEPSEEK_API_KEY || '').trim()
  const endpoint = `${settings.baseUrl}/chat/completions`
  const model = modelForRole(role, settings, env)
  const beganAt = Date.now()
  const callId = `${label || role}-${randomUUID().slice(0, 8)}`
  const record = {
    role, mode: 'direct', callId, label, endpoint, provider: settings.provider, model,
    defaultModel: settings.model, roleModelKey: ROLE_MODEL_ENV[role] || null,
    state: 'RUNNING', startedAt: new Date(beganAt).toISOString(), inputHash: digestText(JSON.stringify(messages))
  }
  const logDir = taskDir ? path.join(taskDir, 'ai/calls') : ''
  // 成功和失败都落盘：之前只在失败时写 `role-direct.json`，成功路径没有耗时/token，
  // 事后无法回答「这一批到底花了多久、重试了几次、是不是被截断」。
  const persist = () => {
    record.finishedAt = new Date().toISOString()
    record.durationMs = Date.now() - beganAt
    if (!logDir) return
    fs.mkdirSync(logDir, { recursive: true })
    fs.writeFileSync(path.join(logDir, `${callId}.json`), JSON.stringify(record, null, 2) + '\n')
  }
  let lastError
  let finishReason = ''
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model, messages, temperature: 0, stream: false,
          max_tokens: model === settings.model && settings.modelRegistered ? settings.catalogModel?.max_output_tokens || undefined : undefined,
          ...(tools?.length ? { tools, tool_choice: toolChoice, parallel_tool_calls: false } : { response_format: responseFormat || undefined })
        }),
        signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal
      })
      const raw = await response.text()
      if (!response.ok) throw new Error(`网关返回 ${response.status}：${raw.split(apiKey).join('[REDACTED]').replace(/\s+/g, ' ').slice(0, 300)}`)
      let data
      try { data = JSON.parse(raw) } catch { throw new Error(`网关返回的不是 JSON：${raw.slice(0, 200)}`) }
      const choice = data?.choices?.[0]
      const content = choice?.message?.content
      const toolCalls = choice?.message?.tool_calls || []
      finishReason = String(choice?.finish_reason || '')
      if ((!content || typeof content !== 'string' || !content.trim()) && !(tools?.length && toolCalls.length)) throw new Error('网关返回空内容')
      if (toolCalls.length && (!tools?.length || toolCalls.some((c) => !c.id || c.type !== 'function' || !c.function?.name || typeof c.function.arguments !== 'string'))) throw new Error('网关返回非法 tool_calls')
      record.state = 'COMPLETED'
      record.usage = data.usage || null
      record.attempts = attempt + 1
      record.finishReason = finishReason
      record.responseModel = String(data.model || '')
      record.outputHash = digestText(JSON.stringify(choice.message))
      persist()
      return { content: content || '', message: choice.message, toolCalls, usage: data.usage || null, record, finishReason }
    } catch (error) {
      lastError = error?.name === 'AbortError' ? new Error(`直连调用超时（${Math.round(timeoutMs / 1000)}s）`) : error
      record.retryReasons = [...(record.retryReasons || []), String(lastError?.message || lastError)]
      if (signal?.aborted) break
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 2000))
    } finally { clearTimeout(timer) }
  }
  record.state = 'FAILED'
  record.error = String(lastError?.message || lastError)
  record.attempts = retries + 1
  persist()
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}
