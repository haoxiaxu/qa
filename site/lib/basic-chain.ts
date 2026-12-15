import type { BrowserContext, Page, Response } from '@playwright/test'
import { entryToRegExp } from '../../scripts/site/lib/request-policy.mjs'
import {
  aggregateBasicVerdict,
  classifyBasicDetail,
  classifyBasicEdit,
  classifyBasicList,
  compareDetailFields,
  detailBodyIdMatch,
  extractRecordPage,
  isBasicWritePath,
  normalizeFieldValue,
  selectBasicEditable,
  statusKey
} from '../../scripts/site/lib/basic-chain.mjs'
import { parseJsonLosslessOrNull } from '../../scripts/site/lib/chain-kit.mjs'
import {
  blockedSince,
  bootstrapRealMenu,
  captureScreenshot,
  extractRouteId,
  readDescriptionStateByLabels,
  readFormStateByLabels,
  readJsonResponse,
  redactSensitiveText,
  summarizeWriteDecisions,
  waitForApiResponse,
  waitForTableSettled,
  type GuardLike,
  type MenuBootstrapResult
} from './dynamic-chain-kit'

type BasicProfile = {
  key: string
  name: string
  route: string
  apiKey: string
  pages: { list: string; detail: string; edit: string }
  title: { label: string; field: string; placeholder: string }
  statuses: readonly string[]
  permissions: Record<string, string>
  detailFields: Array<Record<string, any>>
  formFields: Array<Record<string, any>>
  api: { page: string; detail: string }
}

/**
 * 字段对比的证据强度：如果所有对比字段的页面值都相同，即使逐字段相等，
 * 也无法发现“标签与值错位”，只能证明页面展示了一个相同字符串。
 * 这类结果仍可判 PASS，但必须在报告中标注弱证据，并建议补差异化测试数据。
 */
function evidenceQuality(fields: Array<Record<string, any>>) {
  const values = new Set(
    fields
      .filter((field) => field.present && field.actual)
      .map((field) => String(field.actual))
  )
  return {
    distinctCount: values.size,
    weak: fields.length >= 2 && values.size < 2
  }
}

type ApiAuditEntry = {
  at: string
  kind: 'menu-bootstrap' | 'eligible-scan'
  method: string
  url: string
  httpStatus: number | null
  code: number | null
  outcome: 'success' | 'http-error' | 'biz-error' | 'network-error'
  pageNumber?: number
  records?: number | null
  error?: string
}

export type BasicChainResult = Record<string, any>

export type RunBasicChainOptions = {
  origin: string
  role: string
  token: string
  guard: GuardLike
  reportDir: string
  timeoutMs?: number
  queryWaitMs?: number
}

const DEFAULT_TIMEOUT = 90_000
const DEFAULT_QUERY_WAIT = 10_000

function isPageUrl(profile: BasicProfile, url: string) {
  try {
    return entryToRegExp(profile.api.page).test(new URL(url).pathname)
  } catch {
    return false
  }
}

function isDetailUrl(profile: BasicProfile, url: string) {
  try {
    return entryToRegExp(profile.api.detail).test(new URL(url).pathname)
  } catch {
    return false
  }
}

async function waitForPageResponse(page: Page, timeoutMs: number, profile: BasicProfile, bodyKeyword?: string) {
  return waitForApiResponse(page, async (candidate: Response) => {
    if (candidate.request().method().toUpperCase() !== 'POST' || !isPageUrl(profile, candidate.url())) {
      return false
    }
    if (bodyKeyword === undefined) return true
    try {
      const body = candidate.request().postDataJSON()
      return Boolean(body && String(body[profile.title.field] ?? '') === bodyKeyword)
    } catch {
      return false
    }
  }, timeoutMs)
}

async function waitForDetailResponse(page: Page, timeoutMs: number, profile: BasicProfile) {
  return waitForApiResponse(page, (candidate: Response) => {
    return candidate.request().method().toUpperCase() === 'POST' && isDetailUrl(profile, candidate.url())
  }, timeoutMs)
}

function rowAt(page: Page, index: number) {
  return page.locator('.el-table__body-wrapper tbody tr').nth(index)
}

type EntryState = {
  state: 'allowed' | 'absent' | 'disabled' | 'unknown'
  mode: 'direct' | 'dropdown' | null
  buttonCount: number
  disabled: boolean | null
  visible: boolean | null
}

async function detectAndOpenDetail(page: Page, index: number): Promise<EntryState> {
  const row = rowAt(page, index)

  const direct = row.getByRole('button', { name: '详情', exact: true }).first()
  const directCount = await direct.count().catch(() => 0)
  if (directCount > 0 && await direct.isVisible().catch(() => false)) {
    const disabled = await direct.isDisabled().catch(() => null)
    if (disabled) return { state: 'disabled', mode: 'direct', buttonCount: directCount, disabled, visible: true }
    await direct.click({ timeout: 10_000 })
    return { state: 'allowed', mode: 'direct', buttonCount: directCount, disabled: false, visible: true }
  }

  const more = row.getByRole('button', { name: /更\s*多/ }).first()
  const moreCount = await more.count().catch(() => 0)
  const moreVisible = moreCount > 0 && await more.isVisible().catch(() => false)
  if (!moreVisible) {
    return { state: 'absent', mode: null, buttonCount: directCount, disabled: null, visible: false }
  }

  await more.click({ timeout: 10_000 })
  const item = page
    .locator('.el-dropdown-menu:visible .el-dropdown-menu__item')
    .filter({ hasText: /^\s*详情\s*$/ })
    .first()

  const exists = await item.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true).catch(() => false)
  if (!exists) {
    return { state: 'absent', mode: 'dropdown', buttonCount: moreCount, disabled: null, visible: true }
  }

  const disabled = await item.evaluate((el) => {
    return el.classList.contains('is-disabled') || el.getAttribute('aria-disabled') === 'true'
  }).catch(() => null)

  if (disabled) {
    return { state: 'disabled', mode: 'dropdown', buttonCount: moreCount, disabled, visible: true }
  }

  await item.click({ timeout: 10_000 })
  return { state: 'allowed', mode: 'dropdown', buttonCount: moreCount, disabled: false, visible: true }
}

async function detectAndOpenEdit(page: Page, index: number): Promise<EntryState> {
  const row = rowAt(page, index)
  const editButton = row.getByRole('button', { name: '编辑', exact: true }).first()
  const buttonCount = await editButton.count().catch(() => 0)
  const visible = buttonCount > 0 && await editButton.isVisible().catch(() => false)
  if (!visible) {
    return { state: 'absent', mode: 'direct', buttonCount, disabled: null, visible: false }
  }
  const disabled = await editButton.isDisabled().catch(() => null)
  if (disabled) {
    return { state: 'disabled', mode: 'direct', buttonCount, disabled, visible: true }
  }
  await editButton.click({ timeout: 10_000 })
  return { state: 'allowed', mode: 'direct', buttonCount, disabled: false, visible: true }
}

async function captureExchange(args: {
  response?: Response
  blocked: boolean
  expectedId: string
  origin: string
  profile: BasicProfile
}) {
  const { response, blocked, expectedId, origin, profile } = args

  if (blocked) {
    return {
      json: null as any,
      request: {
        observed: false,
        blocked: true,
        method: 'POST',
        url: `${origin}${profile.api.detail}`,
        postData: { id: expectedId },
        bodyId: expectedId,
        bodyIdMatch: false
      },
      response: { observed: false, httpStatus: null, code: null, msg: '', blocked: true, data: null }
    }
  }

  if (!response) {
    return {
      json: null as any,
      request: {
        observed: false,
        blocked: false,
        method: 'POST',
        url: profile.api.detail,
        postData: null,
        bodyId: '',
        bodyIdMatch: null
      },
      response: { observed: false, httpStatus: null, code: null, msg: '', blocked: false, data: null }
    }
  }

  const json = await readJsonResponse(response)
  let postData: unknown = null
  let bodyId = ''
  let bodyIdMatch: boolean | null = null
  try {
    postData = response.request().postDataJSON()
    const body = postData as { id?: unknown } | null
    bodyId = body?.id === null || body?.id === undefined ? '' : String(body.id)
    bodyIdMatch = detailBodyIdMatch(postData, expectedId)
  } catch {
    bodyIdMatch = null
  }

  return {
    json,
    request: {
      observed: true,
      blocked: false,
      method: response.request().method(),
      url: response.url(),
      postData,
      bodyId,
      bodyIdMatch
    },
    response: {
      observed: true,
      httpStatus: response.status(),
      code: json?.code ?? null,
      msg: json?.msg ?? '',
      blocked: false,
      data: json?.data ?? null
    }
  }
}

/**
 * 只读扫描可编辑记录：pageSize=100，最多 3 页。
 * 这是“找真实候选”的读请求，不是造数；任何一页失败都会保留失败状态，
 * 不允许把异常吞成 0 条后误判“无合格数据”。
 */
async function scanEligibleRecords(args: {
  context: BrowserContext
  options: RunBasicChainOptions
  profile: BasicProfile
  apiAudit: ApiAuditEntry[]
}) {
  const { context, options, profile, apiAudit } = args
  const pages: any[] = []
  const all: any[] = []
  let scanFailedCount = 0

  for (let pageNumber = 1; pageNumber <= 3; pageNumber += 1) {
    const url = `${options.origin}${profile.api.page}`
    const at = new Date().toISOString()
    try {
      const response = await context.request.post(url, {
        headers: { token: options.token, Accept: 'application/json', 'Content-Type': 'application/json' },
        data: { pageSize: 100, pageNumber },
        timeout: 10_000
      })
      const httpStatus = response.status()
      const json = parseJsonLosslessOrNull(await response.text().catch(() => ''))
      const code = json?.code ?? null
      const success = httpStatus === 200 && code === 0
      const pageData = extractRecordPage(json)
      pages.push({
        pageNumber,
        attempted: true,
        observed: true,
        success,
        httpStatus,
        code,
        recordCount: pageData.records.length,
        total: pageData.total,
        error: success ? null : (httpStatus !== 200 ? `HTTP ${httpStatus}` : `业务码 ${code}`)
      })
      apiAudit.push({
        at,
        kind: 'eligible-scan',
        method: 'POST',
        url,
        httpStatus,
        code,
        outcome: httpStatus !== 200 ? 'http-error' : (code !== 0 ? 'biz-error' : 'success'),
        pageNumber,
        records: pageData.records.length
      })
      if (!success) {
        scanFailedCount += 1
        break
      }
      all.push(...pageData.records)
      if (pageData.records.length < 100) break
    } catch (error) {
      scanFailedCount += 1
      pages.push({
        pageNumber,
        attempted: true,
        observed: false,
        success: false,
        httpStatus: null,
        code: null,
        recordCount: null,
        total: null,
        error: redactSensitiveText((error as Error)?.message || error, [options.token])
      })
      apiAudit.push({
        at,
        kind: 'eligible-scan',
        method: 'POST',
        url,
        httpStatus: null,
        code: null,
        outcome: 'network-error',
        pageNumber,
        records: null,
        error: redactSensitiveText((error as Error)?.message || error, [options.token])
      })
      break
    }
  }

  const selection = selectBasicEditable(
    all,
    profile.statuses,
    profile.title.field,
    profile.formFields.map((item: any) => item.key)
  )
  return {
    pages,
    recordsScanned: all.length,
    scanFailedCount,
    eligibleCount: selection.eligibleCount,
    searchableCount: selection.searchableCount,
    statusCounts: selection.statusCounts,
    selected: selection.selected
  }
}

export async function runBasicChain(
  context: BrowserContext,
  profile: BasicProfile,
  options: RunBasicChainOptions
): Promise<BasicChainResult> {
  const startedAt = new Date().toISOString()
  const started = Date.now()
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT
  const queryWaitMs = options.queryWaitMs ?? DEFAULT_QUERY_WAIT
  const decisionStart = options.guard.decisions.length
  const page = await context.newPage()

  const consoleErrors: string[] = []
  const requestFailures: string[] = []
  const onConsole = (message: { type: () => string; text: () => string }) => {
    if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300))
  }
  const onRequestFailed = (request: { method: () => string; url: () => string; failure: () => { errorText?: string } | null }) => {
    const errorText = request.failure()?.errorText || ''
    if (/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(errorText)) return
    requestFailures.push(redactSensitiveText(`${request.method()} ${request.url()} ${errorText}`, [options.token]))
  }
  page.on('console', onConsole)
  page.on('requestfailed', onRequestFailed)

  const menuBootstrap: MenuBootstrapResult = await bootstrapRealMenu(context, options.origin, options.token)
  const apiAudit: ApiAuditEntry[] = [{
    at: startedAt,
    kind: 'menu-bootstrap',
    method: menuBootstrap.method,
    url: menuBootstrap.url,
    httpStatus: menuBootstrap.httpStatus,
    code: menuBootstrap.code,
    outcome: menuBootstrap.outcome,
    error: menuBootstrap.error
  }]

  const result: BasicChainResult = {
    chainId: `${profile.pages.list}->${profile.pages.detail}->${profile.pages.edit}`,
    module: profile.key,
    moduleName: profile.name,
    profile: {
      key: profile.key,
      name: profile.name,
      route: profile.route,
      api: profile.api,
      pages: profile.pages
    },
    status: 'BLOCKED',
    reasonCode: 'not-executed',
    reasons: [],
    expected: [],
    role: options.role,
    startedAt,
    finishedAt: '',
    durationMs: 0,
    menuBootstrap,
    apiAudit,
    list: {
      observed: false,
      httpStatus: null,
      code: null,
      blocked: false,
      total: null,
      recordCount: 0,
      requestUrl: profile.api.page
    },
    records: [],
    selection: { eligibleCount: 0, statusCounts: {} },
    detail: null,
    edit: null,
    safety: {
      nonGetRequestCount: 0,
      writeCount: 0,
      allowedWriteCount: 0,
      blockedWriteCount: 0,
      writeRequests: []
    },
    blockedRequests: [],
    consoleErrors,
    requestFailures,
    screenshots: { list: '', detail: '', edit: '' }
  }

  let listVerdict: any = null
  let detailVerdict: any = null
  let editVerdict: any = null

  try {
    // ---------- 1. 列表 ----------
    const listStart = options.guard.decisions.length
    const listResponsePromise = waitForPageResponse(page, queryWaitMs, profile)
    await page.goto(`${options.origin}${profile.route}`, {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(30_000, timeoutMs)
    })

    const listResponse = await listResponsePromise
    await waitForTableSettled(page)

    const listBlocked = blockedSince(options.guard, listStart, (item) =>
      item.method.toUpperCase() === 'POST' && isPageUrl(profile, item.url)
    )

    if (listBlocked) {
      result.list.blocked = true
    } else if (listResponse) {
      const json = await readJsonResponse(listResponse)
      const pageData = extractRecordPage(json)
      result.list = {
        observed: true,
        httpStatus: listResponse.status(),
        code: pageData.code,
        blocked: false,
        total: pageData.total,
        recordCount: pageData.records.length,
        requestUrl: listResponse.url()
      }
      result.records = pageData.records.slice(0, 10).map((record: any, index: number) => ({
        index,
        id: statusKey(record?.id),
        status: statusKey(record?.status),
        title: normalizeFieldValue(record?.[profile.title.field])
      }))
      result.firstRecord = result.records.find((row: any) => row.id) || null
      const selection = selectBasicEditable(pageData.records, profile.statuses, profile.title.field)
      result.selection = {
        eligibleCount: selection.eligibleCount,
        statusCounts: selection.statusCounts
      }
    }

    result.screenshots.list = await captureScreenshot(page, options.reportDir, `${profile.key}-list.png`)
    listVerdict = classifyBasicList(profile, { list: result.list, recordCount: result.list.recordCount })

    if (listVerdict.status === 'PASS' && result.firstRecord) {
      // ---------- 2. 详情链（任意第一条真实记录） ----------
      const target = result.firstRecord
      const detailStart = options.guard.decisions.length
      const detailResponsePromise = waitForDetailResponse(page, queryWaitMs + 5_000, profile)

      const entry = await detectAndOpenDetail(page, target.index ?? 0)
      await page.waitForURL(new RegExp(`${profile.route.replace(/^\//, '')}/detail/${target.id}(?:[/?#]|$)`), {
        timeout: Math.min(10_000, timeoutMs)
      }).catch(() => undefined)

      const finalUrl = page.url()
      const actualId = extractRouteId(finalUrl, 'detail')
      const navigation = {
        expectedId: target.id,
        actualId,
        idMatch: actualId === target.id,
        finalUrl
      }

      const detailBlocked = blockedSince(options.guard, detailStart, (item) =>
        item.method.toUpperCase() === 'POST' && isDetailUrl(profile, item.url)
      )

      let detailResponse: Response | undefined
      if (entry.state === 'allowed' && !detailBlocked) detailResponse = await detailResponsePromise

      const exchange = await captureExchange({
        response: detailResponse,
        blocked: detailBlocked,
        expectedId: target.id,
        origin: options.origin,
        profile
      })

      let fields: any[] = []
      let mismatches: any[] = []
      let missingFields: any[] = []
      if (exchange.response.observed && exchange.response.code === 0 && exchange.json?.data) {
        const expectedName = String(exchange.json.data[profile.title.field] ?? '')
        if (expectedName) {
          await page.waitForFunction(({ label, name }) => {
            const labels = Array.from(document.querySelectorAll('.el-descriptions__label'))
            const item = labels.find((el) => String(el.textContent || '').replace(/[\s*:：]/g, '') === label)
            const content = item?.nextElementSibling?.textContent?.replace(/\s+/g, ' ').trim()
            return Boolean(content && content === name)
          }, { label: profile.title.label, name: expectedName }, { timeout: 6_000 }).catch(() => undefined)
        } else {
          await page.waitForTimeout(800)
        }

        const state = await readDescriptionStateByLabels(page, profile.detailFields as any)
        const comparison = compareDetailFields(exchange.json, state.values, profile.detailFields, { presence: state.present })
        fields = comparison.fields
        mismatches = comparison.mismatches
        missingFields = comparison.missingFields
      }

      result.screenshots.detail = await captureScreenshot(page, options.reportDir, `${profile.key}-detail.png`)
      const detailWriteSummary = summarizeWriteDecisions(options.guard, decisionStart, (pathname) =>
        isBasicWritePath(profile, pathname)
      )

      result.detail = {
        selected: target,
        entry,
        navigation,
        request: exchange.request,
        response: exchange.response,
        fields,
        mismatches,
        missingFields,
        evidence: evidenceQuality(fields),
        screenshot: result.screenshots.detail
      }

      detailVerdict = classifyBasicDetail(profile, {
        entry,
        navigation,
        menu: result.menuBootstrap,
        request: exchange.request,
        response: exchange.response,
        comparison: { fields, mismatches, missingFields },
        safety: { unexpectedWriteCount: detailWriteSummary.writeCount }
      })
      result.detail.verdict = detailVerdict

      // ---------- 3. 编辑链 ----------
      await runEditStage({
        page,
        context,
        profile,
        options,
        result,
        timeoutMs,
        queryWaitMs,
        decisionStart,
        onVerdict: (verdict: any) => { editVerdict = verdict }
      })
    }
  } catch (error) {
    result.executionError = `链路执行异常：${redactSensitiveText((error as Error)?.message || error, [options.token])}`
    result.reasons.push(result.executionError)
  } finally {
    const writeSummary = summarizeWriteDecisions(options.guard, decisionStart, (pathname) =>
      isBasicWritePath(profile, pathname)
    )
    result.safety = {
      nonGetRequestCount: writeSummary.nonGetRequestCount,
      writeCount: writeSummary.writeCount,
      allowedWriteCount: writeSummary.allowedWriteCount,
      blockedWriteCount: writeSummary.blockedWriteCount,
      writeRequests: writeSummary.writeRequests
    }
    result.blockedRequests = options.guard.decisions
      .slice(decisionStart)
      .filter((item: any) => item.action === 'block')
      .map((item: any) => ({ method: item.method, url: item.url, reason: item.reason }))
      .slice(0, 50)

    await page.off('console', onConsole)
    await page.off('requestfailed', onRequestFailed)
    await Promise.race([
      page.close().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 5_000))
    ])

    result.finishedAt = new Date().toISOString()
    result.durationMs = Date.now() - started
    result.navigation = result.edit?.navigation || result.detail?.navigation || { finalUrl: '' }

    const aggregate = aggregateBasicVerdict({
      listVerdict,
      detailVerdict,
      editVerdict,
      executionError: result.executionError || null
    })
    result.status = aggregate.status
    result.reasonCode = aggregate.reasonCode
    result.expected = aggregate.expected
    result.reasons = [...(aggregate.reasons || [])]
    result.listVerdict = listVerdict
    result.detailVerdict = aggregate.detailVerdict || detailVerdict
    result.editVerdict = aggregate.editVerdict || editVerdict
  }

  return result
}

async function runEditStage(args: {
  page: Page
  context: BrowserContext
  profile: BasicProfile
  options: RunBasicChainOptions
  result: BasicChainResult
  timeoutMs: number
  queryWaitMs: number
  decisionStart: number
  onVerdict: (verdict: any) => void
}) {
  const { page, context, profile, options, result, timeoutMs, queryWaitMs, decisionStart, onVerdict } = args

  const scan = await scanEligibleRecords({
    context,
    options,
    profile,
    apiAudit: result.apiAudit
  })

  const eligibility: any = {
    strategy: 'api-scan',
    recordsScanned: scan.recordsScanned,
    scanFailedCount: scan.scanFailedCount,
    eligibleCount: scan.eligibleCount,
    searchableCount: scan.searchableCount,
    statusCounts: scan.statusCounts,
    pages: scan.pages
  }
  const reach: any = { attempted: false, reached: false, keyword: '', reason: '' }
  const candidate = scan.selected

  if (!candidate) {
    const verdict = classifyBasicEdit(profile, { eligibility, reach })
    result.edit = { eligibility, reach, selected: null, verdict }
    onVerdict(verdict)
    return
  }

  reach.attempted = true
  reach.keyword = candidate.title

  let searchRecords: any[] = []
  let targetIndex = -1
  try {
    await page.goto(`${options.origin}${profile.route}`, {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(30_000, timeoutMs)
    })
    await waitForTableSettled(page)

    const input = page.locator(`input[placeholder="${profile.title.placeholder}"]`).first()
    await input.waitFor({ state: 'visible', timeout: 8_000 })
    await input.fill(candidate.title)

    const searchPromise = waitForPageResponse(page, queryWaitMs + 5_000, profile, candidate.title)
    await page.getByRole('button', { name: /查\s*询/ }).first().click({ timeout: 10_000 })
    const searchResponse = await searchPromise
    await waitForTableSettled(page)

    if (searchResponse) {
      const json = await readJsonResponse(searchResponse)
      const pageData = extractRecordPage(json)
      searchRecords = pageData.records
      const idx = searchRecords.findIndex((record: any) => statusKey(record?.id) === candidate.id)
      targetIndex = idx
      if (idx >= 0 && profile.statuses.includes(statusKey(searchRecords[idx]?.status))) {
        reach.reached = true
      } else if (idx >= 0) {
        reach.reason = '搜索到目标行，但其状态不是 draft/rejected'
      } else {
        reach.reason = `搜索“${candidate.title.slice(0, 40)}”返回 ${searchRecords.length} 行，未包含目标 ID ${candidate.id}`
      }
    } else {
      reach.reason = `未观察到带${profile.title.label}条件的 page 响应`
    }
  } catch (error) {
    reach.reason = `名称搜索定位异常：${redactSensitiveText((error as Error)?.message || error, [options.token])}`.slice(0, 220)
  }

  if (!reach.reached || targetIndex < 0) {
    const verdict = classifyBasicEdit(profile, { eligibility, reach })
    result.edit = {
      eligibility,
      reach,
      selected: {
        id: candidate.id,
        title: candidate.title,
        status: candidate.status,
        distinctFieldCount: candidate.distinctFieldCount
      },
      verdict
    }
    onVerdict(verdict)
    return
  }

  const selected = {
    index: targetIndex,
    id: candidate.id,
    title: candidate.title,
    status: candidate.status,
    statusLabel: candidate.statusLabel,
    distinctFieldCount: candidate.distinctFieldCount
  }

  const editStart = options.guard.decisions.length
  const detailPromise = waitForDetailResponse(page, queryWaitMs + 5_000, profile)
  const entry = await detectAndOpenEdit(page, targetIndex)

  await page.waitForURL(new RegExp(`${profile.route.replace(/^\//, '')}/edit/${candidate.id}(?:[/?#]|$)`), {
    timeout: Math.min(10_000, timeoutMs)
  }).catch(() => undefined)

  const actualId = extractRouteId(page.url(), 'edit')
  const navigation = {
    expectedId: candidate.id,
    actualId,
    idMatch: actualId === candidate.id,
    finalUrl: page.url()
  }

  const detailBlocked = blockedSince(options.guard, editStart, (item) =>
    item.method.toUpperCase() === 'POST' && isDetailUrl(profile, item.url)
  )

  let detailResponse: Response | undefined
  if (entry.state === 'allowed' && !detailBlocked) detailResponse = await detailPromise

  const exchange = await captureExchange({
    response: detailResponse,
    blocked: detailBlocked,
    expectedId: candidate.id,
    origin: options.origin,
    profile
  })

  let fields: any[] = []
  let mismatches: any[] = []
  let missingFields: any[] = []
  let skippedFields: any[] = []
  if (entry.state === 'allowed' && exchange.response.observed && exchange.response.code === 0 && exchange.json?.data) {
    const expectedName = String(exchange.json.data[profile.title.field] ?? '')
    if (expectedName) {
      await page.waitForFunction(({ placeholder, name }) => {
        const input = document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)
        return Boolean(input && input.value === name)
      }, { placeholder: profile.title.placeholder, name: expectedName }, { timeout: 6_000 }).catch(() => undefined)
    } else {
      await page.waitForTimeout(800)
    }

    const fieldsToCompare = profile.formFields.filter((item: any) => {
      const raw = exchange.json.data[item.detailKey || item.key]
      return normalizeFieldValue(raw) !== ''
    })
    skippedFields = profile.formFields.filter((item: any) => !fieldsToCompare.includes(item))
    const state = await readFormStateByLabels(page, fieldsToCompare as any)
    const comparison = compareDetailFields(exchange.json, state.values, fieldsToCompare, { presence: state.present })
    fields = comparison.fields
    mismatches = comparison.mismatches
    missingFields = comparison.missingFields
  }

  const screenshot = await captureScreenshot(page, options.reportDir, `${profile.key}-edit.png`)
  result.screenshots.edit = screenshot
  const writeSummary = summarizeWriteDecisions(options.guard, decisionStart, (pathname) =>
    isBasicWritePath(profile, pathname)
  )

  const editStage: any = {
    eligibility,
    reach,
    selected,
    search: { strategy: eligibility.strategy, keyword: reach.keyword },
    entry,
    navigation,
    request: exchange.request,
    response: exchange.response,
    fields,
    mismatches,
    missingFields,
    skippedFields,
    evidence: evidenceQuality(fields),
    screenshot
  }

  const verdict = classifyBasicEdit(profile, {
    eligibility,
    reach,
    menu: result.menuBootstrap,
    entry,
    navigation,
    request: exchange.request,
    response: exchange.response,
    comparison: { fields, mismatches, missingFields },
    safety: { unexpectedWriteCount: writeSummary.writeCount }
  })

  editStage.verdict = verdict
  result.edit = editStage
  onVerdict(verdict)
}