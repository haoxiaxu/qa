import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page, Response } from '@playwright/test'
import {
  bootstrapRealMenu,
  captureScreenshot,
  readJsonResponse,
  summarizeWriteDecisions,
  waitForApiResponse,
  waitForTableSettled
} from './dynamic-chain-kit'
import {
  blockedFacet,
  classifyListPage,
  failFacet,
  naFacet,
  passFacet,
  pickQueryValue,
  queryResultsMatch,
  renderListMarkdown
} from '../../scripts/site/lib/wp4a-list.mjs'
import { isWp3BusinessWritePath } from '../../scripts/site/lib/wp3-chain.mjs'
import { extractRecordPage } from '../../scripts/site/lib/chain-kit.mjs'

export type Wp4aPageConfig = {
  key: string
  routeId: string
  name: string
  path: string
  mainQuery: { method: string; path: string } | null
  query: { label: string; recordKey: string } | null
  columns: string[]
  rowAction: { label: string; type: string } | null
  pagination: boolean
  role: 'admin' | 'viewer'
  notList?: boolean
  note?: string
}

type Wp4aOptions = {
  origin: string
  token: string
  guard: { decisions: any[] }
  reportDir: string
  timeoutMs: number
  queryWaitMs: number
}

export type Wp4aResult = {
  key: string
  routeId: string
  name: string
  path: string
  status: string
  reasonCode: string
  reasons: string[]
  facets: Record<string, any>
  mainQuery: any
  table: any
  query: any
  reset: any
  pagination: any
  rowAction: any
  safety: any
  screenshots: string[]
  startedAt: string
  durationMs: number
  menuBootstrap?: any
  executionError?: string
  note?: string
}

function normalizePath(value: string) {
  return String(value || '').replace(/\/+/g, '/')
}

function methodOf(response: Response) {
  return response.request().method().toUpperCase()
}

function pathOf(response: Response) {
  try {
    return normalizePath(new URL(response.url()).pathname)
  } catch {
    return ''
  }
}

function waitForListResponse(page: Page, cfg: Wp4aPageConfig, timeoutMs: number, bodyIncludes?: string) {
  if (!cfg.mainQuery) return Promise.resolve(undefined)
  const target = normalizePath(cfg.mainQuery.path)
  return waitForApiResponse(page, (response: Response) => {
    if (methodOf(response) !== String(cfg.mainQuery?.method || 'GET').toUpperCase()) return false
    const pathname = pathOf(response)
    if (pathname !== target && !pathname.endsWith(target)) return false
    if (!bodyIncludes) return true
    const raw = response.request().postData() || ''
    const url = decodeURIComponent(response.url())
    return raw.includes(bodyIncludes) || decodeURIComponent(raw).includes(bodyIncludes) || url.includes(bodyIncludes)
  }, timeoutMs)
}

function requestParams(response: Response) {
  const method = methodOf(response)
  if (method !== 'GET' && method !== 'HEAD') {
    try {
      return response.request().postDataJSON()
    } catch {
      return response.request().postData() || null
    }
  }
  try {
    const url = new URL(response.url())
    return Object.fromEntries(url.searchParams.entries())
  } catch {
    return null
  }
}

function matchesListResponse(response: Response, cfg: Wp4aPageConfig) {
  if (!cfg.mainQuery) return false
  if (methodOf(response) !== String(cfg.mainQuery.method || 'GET').toUpperCase()) return false
  const pathname = pathOf(response)
  const target = normalizePath(cfg.mainQuery.path)
  return pathname === target || pathname.endsWith(target)
}

/**
 * 表单重置在某些页面会触发两次完全相同的请求，后端幂等守卫对第二次返回 10013（请勿重复提交）。
 * 这里收集动作窗口内的全部主查询响应，优先采用业务成功的响应，避免把重复提交误判为重置失败。
 */
async function collectResetResponses(page: Page, cfg: Wp4aPageConfig, waitMs: number) {
  const responses: Response[] = []
  let lastAt = 0
  const handler = (response: Response) => {
    if (matchesListResponse(response, cfg)) {
      responses.push(response)
      lastAt = Date.now()
    }
  }
  page.on('response', handler)
  try {
    const clicked = await clickButton(page, /重\s*置/)
    if (!clicked) return { clicked: false, captured: null as any, duplicates: 0, total: 0 }
    const deadline = Date.now() + waitMs
    while (Date.now() < deadline) {
      await page.waitForTimeout(200)
      if (responses.length && Date.now() - lastAt > 800) break
    }
    const captured = []
    for (const response of responses) {
      captured.push(await captureMainQuery(response))
    }
    const success = [...captured].reverse().find((item) => item.httpStatus === 200 && item.code === 0)
    return {
      clicked: true,
      captured: success || captured[captured.length - 1] || null,
      duplicates: captured.filter((item) => item.code === 10013).length,
      total: captured.length
    }
  } finally {
    page.off('response', handler)
  }
}

async function captureMainQuery(response?: Response) {
  if (!response) {
    return {
      observed: false,
      method: '',
      url: '',
      httpStatus: null,
      code: null,
      request: null,
      records: [],
      total: null,
      pageSize: null
    }
  }
  const json = await readJsonResponse(response)
  const pageData = extractRecordPage(json, {})
  const params: any = requestParams(response) || {}
  const pageSize = Number(
    params?.pageSize ?? params?.size ?? json?.data?.pageSize ?? json?.data?.size ?? pageData.records.length ?? 0
  ) || null
  return {
    observed: true,
    method: methodOf(response),
    url: response.url(),
    httpStatus: response.status(),
    code: json?.code ?? null,
    request: params,
    records: pageData.records || [],
    total: pageData.total ?? null,
    pageSize
  }
}

async function gotoWithRetry(page: Page, url: string, timeoutMs: number) {
  let lastError: unknown
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
      return
    } catch (error) {
      lastError = error
      if (attempt < 2) await page.waitForTimeout(800)
    }
  }
  throw lastError
}

async function readTable(page: Page) {
  const headers = await page.locator('.el-table__header-wrapper th .cell')
    .evaluateAll((nodes) => Array.from(new Set(nodes.map((node) => String(node.textContent || '').trim()).filter(Boolean))))
    .catch(() => [] as string[])
  const rowCount = await page.locator('.el-table__body-wrapper tbody tr').count().catch(() => 0)
  const firstRowText = rowCount
    ? await page.locator('.el-table__body-wrapper tbody tr').first().innerText().catch(() => '')
    : ''
  return { headers, rowCount, firstRowText: firstRowText.replace(/\s+/g, ' ').slice(0, 300) }
}

function findQueryContainer(page: Page, label: string) {
  return page.locator('.el-form-item').filter({ hasText: label }).first()
}

async function fillQuery(page: Page, label: string, value: string) {
  const container = findQueryContainer(page, label)
  if (await container.count().catch(() => 0)) {
    const input = container.locator('input').first()
    if (await input.count().catch(() => 0)) {
      await input.click({ timeout: 5_000 }).catch(() => undefined)
      await input.fill('')
      await input.fill(value)
      return true
    }
  }
  const labelNode = page.locator('label').filter({ hasText: label }).first()
  if (await labelNode.count().catch(() => 0)) {
    const parent = labelNode.locator('xpath=..')
    const input = parent.locator('input').first()
    if (await input.count().catch(() => 0)) {
      await input.fill('')
      await input.fill(value)
      return true
    }
  }
  return false
}

async function queryFieldValue(page: Page, label: string) {
  const container = findQueryContainer(page, label)
  if (await container.count().catch(() => 0)) {
    return container.locator('input').first().inputValue().catch(() => '')
  }
  return ''
}

async function clickButton(page: Page, pattern: RegExp) {
  const button = page.getByRole('button', { name: pattern }).first()
  if (await button.count().catch(() => 0)) {
    await button.click({ timeout: 10_000 })
    return true
  }
  return false
}

async function clickNextPage(page: Page) {
  const next = page.locator('.el-pagination .btn-next').first()
  if (!(await next.count().catch(() => 0))) return false
  if (await next.isDisabled().catch(() => true)) return false
  await next.click({ timeout: 10_000 })
  return true
}

function findGuardBlock(options: Wp4aOptions, target: string) {
  const normalized = normalizePath(target)
  return options.guard.decisions.find((item) => {
    try {
      return item.action === 'block' && normalizePath(new URL(item.url).pathname) === normalized
    } catch {
      return false
    }
  })
}

async function openRowAction(page: Page, label: string, maxRows = 10) {
  const rows = page.locator('.el-table__body-wrapper tbody tr')
  const count = await rows.count().catch(() => 0)
  if (!count) return null
  const limit = Math.min(count, maxRows)
  for (let index = 0; index < limit; index += 1) {
    const row = rows.nth(index)
    if (!(await row.isVisible().catch(() => false))) continue
    const direct = row.getByRole('button', { name: label, exact: true }).first()
    if ((await direct.count().catch(() => 0)) && (await direct.isVisible().catch(() => false))) {
      if (await direct.isDisabled().catch(() => false)) continue
      await direct.click({ timeout: 10_000 })
      return { mode: 'direct', rowIndex: index }
    }
    const more = row.getByRole('button', { name: /更\s*多/ }).first()
    if ((await more.count().catch(() => 0)) && (await more.isVisible().catch(() => false))) {
      await more.click({ timeout: 10_000 })
      const item = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item')
        .filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first()
      if (await item.waitFor({ state: 'visible', timeout: 1_500 }).then(() => true).catch(() => false)) {
        const button = item.locator('button').first()
        if (await button.isDisabled().catch(() => false)) {
          await page.keyboard.press('Escape').catch(() => undefined)
          continue
        }
        await item.click({ timeout: 10_000 })
        return { mode: 'dropdown', rowIndex: index }
      }
      await page.keyboard.press('Escape').catch(() => undefined)
    }
  }
  return null
}

async function waitForActionResult(page: Page, beforeUrl: string, timeoutMs: number) {
  const navigate = page.waitForURL((url) => String(url) !== beforeUrl, { timeout: timeoutMs })
    .then(() => 'navigate')
    .catch(() => '')
  const dialog = page.locator('.el-dialog, .el-drawer').first()
    .waitFor({ state: 'visible', timeout: timeoutMs })
    .then(() => 'dialog')
    .catch(() => '')
  return Promise.race([navigate, dialog])
}

export async function runWp4aList(
  context: BrowserContext,
  cfg: Wp4aPageConfig,
  options: Wp4aOptions
): Promise<Wp4aResult> {
  const started = Date.now()
  const reportDir = options.reportDir
  const result: Wp4aResult = {
    key: cfg.key,
    routeId: cfg.routeId,
    name: cfg.name,
    path: cfg.path,
    status: 'FAIL',
    reasonCode: 'not-run',
    reasons: [],
    facets: {},
    mainQuery: { observed: false },
    table: { headers: [], rowCount: 0, expected: cfg.columns || [] },
    query: { applicable: Boolean(cfg.query) },
    reset: { applicable: Boolean(cfg.query) },
    pagination: { applicable: Boolean(cfg.pagination) },
    rowAction: { applicable: Boolean(cfg.rowAction) },
    safety: { writeCount: 0, nonGetRequestCount: 0 },
    screenshots: [],
    startedAt: new Date(started).toISOString(),
    durationMs: 0,
    note: cfg.note
  }
  const page = await context.newPage()
  const decisionStart = options.guard.decisions.length

  try {
    result.menuBootstrap = await bootstrapRealMenu(context, options.origin, options.token)
    if (result.menuBootstrap?.outcome !== 'success') {
      result.facets.open = blockedFacet('menu-bootstrap-failed', ['菜单初始化失败，无法证明权限与页面入口有效'])
      throw new Error('菜单初始化失败')
    }

    if (cfg.notList) {
      await gotoWithRetry(page, `${options.origin}${cfg.path}`, Math.min(30_000, options.timeoutMs))
      await page.waitForTimeout(800)
      result.facets = Object.fromEntries(
        ['open', 'table', 'query', 'reset', 'pagination', 'rowAction'].map((name) => [name, naFacet('not-a-list-page')])
      )
      result.screenshots = [await captureScreenshot(page, reportDir, `${cfg.key}-not-list.png`)].filter(Boolean)
      const verdict: any = classifyListPage(cfg, { facets: result.facets })
      result.status = verdict.status
      result.reasonCode = verdict.reasonCode
      result.reasons = verdict.reasons
      return result
    }

    const pending = waitForListResponse(page, cfg, options.queryWaitMs + 15_000)
    await gotoWithRetry(page, `${options.origin}${cfg.path}`, Math.min(30_000, options.timeoutMs))
    let response = await pending
    await waitForTableSettled(page)
    await page.waitForFunction(() => document.body.innerText.trim().length > 80, undefined, { timeout: 15_000 }).catch(() => undefined)
    await page.waitForTimeout(500)
    if (!response) {
      // 偶发慢加载/首屏空壳：重新进入一次，仍无响应才按 FAIL/BLOCKED 处理。
      const retryPending = waitForListResponse(page, cfg, options.queryWaitMs + 15_000)
      await gotoWithRetry(page, `${options.origin}${cfg.path}`, Math.min(30_000, options.timeoutMs))
      response = await retryPending
      await waitForTableSettled(page)
      await page.waitForFunction(() => document.body.innerText.trim().length > 80, undefined, { timeout: 15_000 }).catch(() => undefined)
      await page.waitForTimeout(500)
    }

    const opened = page.url().includes(cfg.path.split('?')[0])
    const bodyText = await page.locator('body').innerText().catch(() => '')
    result.facets.open = opened && bodyText.trim().length > 80
      ? passFacet('page-opened')
      : failFacet('page-not-opened', [`页面未正常打开：${page.url()}`])

    const mainQuery = await captureMainQuery(response)
    result.mainQuery = {
      method: cfg.mainQuery?.method || '',
      path: cfg.mainQuery?.path || '',
      observed: mainQuery.observed,
      url: mainQuery.url,
      httpStatus: mainQuery.httpStatus,
      code: mainQuery.code,
      request: mainQuery.request,
      resultCount: mainQuery.records.length,
      total: mainQuery.total
    }

    if (!mainQuery.observed) {
      const blocked = findGuardBlock(options, cfg.mainQuery?.path || '')
      result.facets.table = blocked
        ? blockedFacet('policy-blocked', [`主查询被只读策略拦截：${blocked.url}`])
        : failFacet('main-query-not-observed', ['未观察到主查询接口响应'])
    } else if (mainQuery.httpStatus !== 200) {
      result.facets.table = failFacet('main-query-http', [`主查询 HTTP ${mainQuery.httpStatus}`])
    } else if (mainQuery.code !== 0) {
      result.facets.table = failFacet('main-query-biz', [`主查询业务码 ${mainQuery.code}`])
    } else if (!mainQuery.records.length) {
      result.facets.table = blockedFacet('no-record', ['主查询返回 0 条真实数据'])
    } else {
      const table = await readTable(page)
      result.table = { ...result.table, ...table }
      const missing = (cfg.columns || []).filter((column) => !table.headers.includes(column))
      result.facets.table = missing.length
        ? failFacet('table-column-missing', [`表格缺少字段：${missing.join('、')}；实际：${table.headers.join('、')}`])
        : passFacet('table-rendered', [`${table.rowCount} 行`])
    }
    result.screenshots.push(await captureScreenshot(page, reportDir, `${cfg.key}-list.png`))

    // 查询
    if (!cfg.query) {
      result.facets.query = naFacet('no-query-area', ['页面没有查询区'])
      result.facets.reset = naFacet('no-query-area', ['页面没有查询区'])
    } else if (result.facets.table?.status !== 'PASS') {
      result.facets.query = blockedFacet('table-not-ready', ['列表数据未就绪，无法提取查询值'])
      result.facets.reset = blockedFacet('table-not-ready', ['列表数据未就绪，无法执行重置'])
    } else {
      const value = pickQueryValue(mainQuery.records, cfg.query.recordKey)
      result.query = {
        applicable: true,
        label: cfg.query.label,
        recordKey: cfg.query.recordKey,
        value,
        request: null,
        resultCount: null,
        matched: false
      }
      if (!value) {
        result.facets.query = blockedFacet('no-query-value', [`真实记录中没有可用于 ${cfg.query.label} 的值`])
      } else if (!(await fillQuery(page, cfg.query.label, value))) {
        result.facets.query = failFacet('query-control-absent', [`未找到“${cfg.query.label}”输入框`])
      } else {
        const queryResponse = waitForListResponse(page, cfg, options.queryWaitMs + 10_000, value)
        const clicked = await clickButton(page, /查\s*询/)
        const responseAfterQuery = clicked ? await queryResponse : undefined
        const queryCaptured = await captureMainQuery(responseAfterQuery)
        result.query.request = queryCaptured.request
        result.query.resultCount = queryCaptured.records.length
        result.query.httpStatus = queryCaptured.httpStatus
        result.query.code = queryCaptured.code
        if (!clicked) {
          result.facets.query = failFacet('query-button-absent', ['未找到“查询”按钮'])
        } else if (!responseAfterQuery) {
          result.facets.query = failFacet('query-api-missing', ['点击查询后未观察到主查询响应'])
        } else if (queryCaptured.httpStatus !== 200 || queryCaptured.code !== 0) {
          result.facets.query = failFacet('query-api-failed', [`查询接口 HTTP ${queryCaptured.httpStatus} / code ${queryCaptured.code}`])
        } else {
          const match = queryResultsMatch(queryCaptured.records, cfg.query.recordKey, value)
          result.query.matched = match.matched
          result.facets.query = match.matched
            ? passFacet('query-verified', [`${match.checked} 条结果均包含“${value}”`])
            : failFacet('query-result-mismatch', [
                `查询值“${value}”，${match.checked} 条结果中 ${match.mismatches.length} 条不匹配`,
                ...match.mismatches.map((item: any) => `实际：${item.actual}`)
              ])
        }
        result.screenshots.push(await captureScreenshot(page, reportDir, `${cfg.key}-query.png`))

        // 重置
        const resetRun = await collectResetResponses(page, cfg, options.queryWaitMs + 4_000)
        const resetCaptured = resetRun.captured || (await captureMainQuery(undefined))
        result.reset = {
          applicable: true,
          httpStatus: resetCaptured.httpStatus,
          code: resetCaptured.code,
          fieldValue: await queryFieldValue(page, cfg.query.label),
          resultCount: resetCaptured.records.length,
          requestCount: resetRun.total,
          duplicateSubmitCount: resetRun.duplicates
        }
        await waitForTableSettled(page)
        await page.waitForTimeout(300)
        if (!resetRun.clicked) {
          result.facets.reset = failFacet('reset-button-absent', ['未找到“重置”按钮'])
        } else if (!resetRun.captured) {
          result.facets.reset = failFacet('reset-api-missing', ['点击重置后未观察到主查询响应'])
        } else if (resetCaptured.httpStatus !== 200 || resetCaptured.code !== 0) {
          result.facets.reset = failFacet('reset-api-failed', [`重置接口 HTTP ${resetCaptured.httpStatus} / code ${resetCaptured.code}`])
        } else if (result.reset.fieldValue) {
          result.facets.reset = failFacet('reset-not-cleared', [`重置后查询框仍有值：${result.reset.fieldValue}`])
        } else {
          result.facets.reset = passFacet('reset-verified', ['查询条件已清空，列表恢复'])
        }
        result.screenshots.push(await captureScreenshot(page, reportDir, `${cfg.key}-reset.png`))
      }
    }

    // 分页
    if (!cfg.pagination) {
      result.facets.pagination = naFacet('no-pagination', ['页面没有分页组件'])
    } else if (cfg.query && ['FAIL', 'BLOCKED'].includes(result.facets.reset?.status)) {
      result.facets.pagination = blockedFacet('reset-not-restored', ['重置未恢复基线列表，无法验证分页'])
    } else if (result.facets.table?.status !== 'PASS') {
      result.facets.pagination = blockedFacet('table-not-ready', ['列表数据未就绪，无法判断分页'])
    } else {
      const total = Number(mainQuery.total ?? 0)
      const pageSize = Number(mainQuery.pageSize ?? mainQuery.records.length ?? 0) || mainQuery.records.length
      const pages = pageSize > 0 ? Math.ceil(total / pageSize) : 1
      result.pagination = {
        applicable: true,
        total,
        pageSize,
        pages,
        secondPageCount: null,
        firstRowChanged: false
      }
      if (pages <= 1) {
        result.facets.pagination = naFacet('no-second-page', [`总数 ${total}，页大小 ${pageSize}，只有 1 页`])
      } else {
        const beforeFirst = (await readTable(page)).firstRowText
        const nextResponse = waitForListResponse(page, cfg, options.queryWaitMs + 10_000, '')
        const clicked = await clickNextPage(page)
        const responseSecond = clicked ? await nextResponse : undefined
        const second = await captureMainQuery(responseSecond)
        await waitForTableSettled(page)
        const afterFirst = (await readTable(page)).firstRowText
        const requestPage = Number(second.request?.pageNumber ?? second.request?.pageNo ?? 0)
        result.pagination.secondPageCount = second.records.length
        result.pagination.firstRowChanged = Boolean(beforeFirst && afterFirst && beforeFirst !== afterFirst)
        result.pagination.requestPage = requestPage
        if (!clicked) {
          result.facets.pagination = failFacet('next-page-disabled', ['存在第二页但下一页按钮不可用'])
        } else if (!responseSecond) {
          result.facets.pagination = failFacet('pagination-api-missing', ['翻页后未观察到主查询响应'])
        } else if (second.httpStatus !== 200 || second.code !== 0) {
          result.facets.pagination = failFacet('pagination-api-failed', [`翻页接口 HTTP ${second.httpStatus} / code ${second.code}`])
        } else if (!second.records.length) {
          result.facets.pagination = failFacet('second-page-empty', ['第二页返回 0 条数据'])
        } else if (requestPage && requestPage !== 2) {
          result.facets.pagination = failFacet('pagination-param', [`第二页请求页码为 ${requestPage}`])
        } else if (!result.pagination.firstRowChanged) {
          result.facets.pagination = failFacet('pagination-data-unchanged', ['翻页后首行数据未变化'])
        } else {
          result.facets.pagination = passFacet('pagination-verified', [`第二页 ${second.records.length} 条`])
        }
        result.screenshots.push(await captureScreenshot(page, reportDir, `${cfg.key}-page2.png`))
      }
    }

    // 行操作（只读）
    if (!cfg.rowAction) {
      result.facets.rowAction = naFacet('no-readonly-row-action', ['未配置只读行操作'])
    } else if (result.facets.table?.status !== 'PASS') {
      result.facets.rowAction = blockedFacet('table-not-ready', ['列表数据未就绪，无法检查行操作'])
    } else {
      const beforeUrl = page.url()
      const openedAction = await openRowAction(page, cfg.rowAction.label)
      if (!openedAction) {
        result.facets.rowAction = blockedFacet('row-action-absent', [`前 10 行没有可用的“${cfg.rowAction.label}”入口`])
      } else {
        const outcome = await waitForActionResult(page, beforeUrl, 8_000)
        result.rowAction = { applicable: true, ...openedAction, outcome }
        if (outcome === 'navigate') {
          result.facets.rowAction = passFacet('row-action-verified', [`点击“${cfg.rowAction.label}”后跳转`])
          result.screenshots.push(await captureScreenshot(page, reportDir, `${cfg.key}-row-action.png`))
          await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined)
        } else if (outcome === 'dialog') {
          result.facets.rowAction = passFacet('row-action-verified', [`点击“${cfg.rowAction.label}”后打开弹窗`])
          result.screenshots.push(await captureScreenshot(page, reportDir, `${cfg.key}-row-action.png`))
          await page.keyboard.press('Escape').catch(() => undefined)
        } else {
          result.facets.rowAction = failFacet('row-action-no-effect', [`点击“${cfg.rowAction.label}”后无跳转也无弹窗`])
        }
      }
    }

    result.safety = summarizeWriteDecisions(options.guard as any, decisionStart, isWp3BusinessWritePath)
    if ((result.safety.writeCount || 0) > 0) {
      result.facets.safety = failFacet('unexpected-write-request', [`出现 ${result.safety.writeCount} 个业务写请求`])
    }
    const verdict: any = classifyListPage(cfg, { facets: result.facets })
    result.status = verdict.status
    result.reasonCode = verdict.reasonCode
    result.reasons = verdict.reasons || []
  } catch (error) {
    const message = String((error as Error)?.message || error)
    result.executionError = message.slice(0, 300)
    if (!result.facets.open) {
      result.facets.open = failFacet('execution-error', [message.slice(0, 300)])
    }
    const verdict: any = classifyListPage(cfg, {
      executionError: result.executionError,
      facets: result.facets
    })
    result.status = verdict.status
    result.reasonCode = verdict.reasonCode
    result.reasons = verdict.reasons || []
    result.screenshots.push(await captureScreenshot(page, options.reportDir, `${cfg.key}-error.png`).catch(() => ''))
    result.safety = summarizeWriteDecisions(options.guard as any, decisionStart, isWp3BusinessWritePath)
  } finally {
    result.durationMs = Date.now() - started
    result.screenshots = Array.from(new Set(result.screenshots.filter(Boolean)))
    fs.mkdirSync(reportDir, { recursive: true })
    fs.writeFileSync(path.join(reportDir, 'chain.json'), `${JSON.stringify(result, null, 2)}\n`)
    fs.writeFileSync(path.join(reportDir, 'chain.md'), renderListMarkdown(result))
    await page.close().catch(() => undefined)
  }

  return result
}