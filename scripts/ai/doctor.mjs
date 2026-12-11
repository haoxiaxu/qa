import fs from 'node:fs'
import path from 'node:path'
import { QA_ROOT, qaAiEnvironment, qaAiSettings, callQaChat, modelForRole, ROLE_MODEL_ENV } from '../lib/qa-ai.mjs'

// 全直连后不再启动 Codex CLI 做探针：一次 chat_completions 请求就能验证网关连通性。
const PROBE_DIR = path.join(QA_ROOT, 'reports/agents', 'provider-check')

try {
  const env = qaAiEnvironment()
  const settings = qaAiSettings(env, QA_ROOT, { requireKey: false })
  // 分阶段模型只影响「用哪个模型」，不改网关；未配置时与 QA_AI_MODEL 相同。
  const roleModels = Object.fromEntries(Object.keys(ROLE_MODEL_ENV).map((role) => [role, modelForRole(role, settings, env)]))
  console.log(JSON.stringify({ provider: settings.provider, model: settings.model, api: settings.api, baseUrl: settings.baseUrl,
    apiKeyConfigured: settings.keyPresent, mode: 'direct', endpoint: `${settings.baseUrl}/chat/completions`,
    roleModels, globalConfigModified: false }, null, 2))
  if (!settings.keyPresent) {
    console.error('请在 qa-automation/.env 中填写 QA_AI_API_KEY（兼容 DEEPSEEK_API_KEY）。')
    process.exitCode = 1
  } else if (settings.api !== 'chat_completions') {
    throw new Error('框架已全量直连：请在 .env 设置 QA_AI_API=chat_completions；responses 模式不再提供 codex 回退')
  } else if (process.argv.includes('--check-api') || process.argv.includes('--check-tools')) {
    fs.mkdirSync(PROBE_DIR, { recursive: true })
    const reply = await callQaChat({ role: 'probe', taskDir: PROBE_DIR, label: 'provider-check', timeoutMs: 60000, retries: 0,
      messages: [
        { role: 'system', content: '你是网关连通性探针。只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。' },
        { role: 'user', content: '输出 {"ok":"QA_DEEPSEEK_OK"}' }
      ] })
    const text = String(typeof reply === 'string' ? reply : reply.content).trim()
    let data
    try { data = JSON.parse(text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()) } catch {
      throw new Error(`API 返回的不是 JSON：${text.slice(0, 160)}`)
    }
    if (data.ok !== 'QA_DEEPSEEK_OK') throw new Error(`API 响应未通过连通性检查：${text.slice(0, 160)}；现场见 ${path.join(PROBE_DIR, 'probe-direct.json')}`)
    console.log(`${settings.provider} ${settings.api} 网关直连连通性检查通过。`)
    const tools = [{type:'function',function:{name:'qa_probe',description:'测试工具调用协议；必须调用此工具',parameters:{type:'object',properties:{},additionalProperties:false}}}]
    const messages = [{role:'user',content:'请调用 qa_probe；收到工具结果后只返回 JSON {"ok":true}。'}]
    const first = await callQaChat({role:'probe',taskDir:PROBE_DIR,label:'tool-probe',messages,tools,
      toolChoice:{type:'function',function:{name:'qa_probe'}},timeoutMs:60000,retries:0})
    if (first.toolCalls.length !== 1 || first.toolCalls[0].function.name !== 'qa_probe') throw new Error('模型未返回正确的工具调用，不能用作 Agent 执行模型')
    const next = await callQaChat({role:'probe',taskDir:PROBE_DIR,label:'tool-result-probe',tools,toolChoice:'none',timeoutMs:60000,retries:0,
      messages:[...messages,first.message,{role:'tool',tool_call_id:first.toolCalls[0].id,content:'{"observed":true}'}]})
    if (JSON.parse(next.content).ok !== true) throw new Error('模型未正确消费工具结果')
    console.log('Tool Calling 与 tool_call_id 多轮续传检查通过。')
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
