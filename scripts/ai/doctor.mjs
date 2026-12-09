import fs from 'node:fs'
import path from 'node:path'
import { QA_ROOT, qaAiEnvironment, qaAiSettings, codexCapabilities, runQaAgent } from '../lib/qa-ai.mjs'
import { resolveCodex } from '../lib/qa-runtime.mjs'

try {
  const env = qaAiEnvironment()
  const settings = qaAiSettings(env, QA_ROOT, { requireKey: false })
  const executable = resolveCodex(env)
  codexCapabilities(executable)
  console.log(JSON.stringify({ provider: settings.provider, model: settings.model, api: settings.api, baseUrl: settings.baseUrl,
    apiKeyConfigured: settings.keyPresent, executor: executable.source, cliIsolationSupported: true, globalConfigModified: false }, null, 2))
  if (!settings.keyPresent) {
    console.error('请在 qa-automation/.env 中填写 DEEPSEEK_API_KEY。普通 Playwright 回归不受影响。')
    process.exitCode = 1
  } else if (process.argv.includes('--check-api')) {
    const dir = path.join(QA_ROOT, 'reports/agents', `${Date.now()}-provider-check`)
    fs.mkdirSync(dir, { recursive: true })
    await runQaAgent({ role: 'probe', taskDir: dir })
    const reply = fs.readFileSync(path.join(dir, 'probe-response.txt'), 'utf8').trim()
    if (reply !== 'QA_DEEPSEEK_OK') throw new Error('API 响应未通过连通性检查，请查看 provider-check 批次')
    console.log(`DeepSeek ${settings.api} API 与隔离执行器连通性检查通过。`)
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
