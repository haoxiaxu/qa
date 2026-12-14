import path from 'node:path'
import type { BrowserContext, Page, Response } from '@playwright/test'
import { entryToRegExp } from '../../scripts/site/lib/request-policy.mjs'
import {
  PATENT_API,
  PATENT_DETAIL_FIELDS,
  PATENT_FORM_FIELDS,
  aggregatePatentVerdict,
  classifyPatentDetail,
  classifyPatentEdit,
  classifyPatentList,
  compareDetailFields,
  detailBodyIdMatch,
  extractRecordPage,
  isPatentWritePath,
  selectPatentEditable,
  statusKey
} from '../../scripts/site/lib/patent-chain.mjs'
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

type ApiAuditEntry = {
  at: string
  kind: 'menu-bootstrap' | 'status-probe'
  method: string
  url: string
  httpStatus: number | null
  code: number | null
  outcome: 'success' | 'http-error' | 'biz-error' | 'network-error'
  total?: number | null
  status?: string
  error?: string
}

/**
 * PatentManage -> PatentDetail -> PatentEdit 单条只读业务链执行器（Day 4）。
 *
 * 与 Day 3 的差异均来自真实页面：
 * 1. 详情入口在 admin（同时有 viewPatent/delPatent）下收进“更多”下拉；
 * 2. 详情是描述列表页，详情接口为 POST /patent/detail，id 在请求体；
 * 3. 列表没有“审批状态”筛选，draft/rejected 沉在 1.3w+ 数据深处，因此先用同一个
 *    只读 page 接口探测是否存在可编辑数据，再用页面真实存在的“专利名称”搜索把行
 *    带到当前页，点击的仍是真实行内按钮；不伪造 ID、不直接改 URL 进编辑页。
 *
 * 全程不点击保存/确定/删除/撤回，不主动调用任何写接口。
 */

export type PatentChainResult = Record<string, any>

export type RunPatentChainOptions = {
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
const DETAIL_ROUTE_SEGMENT = 'detail'
const EDIT_ROUTE_SEGMENT = 'edit'

function isPageUrl(url: string) {
  try {
    return entryToRegExp(PATENT_API.page).test(new URL(url).pathname)
  } catch {
    return false
  }
}

function isDetailUrl(url: string) {
  try {
    return entryToRegExp(PATENT_API.detail).test(new URL(url).pathname)
  } catch {
    return false
  }
}

async function waitForPageResponse(page: Page, timeoutMs: number, bodyKeyword?: string) {
  return waitForApiResponse(page, async (candidate: Response) => {
    if (candidate.request().method().toUpperCase() !== 'POST' || !isPageUrl(candidate.url())) {
      return false
    }
    if (bodyKeyword === undefined) return true
    try {
      const body = candidate.request().postDataJSON()
      return Boolean(body && body.patentName === bodyKeyword)
    } catch {
      return false
    }
  }, timeoutMs)
}

async function waitForDetailResponse(page: Page, timeoutMs: number) {
  return waitForApiResponse(page, (candidate: Response) => {
    return candidate.request().method().toUpperCase() === 'POST' && isDetailUrl(candidate.url())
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
    return {
      state: 'absent',
      mode: null,
      buttonCount: directCount,
      disabled: null,
      visible: false
    }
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

/**
 * 统一采集一次 patent/detail 交换：请求体（含 id 校验）+ 响应状态与 data。
 * 详情页和编辑页调用的是同一个 POST 接口，两处共用，避免证据结构漂移。
 */
async function captureDetailExchange(args: {
  response?: Response
  blocked: boolean
  expectedId: string
  origin: string
}) {
  const { response, blocked, expectedId, origin } = args

  if (blocked) {
    return {
      json: null as any,
      request: {
        observed: false,
        blocked: true,
        method: 'POST',
        url: `${origin}${PATENT_API.detail}`,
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
        url: PATENT_API.detail,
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

export async function runPatentChain(
  context: BrowserContext,
  options: RunPatentChainOptions
): Promise<PatentChainResult> {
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
    requestFailures.push(
      redactSensitiveText(`${request.method()} ${request.url()} ${errorText}`, [options.token])
    )
  }
  page.on('console', onConsole)
  page.on('requestfailed', onRequestFailed)

  // 菜单初始化属于独立 API 请求（context.request），先执行并写入审计，
  // 与浏览器守卫 guard.decisions 分开存放；审计中不记录 token。
  const menuBootstrap: MenuBootstrapResult = await bootstrapRealMenu(
    context,
    options.origin,
    options.token
  )
  const apiAudit: ApiAuditEntry[] = [
    {
      at: startedAt,
      kind: 'menu-bootstrap',
      method: menuBootstrap.method,
      url: menuBootstrap.url,
      httpStatus: menuBootstrap.httpStatus,
      code: menuBootstrap.code,
      outcome: menuBootstrap.outcome,
      error: menuBootstrap.error
    }
  ]

  const result: PatentChainResult = {
    chainId: 'PatentManage->PatentDetail->PatentEdit',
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
      requestUrl: PATENT_API.page
    },
    records: [],
    selection: { eligibleCount: 0, statusCounts: {} },
    detail: null,
    edit: null,
    safety: {
      nonGetRequestCount: 0,
      patentWriteCount: 0,
      allowedWriteCount: 0,
      blockedWriteCount: 0,
      writeRequests: []
    },
    blockedRequests: [],
    consoleErrors,
    requestFailures,
    screenshots: { list: '', detail: '', edit: '' }
  }

  let listVerdict: ReturnType<typeof classifyPatentList> | null = null
  let detailVerdict: ReturnType<typeof classifyPatentDetail> | null = null
  let editVerdict: ReturnType<typeof classifyPatentEdit> | null = null

  try {
    // ---------- 1. 列表 ----------
    const listStart = options.guard.decisions.length
    const listResponsePromise = waitForPageResponse(page, queryWaitMs)
    await page.goto(`${options.origin}/patentManage`, {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(30_000, timeoutMs - (Date.now() - started))
    })

    const listResponse = await listResponsePromise
    await waitForTableSettled(page)

    const listBlocked = blockedSince(
      options.guard,
      listStart,
      (item) => item.method.toUpperCase() === 'POST' && isPageUrl(item.url)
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
      result.records = pageData.records.slice(0, 10).map((record: any) => ({
        id: statusKey(record?.id),
        status: statusKey(record?.status),
        patentName: record?.patentName ?? '',
        proposalNumber: record?.proposalNumber ?? '',
        firstInventor: record?.firstInventor ?? ''
      }))
      const selection = selectPatentEditable(pageData.records)
      result.selection = {
        eligibleCount: selection.eligible.length,
        statusCounts: selection.statusCounts
      }
      result.naturalEligible = selection.selected
        ? {
            index: selection.selected.index,
            id: selection.selected.id,
            title: selection.selected.title,
            status: selection.selected.status,
            statusLabel: selection.selected.statusLabel
          }
        : null
      result.firstRecord = pageData.records[0]
        ? {
            index: 0,
            id: statusKey(pageData.records[0].id),
            title: String(pageData.records[0].patentName ?? ''),
            status: statusKey(pageData.records[0].status)
          }
        : null
    }

    result.screenshots.list = await captureScreenshot(page, options.reportDir, 'patent-list.png')

    listVerdict = classifyPatentList({
      list: result.list,
      recordCount: result.list.recordCount
    })

    if (listVerdict.status !== 'PASS' || !result.firstRecord) {
      // 无记录/接口失败/策略拦截：不尝试详情与编辑。
    } else {
      // ---------- 2. 详情链（任意第一条真实记录） ----------
      const target = result.firstRecord
      const detailStart = options.guard.decisions.length
      const detailResponsePromise = waitForDetailResponse(page, queryWaitMs + 5_000)

      const entry = await detectAndOpenDetail(page, target.index)
      await page.waitForURL(new RegExp(`patentManage/detail/${target.id}(?:[/?#]|$)`), {
        timeout: Math.min(10_000, timeoutMs - (Date.now() - started))
      }).catch(() => undefined)

      const finalUrl = page.url()
      const actualId = extractRouteId(finalUrl, DETAIL_ROUTE_SEGMENT)
      const navigation = {
        expectedId: target.id,
        actualId,
        idMatch: actualId === target.id,
        finalUrl
      }

      const detailBlocked = blockedSince(
        options.guard,
        detailStart,
        (item) => item.method.toUpperCase() === 'POST' && isDetailUrl(item.url)
      )

      let detailResponse: Response | undefined
      if (entry.state === 'allowed' && !detailBlocked) {
        detailResponse = await detailResponsePromise
      }

      const exchange = await captureDetailExchange({
        response: detailResponse,
        blocked: detailBlocked,
        expectedId: target.id,
        origin: options.origin
      })
      const requestInfo = exchange.request
      const responseInfo = exchange.response
      const detailJson = exchange.json

      let fields: any[] = []
      let mismatches: any[] = []
      if (responseInfo.observed && responseInfo.code === 0 && detailJson?.data) {
        const expectedName = String(detailJson.data.patentName ?? '')
        if (expectedName) {
          await page.waitForFunction((name) => {
            const labels = Array.from(document.querySelectorAll('.el-descriptions__label'))
            const label = labels.find((el) => el.textContent?.replace(/[\s*:：]/g, '') === '专利名称')
            const content = label?.nextElementSibling?.textContent?.replace(/\s+/g, ' ').trim()
            return Boolean(content && (content === name || content === `${name}`))
          }, expectedName, { timeout: 6_000 }).catch(() => undefined)
        } else {
          await page.waitForTimeout(800)
        }

        const formState = await readDescriptionStateByLabels(page, PATENT_DETAIL_FIELDS)
        const comparison = compareDetailFields(
          detailJson,
          formState.values,
          PATENT_DETAIL_FIELDS,
          { presence: formState.present }
        )
        fields = comparison.fields
        mismatches = comparison.mismatches
      }

      result.screenshots.detail = await captureScreenshot(page, options.reportDir, 'patent-detail.png')

      const detailWriteSummary = summarizeWriteDecisions(options.guard, decisionStart, (pathname) =>
        isPatentWritePath(pathname)
      )

      result.detail = {
        selected: target,
        entry,
        navigation,
        search: null,
        request: requestInfo,
        response: responseInfo,
        fields,
        mismatches,
        screenshot: result.screenshots.detail
      }

      detailVerdict = classifyPatentDetail({
        entry,
        navigation,
        menu: result.menuBootstrap,
        request: requestInfo,
        response: result.detail.response,
        comparison: { fields, mismatches },
        safety: { unexpectedWriteCount: detailWriteSummary.writeCount }
      })
      result.detail.verdict = detailVerdict

      // ---------- 3. 编辑链（仅 draft/rejected，且能在真实 UI 浮出） ----------
      await runEditStage({
        page,
        context,
        options,
        result,
        started,
        timeoutMs,
        queryWaitMs,
        decisionStart,
        naturalEligible: result.naturalEligible || null,
        onVerdict: (v) => {
          editVerdict = v
        }
      })
    }
  } catch (error) {
    result.executionError = `链路执行异常：${redactSensitiveText(
      (error as Error)?.message || error,
      [options.token]
    )}`
    result.reasons.push(result.executionError)
  } finally {
    const writeSummary = summarizeWriteDecisions(options.guard, decisionStart, (pathname) =>
      isPatentWritePath(pathname)
    )
    result.safety = {
      nonGetRequestCount: writeSummary.nonGetRequestCount,
      patentWriteCount: writeSummary.writeCount,
      allowedWriteCount: writeSummary.allowedWriteCount,
      blockedWriteCount: writeSummary.blockedWriteCount,
      writeRequests: writeSummary.writeRequests
    }

    result.blockedRequests = options.guard.decisions
      .slice(decisionStart)
      .filter((item) => item.action === 'block')
      .map((item) => ({ method: item.method, url: item.url, reason: item.reason }))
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

    // executionError 由纯裁决统一一票否决为 FAIL/execution-error，
    // 不允许在汇总后仅对 PASS 打补丁（那样 FAIL/BLOCKED 的原因码会被保留）。
    const aggregate = aggregatePatentVerdict({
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

/**
 * 编辑阶段独立成内部函数：只有详情链通过、且存在/能浮出 draft/rejected 时才点击。
 * 不保存、不确定，只验证回填。
 */
async function runEditStage(args: {
  page: Page
  context: BrowserContext
  options: RunPatentChainOptions
  result: PatentChainResult
  started: number
  timeoutMs: number
  queryWaitMs: number
  decisionStart: number
  naturalEligible: { index: number; id: string; title: string; status: string } | null
  onVerdict: (v: ReturnType<typeof classifyPatentEdit>) => void
}) {
  const {
    page,
    context,
    options,
    result,
    started,
    timeoutMs,
    queryWaitMs,
    decisionStart,
    naturalEligible,
    onVerdict
  } = args

  const eligibility: any = {
    browserEligibleCount: 0,
    statusCounts: result.selection?.statusCounts || {},
    probe: null,
    strategy: 'natural-page'
  }
  const reach: any = { attempted: false, reached: false, keyword: '', reason: '' }

  let candidate: { id: string; title: string; status: string; keyword: string } | null = null

  // 自然当前页已有可编辑记录且名称可搜索，直接用；否则用同一个只读 page 接口探测。
  if (naturalEligible?.title) {
    candidate = { ...naturalEligible, keyword: naturalEligible.title }
    eligibility.strategy = 'natural-page'
  } else {
    eligibility.strategy = 'status-probe-then-name-search'
    // 每个状态独立记录探测结果；失败保留 httpStatus/code/error，
    // 绝不允许把 catch 异常或非 0 业务码转换成数量 0 后误判“无合格数据”。
    const probe: Record<'draft' | 'rejected', any> = {
      draft: null,
      rejected: null
    }
    const candidates: Array<{ id: string; title: string; status: string }> = []
    const probeUrl = `${options.origin}${PATENT_API.page}`

    for (const status of ['draft', 'rejected'] as const) {
      const at = new Date().toISOString()
      try {
        const response = await context.request.post(probeUrl, {
          headers: { token: options.token, Accept: 'application/json', 'Content-Type': 'application/json' },
          data: { pageSize: 10, pageNumber: 1, status },
          timeout: 10_000
        })
        const httpStatus = response.status()
        const text = await response.text().catch(() => '')
        const json = parseJsonLosslessOrNull(text)
        const code = json?.code ?? null
        const success = httpStatus === 200 && code === 0
        const pageData = extractRecordPage(json)

        probe[status] = {
          attempted: true,
          observed: true,
          success,
          httpStatus,
          code,
          total: success ? pageData.total : null,
          error: !success
            ? (httpStatus !== 200
              ? `HTTP ${httpStatus}`
              : (code !== null ? `业务码 ${code}` : '响应体无法解析或缺少业务码'))
            : null
        }
        result.apiAudit?.push({
          at,
          kind: 'status-probe',
          method: 'POST',
          url: probeUrl,
          httpStatus,
          code,
          outcome: httpStatus !== 200 ? 'http-error' : (code !== 0 ? 'biz-error' : 'success'),
          total: probe[status].total,
          status
        } satisfies ApiAuditEntry)

        if (success) {
          for (const record of pageData.records) {
            const title = String(record?.patentName ?? '').trim()
            if (title) {
              candidates.push({ id: statusKey(record?.id), title, status })
            }
          }
        }
      } catch (error) {
        const message = redactSensitiveText((error as Error)?.message || error, [options.token])
        probe[status] = {
          attempted: true,
          observed: false,
          success: false,
          httpStatus: null,
          code: null,
          total: null,
          error: message
        }
        result.apiAudit?.push({
          at,
          kind: 'status-probe',
          method: 'POST',
          url: probeUrl,
          httpStatus: null,
          code: null,
          outcome: 'network-error',
          status,
          error: message
        } satisfies ApiAuditEntry)
      }
    }

    eligibility.probe = probe
    candidate = candidates[0] ? { ...candidates[0], keyword: candidates[0].title } : null
  }

  if (!candidate) {
    const verdict = classifyPatentEdit({ eligibility, reach })
    result.edit = {
      eligibility,
      reach,
      selected: null,
      verdict
    }
    onVerdict(verdict)
    return
  }

  // 通过真实搜索把控件行带到当前页，并以浏览器实际 page 响应中的 ID/序号为准。
  reach.attempted = true
  reach.keyword = candidate.keyword

  let searchRecords: any[] = []
  let targetIndex = -1
  try {
    await page.goto(`${options.origin}/patentManage`, {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(30_000, timeoutMs - (Date.now() - started))
    })
    await waitForTableSettled(page)

    const input = page.locator('input[placeholder="请输入专利名称"]').first()
    await input.waitFor({ state: 'visible', timeout: 8_000 })
    await input.fill(candidate.keyword)

    const searchPromise = waitForPageResponse(page, queryWaitMs + 5_000, candidate.keyword)
    await page.getByRole('button', { name: /查\s*询/ }).first().click({ timeout: 10_000 })
    const searchResponse = await searchPromise
    await waitForTableSettled(page)

    if (searchResponse) {
      const json = await readJsonResponse(searchResponse)
      const pageData = extractRecordPage(json)
      searchRecords = pageData.records
      const editable = selectPatentEditable(searchRecords)
      eligibility.statusCounts = editable.statusCounts
      eligibility.browserEligibleCount = editable.eligible.length
      const idx = searchRecords.findIndex((record: any) => statusKey(record?.id) === candidate!.id)
      targetIndex = idx
      if (idx >= 0 && editable.eligible.some((item) => item.id === candidate!.id)) {
        reach.reached = true
      } else if (idx >= 0) {
        reach.reason = '搜索到目标行，但其状态不是 draft/rejected'
      } else {
        reach.reason = `搜索“${candidate.keyword}”返回 ${searchRecords.length} 行，未包含目标 ID ${candidate.id}`
      }
    } else {
      reach.reason = '未观察到带专利名称条件的 page 响应'
    }
  } catch (error) {
    reach.reason = `名称搜索定位异常：${redactSensitiveText(
      (error as Error)?.message || error,
      [options.token]
    )}`.slice(0, 220)
  }

  if (!reach.reached || targetIndex < 0) {
    const verdict = classifyPatentEdit({ eligibility, reach })
    result.edit = {
      eligibility,
      reach,
      selected: { id: candidate.id, title: candidate.title, status: candidate.status },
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
    statusLabel: candidate.status
  }

  const editStart = options.guard.decisions.length
  const detailPromise = waitForDetailResponse(page, queryWaitMs + 5_000)
  const entry = await detectAndOpenEdit(page, targetIndex)

  await page.waitForURL(new RegExp(`patentManage/edit/${candidate.id}(?:[/?#]|$)`), {
    timeout: Math.min(10_000, timeoutMs - (Date.now() - started))
  }).catch(() => undefined)

  const navigation = {
    expectedId: candidate.id,
    actualId: extractRouteId(page.url(), EDIT_ROUTE_SEGMENT),
    idMatch: extractRouteId(page.url(), EDIT_ROUTE_SEGMENT) === candidate.id,
    finalUrl: page.url()
  }

  const detailBlocked = blockedSince(
    options.guard,
    editStart,
    (item) => item.method.toUpperCase() === 'POST' && isDetailUrl(item.url)
  )

  let detailResponse: Response | undefined
  if (entry.state === 'allowed' && !detailBlocked) {
    detailResponse = await detailPromise
  }

  const exchange = await captureDetailExchange({
    response: detailResponse,
    blocked: detailBlocked,
    expectedId: candidate.id,
    origin: options.origin
  })
  const requestInfo = exchange.request
  const responseInfo = exchange.response
  const detailJson = exchange.json

  let fields: any[] = []
  let mismatches: any[] = []
  if (entry.state === 'allowed' && responseInfo.observed && responseInfo.code === 0 && detailJson?.data) {
    const expectedName = String(detailJson.data.patentName ?? '')
    if (expectedName) {
      await page.waitForFunction((name) => {
        const input = document.querySelector<HTMLInputElement>('input[placeholder="请输入专利名称"]')
        return Boolean(input && input.value === name)
      }, expectedName, { timeout: 6_000 }).catch(() => undefined)
    } else {
      await page.waitForTimeout(800)
    }

    const formState = await readFormStateByLabels(page, PATENT_FORM_FIELDS)
    const comparison = compareDetailFields(
      detailJson,
      formState.values,
      PATENT_FORM_FIELDS,
      { presence: formState.present }
    )
    fields = comparison.fields
    mismatches = comparison.mismatches
  }

  const screenshot = await captureScreenshot(page, options.reportDir, 'patent-edit.png')
  result.screenshots.edit = screenshot

  const writeSummary = summarizeWriteDecisions(options.guard, decisionStart, (pathname) =>
    isPatentWritePath(pathname)
  )

  const editStage: any = {
    eligibility,
    reach,
    selected,
    search: { strategy: eligibility.strategy, keyword: reach.keyword },
    entry,
    navigation,
    request: requestInfo,
    response: responseInfo,
    fields,
    mismatches,
    screenshot
  }

  const verdict = classifyPatentEdit({
    eligibility,
    reach,
    menu: result.menuBootstrap,
    entry,
    navigation,
    request: requestInfo,
    response: editStage.response,
    comparison: { fields, mismatches },
    safety: { unexpectedWriteCount: writeSummary.writeCount }
  })

  editStage.verdict = verdict
  result.edit = editStage
  onVerdict(verdict)
}
