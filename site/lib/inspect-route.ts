import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Response } from '@playwright/test'
import { entryToRegExp } from '../../scripts/site/lib/request-policy.mjs'
import {
  decide,
  type MainQueryObservation,
  type Observation,
  type PageType,
  type RequiredQueryExpectation,
  type RequiredQueryObservation
} from './judge'

/**
 * 单路由巡检执行器。
 *
 * 这里刻意不依赖 Playwright 的 test fixture：每条路由新建 page、结束即关闭，
 * 路由超时/异常时先关页面再返回，保证上一页的异步请求不会污染下一条路由。
 * 主查询监听在 page.goto 之前建立，导航期间发出的响应也能被捕获。
 */

export type RouteRecord = {
  id: string
  path: string
  title: string
  pageType: PageType
  mainQuery: { name: string; url: string; method: string } | null
  requiredQueries?: RequiredQueryExpectation[]
  params: string[]
  sample?: Record<string, string> | null
}

export type BlockedRequest = { method: string; url: string; reason: string }

export type RouteResult = {
  id: string
  path: string
  title: string
  pageType: PageType
  role: string
  status: string
  reasons: string[]
  expected: string[]
  docStatus: number | null
  durationMs: number
  observation: Observation
  mainQueryState: 'not-configured' | 'observed' | 'not-observed' | 'blocked'
  requiredQueryState: 'none' | 'all-success' | 'failed' | 'missing' | 'blocked'
  finalUrl: string
  pageTitle: string
  loginRedirect: boolean
  allowedWriteRequests: number
  blockedRequests: BlockedRequest[]
  consoleErrors: string[]
  requestFailures: string[]
  suppressed: { failures: number; console: number }
  screenshot: string
  startedAt: string
  finishedAt: string
}

type GuardDecision = {
  at?: string
  method: string
  url: string
  resourceType?: string
  action: string
  reason: string
  write?: boolean
}

export type GuardLike = {
  decisions: GuardDecision[]
  blockedUrls?: Set<string> | string[]
  stats?: Record<string, unknown>
}

export type InspectOptions = {
  origin: string
  role: string
  guard: GuardLike
  timeoutMs?: number
  queryWaitMs?: number
  screenshotDir: string
  reportDir: string
}

const DEFAULT_TIMEOUT = 45_000
const DEFAULT_QUERY_WAIT = 8_000

function remaining(deadline: number) {
  return deadline - Date.now()
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), Math.max(0, ms))
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

export function fillPath(route: RouteRecord) {
  let target = route.path
  if (route.params.length) {
    const sample = route.sample || {}
    for (const param of route.params) {
      const value = String(sample[param] || '').trim()
      if (!value) return null
      target = target.replace(new RegExp(`:${param}\\??\\b`), encodeURIComponent(value))
    }
  }
  return target
}

export function isLoginUrl(url: string) {
  try {
    const parsed = new URL(url)
    const loginPath = /\/(login|signin)(\/|$)/i.test(parsed.pathname) || /[#/](login|signin)(\/|$)/i.test(parsed.hash)
    const redirectQuery = /(^|[?&#])redirect=/i.test(parsed.search) || /(^|[?&#])redirect=/i.test(parsed.hash)
    return loginPath || redirectQuery
  } catch {
    return false
  }
}

function queryKey(query: RequiredQueryExpectation) {
  return `${String(query.method || 'GET').toUpperCase()} ${query.url.split('?')[0]}`
}

function queryMatchesUrl(query: RequiredQueryExpectation, url: string, method?: string) {
  try {
    const pattern = entryToRegExp(query.url.split('?')[0])
    const parsed = new URL(url)
    const methodMatches = !query.method || !method || method.toUpperCase() === String(query.method).toUpperCase()
    return methodMatches && pattern.test(parsed.pathname)
  } catch {
    return false
  }
}

function findBlockedQuery(
  query: RequiredQueryExpectation,
  guard: GuardLike,
  decisionStart: number
) {
  if (guard.decisions.slice(decisionStart).some((item) =>
    item.action === 'block' && queryMatchesUrl(query, item.url, item.method)
  )) return true

  for (const url of guard.blockedUrls || []) {
    if (queryMatchesUrl(query, url)) return true
  }
  return false
}

export async function inspectRoute(context: BrowserContext, route: RouteRecord, options: InspectOptions): Promise<RouteResult> {
  const startedAt = new Date().toISOString()
  const started = Date.now()
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT
  const deadline = started + timeoutMs
  const page = await context.newPage()
  const decisionStart = options.guard.decisions.length

  const consoleErrors: string[] = []
  const requestFailures: string[] = []
  let suppressedFailures = 0
  let suppressedConsole = 0
  const blockedUrls = () => {
    const urls = new Set<string>(options.guard.blockedUrls || [])
    for (const item of options.guard.decisions.slice(decisionStart)) {
      if (item.action === 'block') urls.add(item.url)
    }
    return urls
  }
  const onConsole = (message: { type: () => string; text: () => string }) => {
    if (message.type() !== 'error') return
    const text = message.text().slice(0, 300)
    if (/ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/.test(text)) { suppressedConsole += 1; return }
    consoleErrors.push(text)
  }
  const onFailed = (request: { url: () => string; method: () => string; failure: () => { errorText?: string } | null }) => {
    const errorText = request.failure()?.errorText || ''
    if (/ERR_ABORTED/.test(errorText) || blockedUrls().has(request.url())) { suppressedFailures += 1; return }
    requestFailures.push(`${request.method()} ${request.url()} ${errorText}`.slice(0, 300))
  }
  page.on('console', onConsole)
  page.on('requestfailed', onFailed)

  let docStatus: number | null = null
  let navError = ''
  let finalUrl = ''
  let pageTitle = ''
  let loginRedirect = false
  let mainQuery: MainQueryObservation | null = route.mainQuery
    ? { configured: true, observed: false, status: null, code: null, blocked: false }
    : { configured: false, observed: false, status: null, code: null, blocked: false }
  const requiredDefs = Array.isArray(route.requiredQueries) ? route.requiredQueries : []
  let requiredQueries: RequiredQueryObservation[] = requiredDefs.map((query) => ({
    ...query,
    observed: false,
    status: null,
    code: null,
    blocked: false
  }))
  let dom = { bodyTextLength: 0, tables: 0, searchForms: 0, forms: 0, canvases: 0, detailBlocks: 0 }
  let screenshot = ''

  try {
    const targetPath = fillPath(route)
    if (!targetPath) throw new Error('动态路由缺少有效样本，未发起访问')
    // 必须显式拼 origin：测试/巡检上下文里的 baseURL 可能指向真实平台，
    // 相对路径会被 Playwright 带到 baseURL，而不是本轮要访问的服务。
    const target = new URL(targetPath, options.origin).toString()

    // 主查询监听必须先于导航建立：首屏请求常常在 goto 解析前就发出。
    const queryBudget = Math.max(0, Math.min(options.queryWaitMs ?? DEFAULT_QUERY_WAIT, remaining(deadline) - 500))
    const waitForQuery = (query: RequiredQueryExpectation) => {
      if (queryBudget <= 0) return Promise.resolve({ error: new Error('query wait budget exhausted') })
      const pattern = entryToRegExp(query.url.split('?')[0])
      const method = String(query.method || 'GET').toUpperCase()
      return page.waitForResponse((candidate: Response) => {
        try {
          return pattern.test(new URL(candidate.url()).pathname) &&
            candidate.request().method().toUpperCase() === method
        } catch {
          return false
        }
      }, { timeout: queryBudget })
        .then((response) => ({ response }))
        .catch((error) => ({ error }))
    }

    let mainPromise: Promise<{ response?: Response; error?: unknown }> | null = null
    if (route.mainQuery) mainPromise = waitForQuery(route.mainQuery)

    const requiredPromises = new Map<string, Promise<{ response?: Response; error?: unknown }>>()
    for (const query of requiredDefs) {
      requiredPromises.set(queryKey(query), waitForQuery(query))
    }

    const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: Math.max(1000, remaining(deadline)) })
    docStatus = response ? response.status() : null

    const settle = Math.min(800, Math.max(0, remaining(deadline)))
    if (settle > 0) await page.waitForTimeout(settle)

    finalUrl = page.url()
    pageTitle = (await withDeadline(page.title().catch(() => ''), 3000)) ?? ''
    loginRedirect = isLoginUrl(finalUrl)

    if (route.mainQuery && mainQuery) {
      const blockedMain = () => {
        const pattern = entryToRegExp(route.mainQuery!.url.split('?')[0])
        return options.guard.decisions.slice(decisionStart).find((item) => {
          if (item.action !== 'block') return false
          try { return pattern.test(new URL(item.url).pathname) } catch { return false }
        })
      }

      if (blockedMain()) {
        mainQuery = { configured: true, observed: false, status: null, code: null, blocked: true }
      } else if (mainPromise && !loginRedirect) {
        const outcome = await withDeadline(mainPromise, Math.max(0, Math.min(options.queryWaitMs ?? DEFAULT_QUERY_WAIT, remaining(deadline))))
        if (outcome?.response) {
          const resp = outcome.response
          const text = (await withDeadline(resp.text().catch(() => ''), 3000)) ?? ''
          let code: number | null = null
          try { code = JSON.parse(text)?.code ?? null } catch { code = null }
          mainQuery = { configured: true, observed: true, status: resp.status(), code, blocked: false }
        } else if (blockedMain()) {
          mainQuery = { configured: true, observed: false, status: null, code: null, blocked: true }
        } else {
          mainQuery = { configured: true, observed: false, status: null, code: null, blocked: false }
        }
      }

      if (loginRedirect) mainQuery = { configured: true, observed: false, status: null, code: null, blocked: false }
    }

    if (requiredDefs.length) {
      requiredQueries = []
      for (const query of requiredDefs) {
        const base: RequiredQueryObservation = {
          ...query,
          observed: false,
          status: null,
          code: null,
          blocked: false
        }

        if (loginRedirect) {
          requiredQueries.push(base)
          continue
        }

        if (findBlockedQuery(query, options.guard, decisionStart)) {
          requiredQueries.push({ ...base, blocked: true })
          continue
        }

        const fallbackOutcome: { response?: Response; error?: unknown } = {}
        const queryPromise = requiredPromises.get(queryKey(query)) ?? Promise.resolve(fallbackOutcome)
        const outcome = await withDeadline(
          queryPromise,
          Math.max(0, Math.min(options.queryWaitMs ?? DEFAULT_QUERY_WAIT, remaining(deadline)))
        )

        if (outcome?.response) {
          const resp = outcome.response
          const text = (await withDeadline(resp.text().catch(() => ''), 3000)) ?? ''
          let code: number | null = null
          try { code = JSON.parse(text)?.code ?? null } catch { code = null }
          requiredQueries.push({
            ...base,
            observed: true,
            status: resp.status(),
            code,
            blocked: false
          })
        } else if (findBlockedQuery(query, options.guard, decisionStart)) {
          requiredQueries.push({ ...base, blocked: true })
        } else {
          requiredQueries.push(base)
        }
      }
    }

    try {
      dom = (await withDeadline(page.evaluate(() => ({
        bodyTextLength: (document.body?.innerText || '').trim().length,
        tables: document.querySelectorAll('.el-table, table').length,
        searchForms: document.querySelectorAll('.search-form, .el-form--inline, form').length,
        forms: document.querySelectorAll('.el-form, form').length,
        canvases: document.querySelectorAll('canvas, .echarts, .chart').length,
        detailBlocks: document.querySelectorAll('.el-descriptions, .detail, .info-card').length
      })), Math.max(1000, Math.min(5000, remaining(deadline))))) ?? dom
    } catch {
      /* 页面已崩溃时保持零值，交给判定器记 FAIL */
    }

    try {
      fs.mkdirSync(options.screenshotDir, { recursive: true })
      const file = path.join(options.screenshotDir, `${route.id.replace(/[^A-Za-z0-9_.-]/g, '_')}.png`)
      await page.screenshot({ path: file, fullPage: false, timeout: Math.max(1000, Math.min(15_000, remaining(deadline))) })
      screenshot = path.relative(options.reportDir, file).split(path.sep).join('/')
    } catch {
      screenshot = ''
    }
  } catch (error: any) {
    const message = String(error?.message || error).slice(0, 300)
    navError = remaining(deadline) <= 0 || /Timeout/i.test(message) ? `单路由超时（>${timeoutMs}ms）` : message
  } finally {
    page.off('console', onConsole)
    page.off('requestfailed', onFailed)
    // 先关页面：未完成的 goto / waitForResponse / fetch 会随之取消，
    // 下一条路由拿到的是一张干净的 page，不会继承上一页的异步任务。
    await Promise.race([
      page.close().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 5000))
    ])
  }

  const observation: Observation = {
    pageType: route.pageType,
    docStatus,
    navError,
    loginRedirect,
    finalUrl,
    ...dom,
    mainQuery,
    requiredQueries,
    consoleErrors: consoleErrors.length,
    requestFailures: requestFailures.length
  }
  const verdict = decide(observation)
  const decisions = options.guard.decisions.slice(decisionStart)
  const blockedRequests = decisions
    .filter((item) => item.action === 'block')
    .map((item) => ({ method: item.method, url: item.url, reason: item.reason }))
  const allowedWriteRequests = decisions.filter((item) => item.action === 'allow' && item.write).length
  const mainQueryState = !mainQuery?.configured
    ? 'not-configured'
    : mainQuery.blocked
      ? 'blocked'
      : mainQuery.observed
        ? 'observed'
        : 'not-observed'

  let requiredQueryState: RouteResult['requiredQueryState'] = 'none'
  if (requiredQueries.length) {
    if (requiredQueries.some((item) => item.blocked)) requiredQueryState = 'blocked'
    else if (requiredQueries.some((item) =>
      item.observed && (
        item.status !== (item.expectedStatus ?? 200) ||
        item.code !== (item.expectedCode ?? 0)
      )
    )) requiredQueryState = 'failed'
    else if (requiredQueries.every((item) =>
      item.observed &&
      item.status === (item.expectedStatus ?? 200) &&
      item.code === (item.expectedCode ?? 0)
    )) requiredQueryState = 'all-success'
    else requiredQueryState = 'missing'
  }

  return {
    id: route.id,
    path: route.path,
    title: route.title,
    pageType: route.pageType,
    role: options.role,
    status: verdict.status,
    reasons: verdict.reasons,
    expected: verdict.expected,
    docStatus,
    durationMs: Date.now() - started,
    observation,
    mainQueryState,
    requiredQueryState,
    finalUrl,
    pageTitle,
    loginRedirect,
    allowedWriteRequests,
    blockedRequests: blockedRequests.slice(0, 50),
    consoleErrors: consoleErrors.slice(0, 10),
    requestFailures: requestFailures.slice(0, 10),
    suppressed: { failures: suppressedFailures, console: suppressedConsole },
    screenshot,
    startedAt,
    finishedAt: new Date().toISOString()
  }
}