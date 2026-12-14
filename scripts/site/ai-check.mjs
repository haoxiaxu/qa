import path from 'node:path'
import { argValues, ensureDir, loadEnv, relative, runId, runDir, writeJson } from './lib/util.mjs'

async function main() {
  const flags = argValues()
  const id = flags.get('run') || runId()
  const dir = ensureDir(runDir(id))
  const env = loadEnv()
  const baseUrl = String(env.QA_AI_BASE_URL || env.DEEPSEEK_BASE_URL || '').replace(/\/+$/, '')
  const apiKey = String(env.QA_AI_API_KEY || env.DEEPSEEK_API_KEY || '').trim()
  const model = String(env.QA_AI_MODEL || '').trim()
  const report = { generatedAt: new Date().toISOString(), baseUrl, model, apiKeyPresent: Boolean(apiKey), ok: false, latencyMs: null, content: '', usage: 'unavailable', error: '' }

  if (!baseUrl || !apiKey || !model) {
    report.error = 'DEEPSEEK_BASE_URL / DEEPSEEK_API_KEY / QA_AI_MODEL 有缺失'
  } else {
    const started = Date.now()
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: '只回复两个字：连通' }], max_tokens: 16, temperature: 0 }),
        signal: AbortSignal.timeout(45000)
      })
      const body = await response.text()
      report.latencyMs = Date.now() - started
      let json = null
      try { json = JSON.parse(body) } catch { /* 非 JSON 保留原文 */ }
      report.status = response.status
      if (response.ok && json) {
        report.content = json.choices?.[0]?.message?.content || ''
        // 只有网关真的返回 usage 才记录数字，否则明确标 unavailable，不用估算值冒充。
        report.usage = json.usage ? { prompt: json.usage.prompt_tokens, completion: json.usage.completion_tokens, total: json.usage.total_tokens } : 'unavailable'
        report.ok = Boolean(report.content)
        if (!report.ok) report.error = '返回 200 但没有内容'
      } else {
        report.error = `HTTP ${response.status}: ${body.slice(0, 300)}`
        if (json?.usage) report.usage = { prompt: json.usage.prompt_tokens, completion: json.usage.completion_tokens, total: json.usage.total_tokens }
      }
    } catch (error) {
      report.latencyMs = Date.now() - started
      report.error = `${error.name}: ${error.message}`
    }
  }

  if (!report.ok) report.gate = { passed: false, fallback: 'Agent 试点不执行；只交付 L1/L2 与传统基线，报告中标注 AI 网关不可用' }
  else report.gate = { passed: true }
  writeJson(path.join(dir, 'ai-check.json'), report)
  console.log(JSON.stringify({ report: relative(path.join(dir, 'ai-check.json')), ok: report.ok, latencyMs: report.latencyMs, content: report.content, usage: report.usage, error: report.error }, null, 2))
  if (!report.ok) process.exitCode = 2
}

main()
