import fs from 'node:fs'
import path from 'node:path'
import { QA_ROOT, qaAiEnvironment, qaAiSettings, callQaChat } from '../lib/qa-ai.mjs'

// 全直连后不再启动 Codex CLI 做探针：一次 chat_completions 请求就能验证网关连通性。
const PROBE_DIR = path.join(QA_ROOT, 'reports/agents', 'provider-check')

try {
  const env = qaAiEnvironment()
  const settings = qaAiSettings(env, QA_ROOT, { requireKey: false })
  console.log(JSON.stringify({ provider: settings.provider, model: settings.model, api: settings.api, baseUrl: settings.baseUrl,
    apiKeyConfigured: settings.keyPresent, mode: 'direct', endpoint: `${settings.baseUrl}/chat/completions`,
    globalConfigModified: false }, null, 2))
  if (!settings.keyPresent) {
    console.error('请在 qa-automation/.env 中填写 DEEPSEEK_API_KEY。普通 Playwright 回归不受影响。')
    process.exitCode = 1
  } else if (settings.api !== 'chat_completions') {
    throw new Error('框架已全量直连：请在 .env 设置 QA_AI_API=chat_completions；responses 模式不再提供 codex 回退')
  } else if (process.argv.includes('--check-api')) {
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
    console.log(`DeepSeek ${settings.api} 网关直连连通性检查通过。`)
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
