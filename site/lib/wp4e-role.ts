import fs from 'node:fs'
import path from 'node:path'
import type { APIResponse, BrowserContext, Page, Response } from '@playwright/test'
import {
  bootstrapRealMenu,
  captureScreenshot,
  readJsonResponse
} from './dynamic-chain-kit'
import { identityFile, primeSiteSession, readIdentity, tokenFor, type SiteRole } from './session'
import {
  aggregateRoleVerdict,
  checkProtectedApi,
  classifyRoleObservation,
  flattenMenu,
  mapRouteToMenu,
  normalizeMenuPath,
  renderRoleMarkdown
} from '../../scripts/site/lib/wp4e-role.mjs'

type GuardLike = { decisions: any[] }

type Wp4eRoute = {
  key: string
  routeId: string
  name: string
  path: string
  menuPath: string
  apis: Array<{ method: string; path: string; match?: string }>
}

type Wp4eOptions = {
  origin: string
  role: SiteRole
  guard: GuardLike
  reportDir: string
  timeoutMs: number
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function maskAccount(account: string) {
  const text = String(account || '')
  if (text.length <= 2) return text ? `${text[0]}***` : '-'
  return `${text.slice(0, 2)}***${text.slice(-1)}`
}

async function readApiJson(response: APIResponse) {
  try {
    return await response.json()
  } catch {
    return null
  }
}

async function fetchIdentityAndMenu(context: BrowserContext, origin: string, token: string) {
  const headers = { token, Accept: 'application/json' }
  const [userResponse, menuResponse] = await Promise.all([
    context.request.get(`${origin}/api/auth/getUserInfo`, { headers, timeout: 15_000 }),
    context.request.get(`${origin}/api/auth/menu`, { headers, timeout: 15_000 })
  ])
  const userJson = await readApiJson(userResponse)
  const menuJson = await readApiJson(menuResponse)
  const userData = userJson?.data || null
  const menuData = menuJson?.data
  const identity = {
    ok: userResponse.status() === 200 && userJson?.code === 0,
    httpStatus: userResponse.status(),
    code: userJson?.code ?? null,
    msg: userJson?.msg || '',
    accountMasked: maskAccount(userData?.account || userData?.userName || ''),
    nickName: String(userData?.nickName || userData?.userName || '').slice(0, 30),
    whetherAdmin: userData?.whetherAdmin ?? null,
    roles: Array.isArray(userData?.roles) ? userData.roles.map((role: any) => role.roleName).filter(Boolean) : [],
    id: userData?.id ? String(userData.id) : ''
  }
  const menu = {
    ok: menuResponse.status() === 200 && menuJson?.code === 0 && Array.isArray(menuData),
    httpStatus: menuResponse.status(),
    code: menuJson?.code ?? null,
    msg: menuJson?.msg || '',
    count: Array.isArray(menuData) ? menuData.length : null,
    flatCount: Array.isArray(menuData) ? flattenMenu(menuData).length : null,
    data: Array.isArray(menuData) ? menuData : []
  }
  return { identity, menu }
}

async function summarizeSafety(guard: GuardLike) {
  const writeRequests = guard.decisions.filter((decision) => {
    if (!decision.write) return false
    let pathname = ''
    try {
      pathname = new URL(decision.url).pathname
    } catch {
      pathname = String(decision.url || '')
    }
    if (/\/api\/sys\/analytics\//i.test(pathname)) return false
    const looksWrite = /(save|submit|delete|remove|update|add|create|edit|audit|approve|reject|publish|offline|cancel|revoke|import|upload|bind|config)/i.test(pathname)
    const looksRead = /(query|detail|list|page|search|get|check|validate|export|download|recommend|analytics|track|report|stat)/i.test(pathname)
    return looksWrite && !looksRead
  }).map((decision) => ({ method: decision.method, url: decision.url, action: decision.action, reason: decision.reason }))
  return { writeCount: writeRequests.length, writeRequests: writeRequests.slice(0, 10) }
}

async function waitForPage(page: Page) {
  await page.waitForTimeout(1_200)
  await page.waitForFunction(() => String(document.body.innerText || '').length > 60, undefined, { timeout: 8_000 }).catch(() => undefined)
  await page.waitForTimeout(1_200)
}

export async function runWp4eRole(context: BrowserContext, route: Wp4eRoute, options: Wp4eOptions) {
  const started = Date.now()
  const page = await context.newPage()
  const shots: string[] = []
  const jsErrors: string[] = []
  const apiResponses: any[] = []
  page.on('pageerror', (error) => jsErrors.push(String((error as Error)?.message || error).slice(0, 200)))
  page.on('response', async (response: Response) => {
    const url = response.url()
    if (!url.includes('/api/')) return
    let code: number | null = null
    try {
      const json = await readJsonResponse(response)
      code = json?.code ?? null
    } catch {
      code = null
    }
    let method = 'GET'
    try {
      method = response.request().method()
    } catch {
      method = 'GET'
    }
    let pathname = url
    try {
      pathname = new URL(url).pathname
    } catch {
      pathname = url
    }
    apiResponses.push({ method, url: pathname, httpStatus: response.status(), code })
  })

  const result: any = {
    key: route.key,
    routeId: route.routeId,
    name: route.name,
    role: options.role,
    path: route.path,
    status: 'FAIL',
    reasonCode: 'not-run',
    reasons: [],
    startedAt: new Date().toISOString(),
    durationMs: 0,
    identity: {},
    identitySource: {},
    menu: {},
    access: {},
    protectedApi: {},
    authFailures: [],
    jsErrors,
    suspectedGuardGap: false,
    safety: { writeCount: 0 },
    screenshots: shots
  }

  try {
    const token = tokenFor(options.role)
    await primeSiteSession(context, options.role)
    let fileIdentity: any = null
    try {
      fileIdentity = readIdentity(options.role)
    } catch (error) {
      fileIdentity = { error: String((error as Error).message || error) }
    }
    const live = await fetchIdentityAndMenu(context, options.origin, token)
    result.identity = live.identity
    result.menu = {
      ok: live.menu.ok,
      httpStatus: live.menu.httpStatus,
      code: live.menu.code,
      msg: live.menu.msg,
      count: live.menu.count,
      flatCount: live.menu.flatCount,
      source: 'GET /api/auth/menu',
      mapped: false,
      expected: normalizeMenuPath(route.menuPath),
      matches: []
    }
    result.identitySource = {
      file: path.relative(process.cwd(), identityFile(options.role)).replace(/\\/g, '/'),
      capturedAt: fileIdentity?.capturedAt || null,
      accountMasked: maskAccount(fileIdentity?.userInfo?.account || ''),
      accountMatches: Boolean(fileIdentity?.userInfo?.account && live.identity.accountMasked === maskAccount(fileIdentity.userInfo.account)),
      error: fileIdentity?.error || null
    }

    if (live.menu.ok) {
      const mapping = mapRouteToMenu(flattenMenu(live.menu.data), route)
      result.menu = { ...result.menu, ...mapping }
    }

    // 只有身份与菜单都有效时才把真实菜单写入 sessionStorage；失效身份不伪造菜单。
    if (live.identity.ok && live.menu.ok) {
      const bootstrap = await bootstrapRealMenu(context, options.origin, token)
      result.menu.bootstrap = { outcome: bootstrap.outcome, httpStatus: bootstrap.httpStatus, code: bootstrap.code, count: bootstrap.menuCount }
    }

    await page.goto(`${options.origin}${route.path}`, { waitUntil: 'domcontentloaded', timeout: Math.min(30_000, options.timeoutMs) }).catch(() => undefined)
    await waitForPage(page)
    let pathname = page.url()
    try {
      pathname = new URL(page.url()).pathname
    } catch {
      pathname = page.url()
    }
    const bodyText = String(await page.evaluate(() => document.body.innerText || '').catch(() => ''))
    const expectedPath = route.path.toLowerCase()
    result.access = {
      finalUrl: page.url(),
      pathname,
      expectedPath: route.path,
      pathMatched: pathname.toLowerCase() === expectedPath || pathname.toLowerCase().startsWith(`${expectedPath}/`),
      loginRedirect: /^\/login/i.test(pathname),
      rendered: bodyText.replace(/\s+/g, '').length > 60 && !/^\/login/i.test(pathname),
      textLength: bodyText.replace(/\s+/g, '').length,
      title: (await page.title().catch(() => '')).slice(0, 80)
    }

    const expectedApi = (route.apis || [])[0]
    result.protectedApi = checkProtectedApi(expectedApi, apiResponses)
    result.authFailures = apiResponses
      .filter((item) => [401, 403].includes(Number(item.httpStatus)) || [401, 403].includes(Number(item.code)))
      .map((item) => ({ method: item.method, path: item.url, httpStatus: item.httpStatus, code: item.code }))

    shots.push(await captureScreenshot(page, options.reportDir, `${route.key}-${options.role}.png`))
    result.safety = await summarizeSafety(options.guard)

    const verdict: any = classifyRoleObservation(route, {
      role: options.role,
      identity: result.identity,
      menu: result.menu,
      access: result.access,
      protectedApi: result.protectedApi,
      authFailures: result.authFailures,
      jsErrors,
      safety: result.safety
    })
    result.status = verdict.status
    result.reasonCode = verdict.reasonCode
    result.reasons = verdict.reasons || []
    result.suspectedGuardGap = Boolean(verdict.suspectedGuardGap)
  } catch (error) {
    result.status = 'FAIL'
    result.reasonCode = 'execution-error'
    result.reasons = [String((error as Error)?.message || error)]
    result.executionError = String((error as Error)?.message || error)
    shots.push(await captureScreenshot(page, options.reportDir, `${route.key}-${options.role}-error.png`))
  } finally {
    result.durationMs = Date.now() - started
    await page.close().catch(() => undefined)
  }

  writeJson(path.join(options.reportDir, 'chain.json'), result)
  fs.writeFileSync(path.join(options.reportDir, 'chain.md'), renderRoleMarkdown(result))
  return result
}