import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page, Response } from '@playwright/test'
import {
  bootstrapRealMenu,
  captureScreenshot,
  readJsonResponse,
  waitForTableSettled
} from './dynamic-chain-kit'
import {
  checkApiResults,
  checkCharts,
  checkComponents,
  checkContent,
  checkFlow,
  checkMetricCorrespondence,
  classifySpecialPage,
  normalizeText,
  renderSpecialMarkdown
} from '../../scripts/site/lib/wp4d-special.mjs'

type GuardLike = { decisions: any[] }

type Wp4dRoute = {
  key: string
  routeId: string
  name: string
  specialType: 'custom' | 'dashboard' | 'business'
  path: string
  allowedFinalPaths?: string[]
  entry: any
  expectedTexts?: string[]
  minTextLength?: number
  tables?: number
  minRows?: number
  buttons?: string[]
  tabs?: string[]
  components?: Array<{ name: string; selector: string; min: number }>
  apis?: Array<{ key?: string; method: string; path: string; match: string; required?: boolean }>
  charts?: { min: number }
  metricCorrespondence?: boolean
  flow?: any
  requireApiData?: boolean
}

type Wp4dOptions = {
  origin: string
  role: 'admin' | 'viewer'
  token: string
  guard: GuardLike
  reportDir: string
  timeoutMs: number
}

class Wp4dBlocked extends Error {
  reasonCode: string
  reasons: string[]
  entry?: any

  constructor(reasonCode: string, reasons: string[], entry?: any) {
    super(reasons.join('；') || reasonCode)
    this.reasonCode = reasonCode
    this.reasons = reasons
    this.entry = entry
  }
}

const ACTION_WORDS = /提交|审批|审核|通过|拒绝|结项|确认|发布|激活|转化中止|进展填报|分润|撤回|撤销/

function summarizeSafety(guard: GuardLike, decisionStart: number) {
  const decisions = guard.decisions.slice(decisionStart)
  const writeDecisions = decisions.filter((decision) => {
    if (!decision.write) return false
    let pathname = ''
    try {
      pathname = new URL(decision.url).pathname
    } catch {
      pathname = String(decision.url || '')
    }
    if (/\/api\/sys\/analytics\//i.test(pathname)) return false
    // POST 不必然是业务写：按接口名区分查询与真正写操作，避免把统计/分页查询误报为写。
    const looksWrite = /(save|submit|delete|remove|update|add|create|edit|audit|approve|reject|publish|offline|cancel|revoke|import|upload|bind|config)/i.test(pathname)
    const looksRead = /(query|detail|list|page|search|get|check|validate|export|download|recommend|analytics|track|report|stat)/i.test(pathname)
    return looksWrite && !looksRead
  })
  return {
    nonGetRequestCount: decisions.filter((decision) => !['GET', 'HEAD', 'OPTIONS'].includes(String(decision.method || '').toUpperCase())).length,
    writeCount: writeDecisions.length,
    allowedWriteCount: writeDecisions.filter((decision) => decision.action === 'allow').length,
    blockedWriteCount: writeDecisions.filter((decision) => decision.action === 'block').length,
    writeRequests: writeDecisions.slice(0, 10).map((decision) => ({ method: decision.method, url: decision.url, action: decision.action, reason: decision.reason }))
  }
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function maskSensitive(text: string) {
  return normalizeText(text)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '***@***')
    .replace(/1[3-9]\d{9}/g, '1**********')
    .slice(0, 160)
}

async function gotoWithRetry(page: Page, url: string, timeoutMs: number) {
  let lastError: unknown
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
      return
    } catch (error) {
      lastError = error
      if (attempt < 2) await page.waitForTimeout(700)
    }
  }
  throw lastError
}

async function waitForReady(page: Page, charts = false) {
  await page.waitForTimeout(600)
  await page.waitForFunction(() => String(document.body.innerText || '').length > 80, undefined, { timeout: 10_000 }).catch(() => undefined)
  await page.waitForTimeout(charts ? 2_600 : 1_200)
}

function rows(page: Page) {
  return page.locator('.el-table__body-wrapper tbody tr')
}

async function clickTextInRow(page: Page, row: any, label: string) {
  const target = row.getByText(new RegExp(`^\\s*${label}\\s*$`)).first()
  if (!(await target.count().catch(() => 0))) return false
  if (!(await target.isVisible().catch(() => false))) return false
  const disabled = await target.evaluate((element: Element) => {
    const node = element as HTMLElement
    const button = node.closest('button, .el-button, .el-link, a') as HTMLElement | null
    return Boolean(
      (button as HTMLButtonElement | null)?.disabled
      || node.classList.contains('is-disabled')
      || node.closest('.is-disabled')
      || button?.classList.contains('is-disabled')
    )
  }).catch(() => false)
  if (disabled) return false
  await target.click({ timeout: 10_000 })
  return true
}

async function clickHeaderButton(page: Page, label: string) {
  const pattern = new RegExp(`^\\s*${label}\\s*$`)
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const button = page.getByRole('button', { name: pattern }).first()
    if ((await button.count().catch(() => 0)) && (await button.isVisible().catch(() => false)) && !(await button.isDisabled().catch(() => true))) {
      await button.click({ timeout: 10_000 })
      return true
    }
    await page.waitForTimeout(400)
  }
  return false
}

async function entryRow(page: Page, entry: any, options: Wp4dOptions) {
  await gotoWithRetry(page, `${options.origin}${entry.parentPath}`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await rows(page).first().waitFor({ state: 'visible', timeout: 12_000 }).catch(() => undefined)
  const count = await rows(page).count().catch(() => 0)
  if (!count) throw new Wp4dBlocked('no-row-data', [`父级 ${entry.parentPath} 没有真实数据行`], { mode: 'row', parentPath: entry.parentPath, clicked: false })
  for (let index = 0; index < Math.min(count, 10); index += 1) {
    const row = rows(page).nth(index)
    if (!(await row.isVisible().catch(() => false))) continue
    const rowText = maskSensitive(await row.innerText().catch(() => ''))
    if (await clickTextInRow(page, row, entry.actionLabel)) {
      await page.waitForTimeout(1_000)
      return { mode: 'row', parentPath: entry.parentPath, clicked: true, rowIndex: index, rowCount: count, rowText }
    }
  }
  throw new Wp4dBlocked('entry-disabled', [`检查 ${Math.min(count, 10)} 行，“${entry.actionLabel}”入口不可用`], { mode: 'row', parentPath: entry.parentPath, clicked: false, rowCount: count })
}

async function entryMore(page: Page, entry: any, options: Wp4dOptions) {
  await gotoWithRetry(page, `${options.origin}${entry.parentPath}`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await rows(page).first().waitFor({ state: 'visible', timeout: 12_000 }).catch(() => undefined)
  const count = await rows(page).count().catch(() => 0)
  let disabled = 0
  for (let index = 0; index < Math.min(count, 12); index += 1) {
    const row = rows(page).nth(index)
    if (!(await row.isVisible().catch(() => false))) continue
    const more = row.getByRole('button', { name: /更\s*多/ }).first()
    if (!(await more.count().catch(() => 0)) || !(await more.isVisible().catch(() => false))) continue
    await more.click({ timeout: 5_000 }).catch(() => undefined)
    await page.waitForTimeout(350)
    const item = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item')
      .filter({ hasText: new RegExp(`^\\s*${entry.actionLabel}\\s*$`) }).first()
    const visible = await item.waitFor({ state: 'visible', timeout: 1_500 }).then(() => true).catch(() => false)
    if (!visible) {
      await page.keyboard.press('Escape').catch(() => undefined)
      continue
    }
    const blocked = await item.evaluate((element) => element.classList.contains('is-disabled') || element.getAttribute('aria-disabled') === 'true').catch(() => true)
    if (blocked) {
      disabled += 1
      await page.keyboard.press('Escape').catch(() => undefined)
      continue
    }
    const rowText = maskSensitive(await row.innerText().catch(() => ''))
    await item.click({ timeout: 10_000 })
    await page.waitForTimeout(1_000)
    return { mode: 'more', parentPath: entry.parentPath, clicked: true, rowIndex: index, rowCount: count, rowText }
  }
  throw new Wp4dBlocked('no-eligible-record', [
    `检查 ${Math.min(count, 12)} 行，“${entry.actionLabel}”入口${disabled ? '均被禁用' : '不存在'}`,
    `当前商机状态不满足“${entry.actionLabel}”条件，缺少可执行的真实记录`
  ], { mode: 'more', parentPath: entry.parentPath, clicked: false, rowCount: count, disabled })
}

async function entryTaskScan(page: Page, entry: any, options: Wp4dOptions) {
  await gotoWithRetry(page, `${options.origin}/dispatchingCenter`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  const tabs = ['我的待办', '我的已办']
  for (const tabLabel of tabs) {
    const tab = page.getByText(new RegExp(tabLabel)).first()
    if (await tab.count().catch(() => 0)) {
      await tab.click().catch(() => undefined)
      await page.waitForTimeout(1_600)
    }
    for (let pageIndex = 0; pageIndex < 2; pageIndex += 1) {
      const count = await rows(page).count().catch(() => 0)
      for (let index = 0; index < Math.min(count, 10); index += 1) {
        const row = rows(page).nth(index)
        const text = normalizeText(await row.innerText().catch(() => ''))
        if (!text.includes(entry.taskKeyword)) continue
        const rowText = maskSensitive(text)
        const view = row.getByText(/^查看$/).first()
        if (!(await view.count().catch(() => 0))) continue
        await view.click({ timeout: 10_000 })
        await page.waitForTimeout(2_200)
        return { mode: 'task-scan', parentPath: '/dispatchingCenter', clicked: true, tab: tabLabel, rowIndex: index, rowText }
      }
      const next = page.locator('.el-pagination .btn-next').first()
      if (pageIndex === 0 && (await next.count().catch(() => 0)) && !(await next.isDisabled().catch(() => true))) {
        await next.click().catch(() => undefined)
        await waitForTableSettled(page)
        await page.waitForTimeout(800)
      } else break
    }
  }
  throw new Wp4dBlocked('no-flow-record', [
    `调度中心待办/已办前两页未找到类型包含“${entry.taskKeyword}”的工单`,
    '缺少该业务流程的真实记录，无法读取流程节点与审批动作；不构造参数、不伪造流程'
  ], { mode: 'task-scan', parentPath: '/dispatchingCenter', clicked: false })
}

async function entryChain(page: Page, entry: any, options: Wp4dOptions) {
  await gotoWithRetry(page, `${options.origin}/myApplication`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await rows(page).first().waitFor({ state: 'visible', timeout: 12_000 }).catch(() => undefined)
  const count = await rows(page).count().catch(() => 0)
  for (let index = 0; index < Math.min(count, 8); index += 1) {
    const row = rows(page).nth(index)
    if (await clickTextInRow(page, row, '效益维护')) {
      await page.waitForTimeout(2_800)
      const flows = page.getByText(/^流程跟踪$/).first()
      if ((await flows.count().catch(() => 0)) && (await flows.isVisible().catch(() => false)) && !(await flows.isDisabled().catch(() => true))) {
        await flows.click({ timeout: 10_000 })
        await page.waitForTimeout(2_000)
        return { mode: 'chain', parentPath: '/myApplication', clicked: true, rowIndex: index, step: 'profitMaintenance→flowTrack' }
      }
      const rowCount = await rows(page).count().catch(() => 0)
      throw new Wp4dBlocked('no-flow-record', [
        `已从我的应用进入效益维护（第 ${index + 1} 条成果），页面数据行 ${rowCount} 行，没有可用的“流程跟踪”入口`,
        '该成果暂无效益记录/流程实例，无法读取流程节点；不伪造记录'
      ], { mode: 'chain', parentPath: '/myApplication', clicked: true, rowIndex: index, step: 'profitMaintenance' })
    }
  }
  throw new Wp4dBlocked('entry-absent', ['我的应用列表没有可用的“效益维护”入口'], { mode: 'chain', parentPath: '/myApplication', clicked: false })
}

async function openEntry(page: Page, cfg: Wp4dRoute, options: Wp4dOptions) {
  const entry = cfg.entry || {}
  if (entry.mode === 'row') return entryRow(page, entry, options)
  if (entry.mode === 'more') return entryMore(page, entry, options)
  if (entry.mode === 'task-scan') return entryTaskScan(page, entry, options)
  if (entry.mode === 'chain') return entryChain(page, entry, options)
  await gotoWithRetry(page, `${options.origin}${cfg.path}`, Math.min(30_000, options.timeoutMs))
  return { mode: 'direct', clicked: false, reason: entry.reason || '' }
}

async function waitForExpectedApis(page: Page, responses: any[], expected: Wp4dRoute['apis']) {
  if (!expected?.length) return
  const deadline = Date.now() + 8_000
  while (Date.now() < deadline) {
    const missing = expected.filter((api) => !responses.some((item) => {
      if (String(item.method).toUpperCase() !== String(api.method).toUpperCase()) return false
      const url = String(item.url || '')
      return api.match === 'prefix' ? url.includes(api.path) : url.split('?')[0].endsWith(api.path)
    }))
    if (!missing.length) return
    await page.waitForTimeout(350)
  }
}

async function readFacts(page: Page, cfg: Wp4dRoute) {
  return page.evaluate((config) => {
    const clean = (value: string | null | undefined) => String(value || '').replace(/\s+/g, ' ').trim()
    const visible = (element: Element | null) => Boolean(element && ((element as HTMLElement).offsetWidth || (element as HTMLElement).offsetHeight || element.getClientRects().length))
    const componentCounts: Record<string, number> = {}
    for (const component of config.components || []) {
      try {
        componentCounts[component.selector] = document.querySelectorAll(component.selector).length
      } catch {
        componentCounts[component.selector] = 0
      }
    }
    const canvases = Array.from(document.querySelectorAll('canvas'))
    const svgs = Array.from(document.querySelectorAll('svg'))
    const bodyText = clean(document.body.innerText)
    const buttons = Array.from(document.querySelectorAll('button'))
      .filter((button) => visible(button))
      .map((button) => ({
        text: clean(button.innerText),
        disabled: Boolean((button as HTMLButtonElement).disabled) || button.classList.contains('is-disabled')
      }))
      .filter((button) => button.text)
    const flowSelector = config.flow?.nodeSelector || '.flow-node-panel, .flw-node-single, .flow-start-node, .flow-end-node'
    const flowNodes = document.querySelectorAll(flowSelector).length
    const actionWords = /提交|审批|审核|通过|拒绝|结项|确认|发布|激活|转化中止|进展填报|分润|撤回|撤销/
    const flowActions = buttons.filter((button) => actionWords.test(button.text)).slice(0, 20)
    return {
      finalUrl: location.href,
      pathname: location.pathname,
      bodyText,
      textLength: bodyText.length,
      tables: document.querySelectorAll('.el-table').length,
      rows: document.querySelectorAll('.el-table__body-wrapper tbody tr').length,
      tabs: Array.from(document.querySelectorAll('.el-tabs__item')).map((element) => clean(element.textContent)).filter(Boolean),
      buttons,
      canvases: canvases.length,
      canvasesRendered: canvases.filter((canvas) => canvas.width > 20 && canvas.height > 20).length,
      svgs: svgs.length,
      svgsRendered: svgs.filter((svg) => visible(svg) && svg.getBoundingClientRect().width > 20).length,
      componentCounts,
      flowNodes,
      flowActions
    }
  }, { components: cfg.components || [], flow: cfg.flow || {} })
}

export type Wp4dResult = {
  key: string
  routeId: string
  name: string
  specialType: string
  path: string
  status: string
  reasonCode: string
  reasons: string[]
  startedAt: string
  durationMs: number
  entry: any
  open: any
  content: any
  components: any
  apis: any
  charts: any
  metric: any
  flow: any
  jsErrors: string[]
  consoleErrors: string[]
  safety: any
  screenshots: string[]
  menuBootstrap?: any
  executionError?: string
}

export async function runWp4dSpecial(context: BrowserContext, cfg: Wp4dRoute, options: Wp4dOptions): Promise<Wp4dResult> {
  const started = Date.now()
  const page = await context.newPage()
  const shots: string[] = []
  const jsErrors: string[] = []
  const consoleErrors: string[] = []
  const apiResponses: any[] = []
  page.on('pageerror', (error) => jsErrors.push(String((error as Error)?.message || error).slice(0, 200)))
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text()
      if (!/Failed to load resource|ERR_BLOCKED_BY_CLIENT/.test(text)) consoleErrors.push(text.slice(0, 200))
    }
  })
  page.on('response', async (response: Response) => {
    const url = response.url()
    if (!url.includes('/api/')) return
    let code: number | null = null
    let data: any = null
    try {
      const json = await readJsonResponse(response)
      code = json?.code ?? null
      data = json?.data ?? null
    } catch {
      code = null
    }
    let method = 'GET'
    try {
      method = response.request().method()
    } catch {
      method = 'GET'
    }
    apiResponses.push({ method, url, httpStatus: response.status(), code, data })
  })

  const result: Wp4dResult = {
    key: cfg.key, routeId: cfg.routeId, name: cfg.name, specialType: cfg.specialType, path: cfg.path,
    status: 'FAIL', reasonCode: 'not-run', reasons: [], startedAt: new Date(started).toISOString(), durationMs: 0,
    entry: {}, open: {}, content: {}, components: {}, apis: {}, charts: {}, metric: {}, flow: {},
    jsErrors, consoleErrors, safety: {}, screenshots: shots
  }

  try {
    const decisionStart = options.guard.decisions.length
    result.menuBootstrap = await bootstrapRealMenu(context, options.origin, options.token)
    if (result.menuBootstrap.outcome !== 'success') {
      throw new Wp4dBlocked('menu-bootstrap-failed', [`菜单初始化未成功：${result.menuBootstrap.outcome}`])
    }

    result.entry = await openEntry(page, cfg, options)
    await waitForReady(page, cfg.specialType === 'dashboard')
    await waitForExpectedApis(page, apiResponses, cfg.apis)
    const facts = await readFacts(page, cfg)
    const allowed = cfg.allowedFinalPaths ? cfg.allowedFinalPaths.map((item) => item.toLowerCase()) : []
    const pathname = facts.pathname.toLowerCase()
    const expectedBase = cfg.path.toLowerCase()
    const pathMatched = allowed.length
      ? allowed.some((item) => pathname === item || pathname.startsWith(`${item}/`))
      : (pathname === expectedBase || pathname.startsWith(`${expectedBase}/`))
    result.open = {
      finalUrl: facts.finalUrl,
      pathname: facts.pathname,
      pathMatched,
      loginRedirect: /^\/login/.test(pathname),
      textLength: facts.textLength,
      ok: pathMatched && !/^\/login/.test(pathname),
      reasons: [
        ...(pathMatched ? [] : [`最终路径 ${facts.pathname} 不符合 ${cfg.allowedFinalPaths ? cfg.allowedFinalPaths.join(' / ') : cfg.path}`]),
        ...(/^\/login/.test(pathname) ? ['页面被重定向到登录页'] : [])
      ]
    }

    result.content = checkContent(cfg, { ...facts, buttons: facts.buttons })
    result.components = checkComponents(cfg, facts)
    result.charts = checkCharts(cfg, facts)
    result.flow = checkFlow(cfg, facts)
    result.apis = checkApiResults(cfg.apis || [], apiResponses.map((item) => ({
      ...item,
      dataEmpty: item.data === null || item.data === undefined || (Array.isArray(item.data) && item.data.length === 0) || (typeof item.data === 'object' && !Array.isArray(item.data) && Object.keys(item.data).length === 0)
    })))
    const primary = (cfg.apis || [])[0]
    const primaryHit = primary ? apiResponses.find((item) => item.url.split('?')[0].endsWith(primary.path) || item.url.includes(primary.path)) : null
    result.metric = cfg.metricCorrespondence ? checkMetricCorrespondence(primaryHit?.data, facts.bodyText) : { applicable: false }

    result.safety = summarizeSafety(options.guard, decisionStart)
    shots.push(await captureScreenshot(page, options.reportDir, `${cfg.key}.png`))

    const verdict: any = classifySpecialPage(cfg, {
      menuBootstrap: result.menuBootstrap,
      open: result.open,
      content: result.content,
      components: result.components,
      apis: result.apis,
      charts: result.charts,
      metric: result.metric,
      flow: result.flow,
      jsErrors,
      safety: result.safety
    })
    result.status = verdict.status
    result.reasonCode = verdict.reasonCode
    result.reasons = verdict.reasons || []
  } catch (error) {
    if (error instanceof Wp4dBlocked) {
      result.status = 'BLOCKED'
      result.reasonCode = error.reasonCode
      result.reasons = error.reasons
      if (error.entry) result.entry = error.entry
    } else {
      result.status = 'FAIL'
      result.reasonCode = 'execution-error'
      result.reasons = [String((error as Error)?.message || error)]
      result.executionError = String((error as Error)?.message || error)
    }
    result.safety = summarizeSafety(options.guard, 0)
    shots.push(await captureScreenshot(page, options.reportDir, `${cfg.key}-error.png`))
  } finally {
    result.durationMs = Date.now() - started
    await page.close().catch(() => undefined)
  }

  writeJson(path.join(options.reportDir, 'chain.json'), result)
  fs.writeFileSync(path.join(options.reportDir, 'chain.md'), renderSpecialMarkdown(result))
  return result
}