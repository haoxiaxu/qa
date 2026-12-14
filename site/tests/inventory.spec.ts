import fs from 'node:fs'
import path from 'node:path'
import { test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { entryToRegExp, loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import { decide, type Observation, type PageType } from '../lib/judge'
import { primeSiteSession, type SiteRole } from '../lib/session'

/**
 * L2 全站只读巡检执行器。
 *
 * 定位是「采集器」：单条用例跑完全部路由，逐路由写结果、失败继续，
 * 不在这里断言产品对错——判定交给 site/lib/judge.ts 与报告脚本，
 * 避免「巡检挂了 = 产品挂了」这种错误归因。
 */

const QA_ROOT = process.cwd()
const RUN_ID = process.env.SITE_RUN_ID || `site-${Date.now()}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site', RUN_ID)
const SHOT_DIR = path.join(REPORT_DIR, 'shots')
const RESULT_FILE = path.join(REPORT_DIR, 'routes.json')
const PAGES_FILE = path.join(QA_ROOT, 'config/site/pages.json')
const ROUTE_TIMEOUT = Number(process.env.SITE_ROUTE_TIMEOUT_MS || 45_000)
const MAIN_QUERY_WAIT = Number(process.env.SITE_QUERY_WAIT_MS || 8_000)

type RouteRecord = {
  id: string
  path: string
  title: string
  pageType: PageType
  mainQuery: { name: string; url: string; method: string } | null
  params: string[]
  sample?: Record<string, string> | null
}

type RouteResult = {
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
  blockedRequests: { method: string; url: string; reason: string }[]
  consoleErrors: string[]
  requestFailures: string[]
  suppressed: { failures: number; console: number }
  screenshot: string
  startedAt: string
  finishedAt: string
}

function readJson(file: string, fallback: any = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function loadRoutes(): RouteRecord[] {
  const pages = readJson(PAGES_FILE, null)
  if (!pages) throw new Error('缺少 config/site/pages.json，请先运行 npm run site:scan')
  let routes: RouteRecord[] = pages.pages.filter((item: RouteRecord) => item.pageType !== 'layout')
  const only = String(process.env.SITE_ONLY || '').trim()
  if (only) {
    const tokens = only.split(',').map((item) => item.trim()).filter(Boolean)
    routes = routes.filter((item) => tokens.includes(item.id) || tokens.includes(item.path))
  }
  const limit = Number(process.env.SITE_LIMIT || 0)
  if (Number.isInteger(limit) && limit > 0) routes = routes.slice(0, limit)
  return routes
}

function fillPath(route: RouteRecord) {
  let target = route.path
  if (route.params.length) {
    const sample = route.sample || {}
    for (const param of route.params) {
      const value = String(sample[param] || '').trim()
      if (!value) return null
      target = target.replace(new RegExp(`:${param}\\b`), encodeURIComponent(value))
    }
  }
  return target
}

async function inspect(page: any, route: RouteRecord, guard: { decisions: any[] }, role: string): Promise<RouteResult> {
  const startedAt = new Date().toISOString()
  const started = Date.now()
  const consoleErrors: string[] = []
  const requestFailures: string[] = []
  const decisionStart = guard.decisions.length
  let suppressedFailures = 0
  let suppressedConsole = 0
  // 被只读策略拦下的请求、以及切页时被导航取消的请求，都不是产品失败；
  // 但必须单独计数，避免「过滤后一片祥和」掩盖策略过严。
  const blockedUrls = () => new Set(guard.decisions.slice(decisionStart).filter((item: any) => item.action === 'block').map((item: any) => item.url))
  const onConsole = (message: any) => {
    if (message.type() !== 'error') return
    const text = message.text().slice(0, 300)
    if (/ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/.test(text)) { suppressedConsole += 1; return }
    consoleErrors.push(text)
  }
  const onFailed = (request: any) => {
    const errorText = request.failure()?.errorText || ''
    if (/ERR_ABORTED/.test(errorText) || blockedUrls().has(request.url())) { suppressedFailures += 1; return }
    requestFailures.push(`${request.method()} ${request.url()} ${errorText}`.slice(0, 300))
  }
  page.on('console', onConsole)
  page.on('requestfailed', onFailed)
  const target = fillPath(route)
  let docStatus: number | null = null
  let navError = ''
  let mainQuery: Observation['mainQuery'] = null

  try {
    if (!target) throw new Error('动态路由缺少有效样本，未发起访问')
    const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    docStatus = response ? response.status() : null

    if (route.mainQuery) {
      const pattern = entryToRegExp(route.mainQuery.url.split('?')[0])
      const blocked = guard.decisions.slice(decisionStart).filter((item: any) => item.action === 'block')
      const blockedMain = blocked.find((item: any) => {
        try { return pattern.test(new URL(item.url).pathname) } catch { return false }
      })
      if (blockedMain) mainQuery = { status: null, code: null, blocked: true }
      else {
        try {
          const resp = await page.waitForResponse((candidate: any) => {
            try { return pattern.test(new URL(candidate.url()).pathname) && candidate.request().method().toUpperCase() === route.mainQuery!.method.toUpperCase() } catch { return false }
          }, { timeout: MAIN_QUERY_WAIT })
          const text = await resp.text().catch(() => '')
          let code: number | null = null
          try { code = JSON.parse(text)?.code ?? null } catch { code = null }
          mainQuery = { status: resp.status(), code, blocked: false }
        } catch {
          mainQuery = { status: null, code: null, blocked: false }
        }
      }
    }
    await page.waitForTimeout(800)
  } catch (error: any) {
    navError = String(error?.message || error).slice(0, 300)
  }

  let dom = { bodyTextLength: 0, tables: 0, searchForms: 0, forms: 0, canvases: 0, detailBlocks: 0 }
  try {
    dom = await page.evaluate(() => ({
      bodyTextLength: (document.body?.innerText || '').trim().length,
      tables: document.querySelectorAll('.el-table, table').length,
      searchForms: document.querySelectorAll('.search-form, .el-form--inline, form').length,
      forms: document.querySelectorAll('.el-form, form').length,
      canvases: document.querySelectorAll('canvas, .echarts, .chart').length,
      detailBlocks: document.querySelectorAll('.el-descriptions, .detail, .info-card').length
    }))
  } catch { /* 页面已崩溃时保持零值，交给判定器记 FAIL */ }

  const blockedRequests = guard.decisions.slice(decisionStart)
    .filter((item: any) => item.action === 'block')
    .map((item: any) => ({ method: item.method, url: item.url, reason: item.reason }))

  const observation: Observation = {
    pageType: route.pageType, docStatus, navError, ...dom, mainQuery,
    consoleErrors: consoleErrors.length, requestFailures: requestFailures.length
  }
  const verdict = decide(observation)

  let screenshot = ''
  try {
    fs.mkdirSync(SHOT_DIR, { recursive: true })
    const file = path.join(SHOT_DIR, `${route.id.replace(/[^A-Za-z0-9_.-]/g, '_')}.png`)
    await page.screenshot({ path: file, fullPage: false, timeout: 15_000 })
    screenshot = path.relative(REPORT_DIR, file).split(path.sep).join('/')
  } catch { screenshot = '' }

  page.off('console', onConsole)
  page.off('requestfailed', onFailed)

  return {
    id: route.id, path: route.path, title: route.title, pageType: route.pageType, role,
    status: verdict.status, reasons: verdict.reasons, expected: verdict.expected,
    docStatus, durationMs: Date.now() - started, observation,
    blockedRequests: blockedRequests.slice(0, 50),
    consoleErrors: consoleErrors.slice(0, 10),
    requestFailures: requestFailures.slice(0, 10),
    suppressed: { failures: suppressedFailures, console: suppressedConsole },
    screenshot, startedAt, finishedAt: new Date().toISOString()
  }
}

test('@site L2 全站只读巡检', async ({ page, context }) => {
  test.setTimeout(90 * 60_000)
  const role = (process.env.SITE_ROLE || 'admin').trim() as SiteRole
  const policy = loadPolicy(path.join(QA_ROOT, 'config/site/request-policy.json'))
  const origin = new URL(String(process.env.BASE_URL || '')).origin
  await primeSiteSession(context, role)
  const guard = installPolicyGuard(context, { policy, origin })

  const routes = loadRoutes()
  const existing: RouteResult[] = process.env.SITE_FRESH === '1' ? [] : (readJson(RESULT_FILE, []) || [])
  const done = new Map(existing.map((item) => [item.id, item]))
  const results: RouteResult[] = [...existing]
  console.log(`[site] 巡检 ${routes.length} 条路由，角色 ${role}，已有结果 ${existing.length} 条`)

  for (const route of routes) {
    if (done.has(route.id)) { console.log(`[site] 跳过（已完成） ${route.id}`); continue }
    if (route.pageType === 'layout') {
      const record: RouteResult = {
        id: route.id, path: route.path, title: route.title, pageType: 'layout', role,
        status: 'BLOCKED', reasons: ['布局容器路由，不参与 L2'], expected: [], docStatus: null,
        durationMs: 0, observation: { pageType: 'layout', docStatus: null, navError: '', bodyTextLength: 0, tables: 0, searchForms: 0, forms: 0, canvases: 0, detailBlocks: 0, mainQuery: null, consoleErrors: 0, requestFailures: 0 },
        blockedRequests: [], consoleErrors: [], requestFailures: [], suppressed: { failures: 0, console: 0 }, screenshot: '',
        startedAt: new Date().toISOString(), finishedAt: new Date().toISOString()
      }
      results.push(record); done.set(route.id, record); writeJson(RESULT_FILE, results); continue
    }
    const started = Date.now()
    let record: RouteResult
    try {
      record = await Promise.race([
        inspect(page, route, guard as any, role),
        new Promise<RouteResult>((_, reject) => setTimeout(() => reject(new Error(`单路由超时（>${ROUTE_TIMEOUT}ms）`)), ROUTE_TIMEOUT))
      ])
    } catch (error: any) {
      record = {
        id: route.id, path: route.path, title: route.title, pageType: route.pageType, role,
        status: 'BLOCKED', reasons: [`巡检超时或异常：${String(error?.message || error).slice(0, 200)}`], expected: [],
        docStatus: null, durationMs: Date.now() - started,
        observation: { pageType: route.pageType, docStatus: null, navError: 'timeout', bodyTextLength: 0, tables: 0, searchForms: 0, forms: 0, canvases: 0, detailBlocks: 0, mainQuery: null, consoleErrors: 0, requestFailures: 0 },
        blockedRequests: [], consoleErrors: [], requestFailures: [], suppressed: { failures: 0, console: 0 }, screenshot: '',
        startedAt: new Date().toISOString(), finishedAt: new Date().toISOString()
      }
      await page.goto('about:blank').catch(() => {})
    }
    results.push(record); done.set(route.id, record)
    writeJson(RESULT_FILE, results)
    console.log(`[site] ${record.status} ${record.id} ${record.durationMs}ms ${record.reasons.join('；')}`)
  }

  const summary = results.reduce((acc: Record<string, number>, item) => { acc[item.status] = (acc[item.status] || 0) + 1; return acc }, {})
  writeJson(path.join(REPORT_DIR, 'summary.json'), { runId: RUN_ID, role, total: results.length, summary, updatedAt: new Date().toISOString() })
})
