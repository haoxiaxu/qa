import path from 'node:path'
import {
  argValues, ensureDir, loadEnv, readJson, relative, runId, runDir, siteConfigDir, writeJson
} from './lib/util.mjs'

const REQUIRED = ['BASE_URL', 'TOKEN', 'VIEWER_TOKEN']
const OPTIONAL = ['PROVIDER_TOKEN', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_API_KEY', 'QA_AI_MODEL']

async function call(baseUrl, token, pathname) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    headers: { token, accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  })
  const body = await response.text()
  let json = null
  try { json = JSON.parse(body) } catch { /* 非 JSON 原样返回，交由上层判定 */ }
  return { status: response.status, code: json?.code, msg: json?.msg, data: json?.data, raw: json ? undefined : body.slice(0, 300) }
}

async function checkIdentity(baseUrl, label, token) {
  const user = await call(baseUrl, token, '/api/auth/getUserInfo')
  const menu = await call(baseUrl, token, '/api/auth/menu')
  const menuCount = Array.isArray(menu.data) ? menu.data.length : Array.isArray(menu.data?.data) ? menu.data.data.length : null
  return {
    label,
    tokenPresent: Boolean(token),
    userInfo: { status: user.status, code: user.code, ok: user.status === 200 && user.code === 0, name: user.data?.userName || user.data?.username || user.data?.name || '', data: user.data || null, raw: user.raw, msg: user.msg },
    menu: { status: menu.status, code: menu.code, ok: menu.status === 200 && menu.code === 0, count: menuCount, raw: menu.raw, msg: menu.msg }
  }
}

async function main() {
  const flags = argValues()
  const id = flags.get('run') || runId()
  const dir = ensureDir(runDir(id))
  const env = loadEnv()
  const baseUrl = String(env.BASE_URL || '').replace(/\/+$/, '')
  const missing = REQUIRED.filter((key) => !String(env[key] || '').trim())
  const missingOptional = OPTIONAL.filter((key) => !String(env[key] || '').trim())
  const result = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    required: Object.fromEntries(REQUIRED.map((key) => [key, Boolean(String(env[key] || '').trim())])),
    optional: Object.fromEntries(OPTIONAL.map((key) => [key, Boolean(String(env[key] || '').trim())])),
    missing,
    missingOptional,
    identities: [],
    gate: { passed: false, reasons: [] }
  }

  if (!baseUrl) result.gate.reasons.push('BASE_URL 缺失')
  else {
    for (const [label, key] of [['admin', 'TOKEN'], ['viewer', 'VIEWER_TOKEN']]) {
      if (!String(env[key] || '').trim()) { result.gate.reasons.push(`${key} 缺失，${label} 身份未验证`); continue }
      try {
        const identity = await checkIdentity(baseUrl, label, String(env[key]).trim())
        result.identities.push(identity)
        if (!identity.userInfo.ok) result.gate.reasons.push(`${label} getUserInfo 失败（HTTP ${identity.userInfo.status} / code ${identity.userInfo.code}）`)
        if (!identity.menu.ok) result.gate.reasons.push(`${label} /api/auth/menu 失败（HTTP ${identity.menu.status} / code ${identity.menu.code}）`)
      } catch (error) {
        result.gate.reasons.push(`${label} 身份验证请求异常：${error.message}`)
      }
    }
  }

  const roleDivergence = result.identities.length === 2
    ? { adminMenu: result.identities[0].menu.count, viewerMenu: result.identities[1].menu.count,
      differs: result.identities[0].menu.count !== result.identities[1].menu.count }
    : null
  result.roleDivergence = roleDivergence
  result.gate.passed = result.gate.reasons.length === 0
  writeJson(path.join(dir, 'env-check.json'), result)
  // 真实身份与菜单落盘：巡检注入只允许用这里抓到的真实 userInfo，绝不伪造管理员字段。
  for (const identity of result.identities) {
    const payload = { capturedAt: new Date().toISOString(), label: identity.label, userInfo: identity.userInfo.data || null, menu: identity.menu }
    writeJson(path.join(siteConfigDir(), `identity.${identity.label}.json`), payload)
    writeJson(path.join(siteConfigDir(), `menu.${identity.label}.json`), { capturedAt: payload.capturedAt, label: identity.label, userInfo: identity.userInfo, menu: identity.menu })
  }
  const pages = readJson(path.join(siteConfigDir(), 'pages.json'), null)
  console.log(JSON.stringify({
    report: relative(path.join(dir, 'env-check.json')),
    missing, missingOptional, roleDivergence,
    gate: result.gate,
    identities: result.identities.map((item) => ({ label: item.label, user: item.userInfo.name, userOk: item.userInfo.ok, menuOk: item.menu.ok, menuCount: item.menu.count })),
    pagesRegistered: pages?.totals?.pages || null
  }, null, 2))
  if (!result.gate.passed) process.exitCode = 2
}

main()
