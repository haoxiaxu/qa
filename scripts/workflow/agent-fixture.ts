import { test, expect, type Browser, type TestInfo } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { primeSession } from '../../src/fixtures/session'
import { resolveRoleToken } from '../../src/fixtures/roles'
import { executeAgentCase, createRedactor } from './agent-executor.mjs'

/** Each test gets a clean context without the base project's administrator headers. */
export async function createAgentContext(browser: Browser, testCase: any, baseURL = process.env.BASE_URL) {
  const identity = testCase.identity || 'admin'
  const auth = process.env.QA_AGENT_AUTH_MODE || 'kec'
  const storageKey = identity === 'admin' ? 'QA_AGENT_STORAGE_STATE' : `QA_AGENT_${identity.toUpperCase()}_STORAGE_STATE`
  const storage = process.env[storageKey]
  if (!['kec', 'none', 'storage'].includes(auth)) throw new Error('QA_AGENT_AUTH_MODE 必须为 kec/none/storage')
  if (auth === 'storage' && identity !== 'anonymous' && !storage) throw new Error(`缺少 ${storageKey}`)
  const context = await browser.newContext({ baseURL, extraHTTPHeaders: {},
    viewport: { width: 1600, height: 900 }, serviceWorkers: 'block',
    storageState: identity !== 'anonymous' && auth === 'storage' ? storage : {cookies:[],origins:[]} })
  try {
    if (identity !== 'anonymous' && auth === 'kec') {
      const token = await resolveRoleToken(identity)
      if (!token) throw new Error(`缺少 ${identity} 登录态`)
      await context.setExtraHTTPHeaders({ token })
      const userInfo = process.env[`QA_AGENT_${identity.toUpperCase()}_USER_INFO`]
      if (identity !== 'admin' && !userInfo) throw new Error(`缺少 QA_AGENT_${identity.toUpperCase()}_USER_INFO，不能复用管理员身份信息`)
      await primeSession(context, { token, ...(userInfo ? { userInfo: JSON.parse(userInfo), replaceUserInfo: true } : {}) })
    }
    return context
  } catch (error) { await context.close(); throw error }
}

export async function runAgentTest(browser: Browser, testCase: any, info: TestInfo, taskDir: string) {
  const configured = Number(process.env.QA_AGENT_CASE_TIMEOUT_MS || 480000)
  const timeout = Number.isInteger(configured) && configured > 0 ? Math.min(configured, 1800000) : 480000
  info.setTimeout(timeout + 60000)
  const context = await createAgentContext(browser, testCase)
  const evidenceDir = info.outputPath('agent')
  fs.mkdirSync(evidenceDir, { recursive: true })
  try {
    const page = await context.newPage()
    const redact = createRedactor()
    const consoleLog: string[] = [], network: any[] = []
    context.on('page', (target) => {
      target.on('console', (message) => { if (consoleLog.length < 200) consoleLog.push(redact(message.text())) })
      target.on('pageerror', (error: Error) => { if (consoleLog.length < 200) consoleLog.push(redact(`pageerror: ${error.message}`)) })
    })
    page.on('console', (message) => { if (consoleLog.length < 200) consoleLog.push(redact(message.text())) })
    page.on('pageerror', (error: Error) => { if (consoleLog.length < 200) consoleLog.push(redact(`pageerror: ${error.message}`)) })
    context.on('response', (response) => { if (network.length < 300) network.push({url: redact(response.url()), status: response.status(), method: response.request().method()}) })
    context.on('requestfailed', (request) => { if (network.length < 300) network.push({url: redact(request.url()), method: request.method(), error: request.failure()?.errorText}) })
    const result = await executeAgentCase({ page, testCase, baseUrl: process.env.BASE_URL!, taskDir, evidenceDir,
      policy: JSON.parse(process.env.QA_AGENT_POLICY || '{}') })
    for (const [name, data] of [['console.json', consoleLog], ['network.json', network]] as const) {
      const file = path.join(evidenceDir, name)
      fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n'); result.evidence.push(file)
    }
    const screenshot = path.join(evidenceDir, result.result === 'FAIL' ? '99-failure.png' : '99-page.png')
    await page.screenshot({ path: screenshot, fullPage: true }).then(() => result.evidence.push(screenshot)).catch(() => {})
    fs.writeFileSync(path.join(evidenceDir, 'agent-result.json'), JSON.stringify(result, null, 2) + '\n')
    await info.attach('agent-result', { path: path.join(evidenceDir, 'agent-result.json'), contentType: 'application/json' })
    if (result.result === 'INCONCLUSIVE') test.skip(true, result.error)
    expect(result.result, result.error || '实际检查与预期不符').toBe('PASS')
  } finally {
    await context.close()
  }
}
