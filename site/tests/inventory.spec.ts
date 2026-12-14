import fs from 'node:fs'
import path from 'node:path'
import { test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import { inspectRoute, type RouteRecord, type RouteResult } from '../lib/inspect-route'
import { primeSiteSession, type SiteRole } from '../lib/session'

/**
 * L2 全站只读巡检执行器。
 *
 * 定位是「采集器」：单条用例跑完全部路由，逐路由写结果、失败继续，
 * 不在这里断言产品对错——判定交给 site/lib/judge.ts 与报告脚本，
 * 避免「巡检挂了 = 产品挂了」这种错误归因。
 *
 * 每条路由由 inspect-route 新建 page 并在结束时关闭；路由超时不会把未完成的
 * 请求带进下一条路由。主查询监听在 page.goto 之前建立。
 */

const QA_ROOT = process.cwd()
const RUN_ID = process.env.SITE_RUN_ID || `site-${Date.now()}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site', RUN_ID)
const SHOT_DIR = path.join(REPORT_DIR, 'shots')
const RESULT_FILE = path.join(REPORT_DIR, 'routes.json')
const PAGES_FILE = path.join(QA_ROOT, 'config/site/pages.json')
const ROUTE_TIMEOUT = Number(process.env.SITE_ROUTE_TIMEOUT_MS || 45_000)
const MAIN_QUERY_WAIT = Number(process.env.SITE_QUERY_WAIT_MS || 8_000)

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

test('@site L2 全站只读巡检', async ({ context }) => {
  test.setTimeout(90 * 60_000)
  const role = (process.env.SITE_ROLE || 'admin').trim() as SiteRole
  const policy = loadPolicy(path.join(QA_ROOT, 'config/site/request-policy.json'))
  const baseUrl = String(process.env.BASE_URL || '')
  if (!baseUrl) throw new Error('.env 缺少 BASE_URL')
  const origin = new URL(baseUrl).origin
  await primeSiteSession(context, role)
  const guard = await installPolicyGuard(context, { policy, origin })

  // Service Worker 会绕过 context.route；巡检配置必须显式禁用，这里再兜底核一次。
  if (context.serviceWorkers().length > 0) {
    throw new Error('检测到已注册的 Service Worker：只读守卫无法覆盖其请求，请保持 serviceWorkers: "block"')
  }

  const routes = loadRoutes()
  const existing: RouteResult[] = process.env.SITE_FRESH === '1' ? [] : (readJson(RESULT_FILE, []) || [])
  const done = new Map(existing.map((item) => [item.id, item]))
  const results: RouteResult[] = [...existing]
  console.log(`[site] 巡检 ${routes.length} 条路由，角色 ${role}，已有结果 ${existing.length} 条`)

  for (const route of routes) {
    if (done.has(route.id)) { console.log(`[site] 跳过（已完成） ${route.id}`); continue }
    const record = await inspectRoute(context, route, {
      origin,
      role,
      guard,
      timeoutMs: ROUTE_TIMEOUT,
      queryWaitMs: MAIN_QUERY_WAIT,
      screenshotDir: SHOT_DIR,
      reportDir: REPORT_DIR
    })
    results.push(record)
    done.set(route.id, record)
    writeJson(RESULT_FILE, results)
    console.log(`[site] ${record.status} ${record.id} ${record.durationMs}ms ${record.mainQueryState} ${record.reasons.join('；')}`)
  }

  const countBy = (key: (item: RouteResult) => string) => results.reduce((acc: Record<string, number>, item) => {
    const value = key(item)
    acc[value] = (acc[value] || 0) + 1
    return acc
  }, {})
  const summary = {
    runId: RUN_ID,
    role,
    total: results.length,
    summary: countBy((item) => item.status),
    mainQueryStates: countBy((item) => item.mainQueryState),
    requiredQueryStates: countBy((item) => item.requiredQueryState),
    requestStats: guard.stats,
    requestDecisions: guard.decisions.length,
    websocketRoutes: guard.websocketRoutes,
    serviceWorkersBlocked: true,
    updatedAt: new Date().toISOString()
  }
  writeJson(path.join(REPORT_DIR, 'summary.json'), summary)
  writeJson(path.join(REPORT_DIR, 'request-decisions.json'), guard.decisions)
})