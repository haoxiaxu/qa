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
  paginationRequestCheck,
  passFacet,
  pickQueryValue,
  queryResultsMatch,
  resetRestored,
  secondPageChanged,
  tableRowCountConsistent,
  uiQueryResultsMatch,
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
  treeTable?: boolean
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
  baseline: any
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

function pageNumberOf(params: any) {
  if (!params || typeof params !== 'object') return null
  for (const key of ['pageNumber', 'pageNum', 'current', 'page']) {
    const raw = params[key]
    if (raw !== undefined && raw !== null && raw !== '') {
      const value = Number(raw)
      return Number.isFinite(value) ? value : null
    }
  }
  return null
}

function pageSizeOf(params: any) {
  if (!params || typeof params !== 'object') return null
  for (const key of ['pageSize', 'size', 'limit']) {
    const raw = params[key]
    if (raw !== undefined && raw !== null && raw !== '') {
      const value = Number(raw)
      return Number.isFinite(value) ? value : null
    }
  }
  return null
}

/** 收集动作窗口内的全部主查询响应（不挑“成功的那条”），用于重置/分页的真实请求审计。 */
async function collectListResponses(
  page: Page,
  cfg: Wp4aPageConfig,
  waitMs: number,
  action: () => Promise<boolean>
) {
  const responses: Array<{ response: Response; at: string }> = []
  let lastAt = 0
  const handler = (response: Response) => {
    if (matchesListResponse(response, cfg)) {
      responses.push({ response, at: new Date().toISOString() })
      lastAt = Date.now()
    }
  }
  page.on('response', handler)
  try {
    const clicked = await action()
    if (!clicked) return { clicked: false, captured: [] as any[] }
    const deadline = Date.now() + waitMs
    while (Date.now() < deadline) {
      await page.waitForTimeout(200)
      if (responses.length && Date.now() - lastAt > 900) break
    }
    const captured = []
    for (const entry of responses) {
      const capturedResponse = await captureMainQuery(entry.response)
      let requestBody: any = null
      try {
        requestBody = entry.response.request().postDataJSON()
      } catch {
        requestBody = entry.response.request().postData() || null
      }
      captured.push({ ...capturedResponse, at: entry.at, requestBody })
    }
    return { clicked: true, captured }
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
      msg: '',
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
    msg: json?.msg ?? '',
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
  const rows = page.locator('.el-table__body-wrapper tbody tr')
  const rowCount = await rows.count().catch(() => 0)
  const rowTexts = await rows.evaluateAll((nodes) => nodes
    .map((node) => String((node as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 50))
    .catch(() => [] as string[])
  return {
    headers,
    rowCount,
    rowTexts,
    firstRowText: rowTexts[0] || ''
  }
}

/** 按表头文字取整列单元格文本；表头不存在时返回 null，避免把“没找到列”当成空值通过。 */
async function readTableColumnValues(page: Page, headerLabel: string) {
  const index = await page.locator('.el-table__header-wrapper th .cell')
    .evaluateAll((nodes, label) => {
      const texts = nodes.map((node) => String(node.textContent || '').replace(/\s+/g, ' ').trim())
      return texts.indexOf(label)
    }, headerLabel)
    .catch(() => -1)
  if (index < 0) return null
  return page.locator('.el-table__body-wrapper tbody tr').evaluateAll((nodes, columnIndex) => nodes.map((row) => {
    const cells = row.querySelectorAll('td')
    const cell = cells[columnIndex] as HTMLElement | undefined
    return String(cell?.innerText || '').replace(/\s+/g, ' ').trim()
  }), index).catch(() => [] as string[])
}

async function activePageNumber(page: Page) {
  return page.locator('.el-pagination .el-pager li.is-active').first().innerText().catch(() => '')
}

async function readToast(page: Page) {
  const messages = await page.locator('.el-message').evaluateAll((nodes) => nodes
    .map((node) => String((node as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean))
    .catch(() => [] as string[])
  return messages.join(' | ').slice(0, 200)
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
    table: { headers: [], rowCount: 0, rowTexts: [], expected: cfg.columns || [] },
    baseline: { rowCount: 0, firstRowText: '', total: null },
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
      // 菜单初始化失败属于“没有权限/环境不可用”，按 BLOCKED 处理，不能算页面功能 FAIL。
      const reason = `菜单初始化未成功：${result.menuBootstrap?.outcome || 'unknown'}${result.menuBootstrap?.error ? `（${result.menuBootstrap.error}）` : ''}`
      result.facets = Object.fromEntries(
        ['open', 'table', 'query', 'reset', 'pagination', 'rowAction'].map((name) => [name, blockedFacet('menu-bootstrap-failed', [reason])])
      )
      result.facets.open = blockedFacet('menu-bootstrap-failed', [reason])
      result.status = 'BLOCKED'
      result.reasonCode = 'menu-bootstrap-failed'
      result.reasons = [reason]
      result.screenshots.push(await captureScreenshot(page, reportDir, `${cfg.key}-menu-blocked.png`).catch(() => ''))
      result.menuBootstrap.blocked = true
      return result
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
      const rowCheck = tableRowCountConsistent({
        uiRowCount: table.rowCount,
        apiRecordCount: mainQuery.records.length,
        treeTable: Boolean(cfg.treeTable)
      })
      result.table.rowCountConsistent = rowCheck.consistent
      result.table.apiRecordCount = mainQuery.records.length
      if (missing.length) {
        result.facets.table = failFacet('table-column-missing', [`表格缺少字段：${missing.join('、')}；实际：${table.headers.join('、')}`])
      } else if (!rowCheck.consistent) {
        result.facets.table = failFacet('table-row-count-mismatch', [
          `表格实际渲染 ${table.rowCount} 行，主查询当前页 ${mainQuery.records.length} 条，两者不一致`
        ])
      } else {
        result.facets.table = passFacet('table-rendered', [`${table.rowCount} 行，与接口 ${mainQuery.records.length} 条一致`])
      }
      result.baseline = {
        rowCount: table.rowCount,
        firstRowText: table.firstRowText,
        total: mainQuery.total
      }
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
        await waitForTableSettled(page)
        await page.waitForTimeout(300)
        const queryTable = await readTable(page)
        const uiColumn = (cfg.query as any).uiColumn || cfg.query.label
        let uiValues = await readTableColumnValues(page, uiColumn)
        if (uiValues === null) uiValues = await readTableColumnValues(page, (cfg.columns || [])[0] || '')
        const uiMatch = uiQueryResultsMatch(uiValues || [], value)
        const uiRowCountMatches = queryTable.rowCount === queryCaptured.records.length
        result.query.request = queryCaptured.request
        result.query.resultCount = queryCaptured.records.length
        result.query.httpStatus = queryCaptured.httpStatus
        result.query.code = queryCaptured.code
        result.query.uiColumn = uiValues === null ? '' : uiColumn
        result.query.uiRowCount = queryTable.rowCount
        result.query.uiMatched = uiMatch.matched
        result.query.uiMismatches = uiMatch.mismatches
        if (!clicked) {
          result.facets.query = failFacet('query-button-absent', ['未找到“查询”按钮'])
        } else if (!responseAfterQuery) {
          result.facets.query = failFacet('query-api-missing', ['点击查询后未观察到主查询响应'])
        } else if (queryCaptured.httpStatus !== 200 || queryCaptured.code !== 0) {
          result.facets.query = failFacet('query-api-failed', [`查询接口 HTTP ${queryCaptured.httpStatus} / code ${queryCaptured.code}`])
        } else {
          const match = queryResultsMatch(queryCaptured.records, cfg.query.recordKey, value)
          result.query.matched = match.matched
          if (!match.matched) {
            result.facets.query = failFacet('query-result-mismatch', [
              `查询值“${value}”，${match.checked} 条接口结果中 ${match.mismatches.length} 条不匹配`,
              ...match.mismatches.map((item: any) => `实际：${item.actual}`)
            ])
          } else if (uiValues === null) {
            result.facets.query = failFacet('query-ui-column-missing', [`页面表格未找到查询列“${uiColumn}”`])
          } else if (!uiMatch.matched) {
            result.facets.query = failFacet('query-ui-mismatch', [
              `查询值“${value}”，页面 ${uiMatch.checked} 行中 ${uiMatch.mismatches.length} 行不包含该值`,
              ...uiMatch.mismatches.map((item: any) => `页面实际：${item.actual || '（空）'}`)
            ])
          } else if (!uiRowCountMatches) {
            result.facets.query = failFacet('query-ui-row-count-mismatch', [
              `查询接口返回 ${queryCaptured.records.length} 条，页面实际渲染 ${queryTable.rowCount} 行`
            ])
          } else {
            result.facets.query = passFacet('query-verified', [
              `接口 ${match.checked} 条、页面 ${uiMatch.checked} 行均包含“${value}”`
            ])
          }
        }
        result.screenshots.push(await captureScreenshot(page, reportDir, `${cfg.key}-query.png`))

        // 重置
        const resetRun = await collectListResponses(page, cfg, options.queryWaitMs + 4_000, () => clickButton(page, /重\s*置/))
        await waitForTableSettled(page)
        await page.waitForTimeout(400)
        const resetTable = await readTable(page)
        const resetFieldValue = await queryFieldValue(page, cfg.query.label)
        const resetToast = await readToast(page)
        const resetCaptured = resetRun.captured || []
        const resetSuccess = resetCaptured.find((item: any) => item.httpStatus === 200 && item.code === 0)
        const resetFailures = resetCaptured.filter((item: any) => item.httpStatus !== 200 || item.code !== 0)
        const duplicateSubmitCount = resetCaptured.filter((item: any) => item.code === 10013).length
        const stablePayload = (value: any) => {
          if (!value || typeof value !== 'object') return JSON.stringify(value ?? null)
          return JSON.stringify(Object.keys(value).sort().reduce((acc: any, key) => {
            acc[key] = value[key]
            return acc
          }, {}))
        }
        const initialPayload = stablePayload(mainQuery.request)
        const resetPayloads = resetCaptured.map((item: any) => ({
          at: item.at,
          httpStatus: item.httpStatus,
          code: item.code,
          msg: item.msg,
          requestBody: item.requestBody ?? item.request,
          sameAsInitialPayload: stablePayload(item.requestBody ?? item.request) === initialPayload
        }))
        const resetCheck = resetRestored({
          baseline: result.baseline,
          after: {
            rowCount: resetTable.rowCount,
            firstRowText: resetTable.firstRowText,
            total: resetSuccess?.total ?? null
          }
        })
        result.reset = {
          applicable: true,
          httpStatus: resetCaptured[resetCaptured.length - 1]?.httpStatus ?? null,
          code: resetCaptured[resetCaptured.length - 1]?.code ?? null,
          msg: resetCaptured[resetCaptured.length - 1]?.msg ?? '',
          fieldValue: resetFieldValue,
          resultCount: resetSuccess ? resetSuccess.records.length : null,
          requestCount: resetCaptured.length,
          duplicateSubmitCount,
          responses: resetPayloads,
          sameAsInitialPayload: resetPayloads.some((item: any) => item.sameAsInitialPayload),
          baselineRowCount: result.baseline.rowCount,
          baselineFirstRow: result.baseline.firstRowText,
          afterRowCount: resetTable.rowCount,
          afterFirstRow: resetTable.firstRowText,
          restored: resetCheck.restored,
          mismatches: resetCheck.mismatches,
          toast: resetToast,
          frontEndTrigger: {
            resetClickedAt: resetPayloads[0]?.at || null,
            requestCount: resetCaptured.length,
            duplicateSubmitCount,
            listRowsAfterClick: resetTable.rowCount,
            queryFieldAfterClick: resetFieldValue
          }
        }
        if (!resetRun.clicked) {
          result.facets.reset = failFacet('reset-button-absent', ['未找到“重置”按钮'])
        } else if (!resetCaptured.length) {
          result.facets.reset = failFacet('reset-api-missing', ['点击重置后未观察到主查询响应'])
        } else if (resetFailures.length) {
          result.facets.reset = failFacet('reset-api-failed', [
            `重置窗口共 ${resetCaptured.length} 次主查询请求；失败 ${resetFailures.length} 次：` +
            resetFailures.map((item: any) => `HTTP ${item.httpStatus} / code ${item.code}${item.msg ? `（${item.msg}）` : ''}`).join('、')
          ])
        } else if (resetFieldValue) {
          result.facets.reset = failFacet('reset-not-cleared', [`重置后查询框仍有值：${resetFieldValue}`])
        } else if (!resetCheck.restored) {
          result.facets.reset = failFacet('reset-not-restored', resetCheck.mismatches)
        } else {
          result.facets.reset = passFacet('reset-verified', [
            `查询条件已清空，列表从 ${result.baseline.rowCount} 行查询结果恢复为 ${resetTable.rowCount} 行基线`
          ])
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
        const beforeTable = await readTable(page)
        const firstPageSize = Number(mainQuery.pageSize ?? beforeTable.rowCount) || beforeTable.rowCount
        const paginationRun = await collectListResponses(page, cfg, options.queryWaitMs + 10_000, () => clickNextPage(page))
        const captured = paginationRun.captured || []
        const second = captured.find((item: any) => pageNumberOf(item.request) === 2)
          || captured[captured.length - 1]
          || (await captureMainQuery(undefined))
        await waitForTableSettled(page)
        await page.waitForTimeout(400)
        const afterTable = await readTable(page)
        const requestCheck = paginationRequestCheck({
          request: second.request,
          expectedPage: 2,
          firstPageSize
        })
        const dataCheck = secondPageChanged({
          firstRows: beforeTable.rowTexts,
          secondRows: afterTable.rowTexts
        })
        const expectedSecondPageCount = firstPageSize > 0 ? Math.min(firstPageSize, Math.max(0, total - firstPageSize)) : null
        const countMatches = second.records.length === expectedSecondPageCount
        const uiCountMatches = afterTable.rowCount === second.records.length
        const activePage = await activePageNumber(page)
        result.pagination = {
          applicable: true,
          total,
          pageSize,
          pages,
          requestCount: captured.length,
          requestPage: requestCheck.pageNumber,
          requestPageSize: requestCheck.pageSize,
          pageKey: requestCheck.pageKey,
          secondPageCount: second.records.length,
          secondPageRowCount: afterTable.rowCount,
          expectedSecondPageCount,
          countMatches,
          uiCountMatches,
          firstRowChanged: dataCheck.firstRowChanged,
          overlapCount: dataCheck.overlapCount,
          changed: dataCheck.changed,
          activePage: String(activePage || '').trim()
        }
        if (!paginationRun.clicked) {
          result.facets.pagination = failFacet('next-page-disabled', ['存在第二页但下一页按钮不可用'])
        } else if (!captured.length) {
          result.facets.pagination = failFacet('pagination-api-missing', ['翻页后未观察到主查询响应'])
        } else if (second.httpStatus !== 200 || second.code !== 0) {
          result.facets.pagination = failFacet('pagination-api-failed', [`翻页接口 HTTP ${second.httpStatus} / code ${second.code}`])
        } else if (!requestCheck.ok) {
          result.facets.pagination = failFacet('pagination-param', requestCheck.reasons)
        } else if (!second.records.length) {
          result.facets.pagination = failFacet('second-page-empty', ['第二页返回 0 条数据'])
        } else if (!countMatches) {
          result.facets.pagination = failFacet('second-page-count', [
            `第二页接口 ${second.records.length} 条，按总数 ${total} / 页大小 ${firstPageSize} 应为 ${expectedSecondPageCount} 条`
          ])
        } else if (!uiCountMatches) {
          result.facets.pagination = failFacet('second-page-ui-count', [
            `第二页接口 ${second.records.length} 条，页面实际渲染 ${afterTable.rowCount} 行`
          ])
        } else if (!dataCheck.changed) {
          result.facets.pagination = failFacet('pagination-data-unchanged', [
            `翻页后首行${dataCheck.firstRowChanged ? '已变化' : '未变化'}，重复行 ${dataCheck.overlapCount} 行`
          ])
        } else if (String(activePage || '').trim() !== '2') {
          result.facets.pagination = failFacet('pagination-ui-page', [`分页组件当前页为“${String(activePage || '').trim()}”，不是 2`])
        } else {
          result.facets.pagination = passFacet('pagination-verified', [
            `第二页请求 page=2 / pageSize=${requestCheck.pageSize}，接口与页面均 ${second.records.length} 条`
          ])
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