import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page, Response } from '@playwright/test'
import { entryToRegExp } from '../../scripts/site/lib/request-policy.mjs'
import {
  ACTIVITY_BACKFILL_FIELDS,
  classifyActivityChain,
  compareActivityBackfill,
  extractActivityPage,
  selectEditableRecord
} from '../../scripts/site/lib/activity-chain.mjs'

/**
 * ActivityList -> ActivityListEdit 单条只读业务链执行器。
 *
 * 不新建 POM / 流程引擎：这里只把本次人工已验证的一条链路固化为
 * “真实列表响应 -> 真实行内编辑按钮 -> 动态路由 -> 详情响应 -> 表单值”证据。
 * 全程不点击保存、提交、发布，也不主动调用任何写接口。
 */

export type ActivityChainStatus = 'PASS' | 'FAIL' | 'BLOCKED'

export type ActivityChainResult = {
  chainId: 'ActivityList->ActivityListEdit'
  status: ActivityChainStatus
  reasonCode: string
  reasons: string[]
  expected: string[]
  role: string
  startedAt: string
  finishedAt: string
  durationMs: number
  menuBootstrap: {
    observed: boolean
    httpStatus: number | null
    code: number | null
    menuCount: number | null
    source: string
    error?: string
  }
  list: {
    observed: boolean
    httpStatus: number | null
    code: number | null
    blocked: boolean
    total: number | null
    recordCount: number
    requestUrl: string
  }
  selection: {
    eligibleCount: number
    statusCounts: Record<string, number>
  }
  selected: {
    index: number
    id: string
    title: string
    status: string
    statusLabel: string
  } | null
  permission: {
    state: 'allowed' | 'absent' | 'disabled' | 'unknown'
    buttonCount: number | null
    disabled: boolean | null
    visible: boolean | null
  }
  navigation: {
    expectedId: string
    actualId: string
    idMatch: boolean | null
    finalUrl: string
  }
  detail: {
    observed: boolean
    httpStatus: number | null
    code: number | null
    blocked: boolean
    requestUrl: string
  }
  form: {
    fields: Array<{ key: string; label: string; expected: string; actual: string; match: boolean }>
    mismatches: Array<{ key: string; label: string; expected: string; actual: string; match: boolean }>
  }
  safety: {
    nonGetRequestCount: number
    mutationRequestCount: number
    allowedMutationCount: number
    blockedMutationCount: number
    mutationRequests: Array<{ method: string; url: string; action: string; reason: string }>
  }
  blockedRequests: Array<{ method: string; url: string; reason: string }>
  executionError?: string
  consoleErrors: string[]
  requestFailures: string[]
  screenshots: { list: string; edit: string }
}

type GuardDecision = {
  at?: string
  method: string
  url: string
  action: string
  reason: string
  write?: boolean
}

type GuardLike = {
  decisions: GuardDecision[]
  blockedUrls?: Set<string> | string[]
}

export type RunActivityChainOptions = {
  origin: string
  role: string
  token: string
  guard: GuardLike
  reportDir: string
  timeoutMs?: number
  queryWaitMs?: number
}

const DEFAULT_TIMEOUT = 60_000
const DEFAULT_QUERY_WAIT = 10_000
const DETAIL_PATTERN = '/api/activity/queryActivityDetail/'
const MUTATION_PATTERN = /\/api\/activity\/(add|update|delete|start|submit|publish|save|cancel|withdraw|revoke|pin|top|push|process|approve|reject)[^/]*\/?/i

function deadlineRemaining(started: number, timeoutMs: number) {
  return Math.max(0, timeoutMs - (Date.now() - started))
}

async function readJsonResponse(response: Response | undefined) {
  if (!response) return null
  try {
    return JSON.parse(await response.text())
  } catch {
    return null
  }
}

function isBlockedByGuard(guard: GuardLike, decisionStart: number, matcher: (item: GuardDecision) => boolean) {
  return guard.decisions.slice(decisionStart).some((item) => item.action === 'block' && matcher(item))
}

function isDetailUrl(url: string, id?: string) {
  try {
    const pathname = new URL(url).pathname
    if (id) return entryToRegExp(`/api/activity/queryActivityDetail/${id}`).test(pathname)
    return pathname.includes(DETAIL_PATTERN)
  } catch {
    return false
  }
}

function extractEditId(url: string) {
  const match = String(url || '').match(/activityListEdit\/([^/?#]+)/)
  return match ? decodeURIComponent(match[1]) : ''
}

async function captureScreenshot(page: Page, reportDir: string, name: string) {
  try {
    const shotDir = path.join(reportDir, 'shots')
    fs.mkdirSync(shotDir, { recursive: true })
    const file = path.join(shotDir, name)
    await page.screenshot({ path: file, fullPage: false, timeout: 10_000 })
    return path.relative(reportDir, file).split(path.sep).join('/')
  } catch {
    return ''
  }
}

async function bootstrapRealMenu(context: BrowserContext, origin: string, token: string) {
  const result = {
    observed: false,
    httpStatus: null as number | null,
    code: null as number | null,
    menuCount: null as number | null,
    source: 'GET /api/auth/menu'
  }

  try {
    const response = await context.request.get(`${origin}/api/auth/menu`, {
      headers: { token, Accept: 'application/json' },
      timeout: 10_000
    })
    result.httpStatus = response.status()
    const json = await response.json().catch(() => null)
    result.code = json?.code ?? null
    const menuData = json?.data
    result.menuCount = Array.isArray(menuData) ? menuData.length : null
    result.observed = response.status() === 200 && json?.code === 0

    if (result.observed) {
      // 仅注入当前 token 对应的真实菜单权限码；不构造 editActivity 或管理员角色。
      await context.addInitScript((menu) => {
        try {
          sessionStorage.setItem('menuList', JSON.stringify(menu))
        } catch {
          /* about:blank 下 sessionStorage 不可用时忽略，后续页面会重新注入 */
        }
      }, menuData)
    }
  } catch (error) {
    return { ...result, error: String((error as Error)?.message || error).slice(0, 300) }
  }

  return result
}

export async function runActivityEditChain(
  context: BrowserContext,
  options: RunActivityChainOptions
): Promise<ActivityChainResult> {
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
    requestFailures.push(`${request.method()} ${request.url()} ${errorText}`.slice(0, 300))
  }
  page.on('console', onConsole)
  page.on('requestfailed', onRequestFailed)

  const result: ActivityChainResult = {
    chainId: 'ActivityList->ActivityListEdit',
    status: 'BLOCKED',
    reasonCode: 'not-executed',
    reasons: [],
    expected: [],
    role: options.role,
    startedAt,
    finishedAt: '',
    durationMs: 0,
    menuBootstrap: {
      observed: false,
      httpStatus: null,
      code: null,
      menuCount: null,
      source: 'GET /api/auth/menu'
    },
    list: {
      observed: false,
      httpStatus: null,
      code: null,
      blocked: false,
      total: null,
      recordCount: 0,
      requestUrl: '/api/activity/queryActivityPage'
    },
    selection: { eligibleCount: 0, statusCounts: {} },
    selected: null,
    permission: { state: 'unknown', buttonCount: null, disabled: null, visible: null },
    navigation: { expectedId: '', actualId: '', idMatch: null, finalUrl: '' },
    detail: {
      observed: false,
      httpStatus: null,
      code: null,
      blocked: false,
      requestUrl: ''
    },
    form: { fields: [], mismatches: [] },
    safety: {
      nonGetRequestCount: 0,
      mutationRequestCount: 0,
      allowedMutationCount: 0,
      blockedMutationCount: 0,
      mutationRequests: []
    },
    blockedRequests: [],
    consoleErrors,
    requestFailures,
    screenshots: { list: '', edit: '' }
  }

  let expectedId = ''

  try {
    result.menuBootstrap = await bootstrapRealMenu(context, options.origin, options.token)

    const listPattern = entryToRegExp('/api/activity/queryActivityPage')
    const listResponsePromise = page.waitForResponse((candidate: Response) => {
      try {
        return candidate.request().method().toUpperCase() === 'POST' &&
          listPattern.test(new URL(candidate.url()).pathname)
      } catch {
        return false
      }
    }, { timeout: queryWaitMs }).catch(() => undefined)

    await page.goto(`${options.origin}/activityList`, {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(30_000, deadlineRemaining(started, timeoutMs))
    })

    const listResponse = await listResponsePromise
    result.navigation.finalUrl = page.url()

    if (isBlockedByGuard(
      options.guard,
      decisionStart,
      (item) => item.method.toUpperCase() === 'POST' && listPattern.test(new URL(item.url).pathname)
    )) {
      result.list.blocked = true
    } else if (listResponse) {
      const listJson = await readJsonResponse(listResponse)
      const pageData = extractActivityPage(listJson)
      result.list = {
        observed: true,
        httpStatus: listResponse.status(),
        code: pageData.code,
        blocked: false,
        total: pageData.total,
        recordCount: pageData.records.length,
        requestUrl: listResponse.url()
      }

      const selection = selectEditableRecord(pageData.records)
      result.selection = {
        eligibleCount: selection.eligible.length,
        statusCounts: selection.statusCounts
      }

      if (selection.selected) {
        expectedId = selection.selected.id
        result.selected = {
          index: selection.selected.index,
          id: selection.selected.id,
          title: selection.selected.title,
          status: selection.selected.status,
          statusLabel: selection.selected.statusLabel
        }

        const rows = page.locator('.el-table__body-wrapper tbody tr')
        await rows.nth(selection.selected.index).waitFor({
          state: 'visible',
          timeout: Math.min(8_000, deadlineRemaining(started, timeoutMs))
        }).catch(() => undefined)
        await page.locator('.el-loading-mask').first().waitFor({
          state: 'hidden',
          timeout: Math.min(8_000, deadlineRemaining(started, timeoutMs))
        }).catch(() => undefined)
      }
    }

    result.screenshots.list = await captureScreenshot(page, options.reportDir, 'activity-list.png')

    const listTerminal = classifyActivityChain({
      menu: result.menuBootstrap,
      list: result.list,
      selection: { recordCount: result.list.recordCount, eligibleCount: result.selection.eligibleCount }
    }, 'list') as { status: ActivityChainResult['status']; reasonCode: string; reasons: string[]; expected: string[] }

    // 列表阶段已能确定 BLOCKED/FAIL 时，不尝试寻找或点击编辑按钮。
    if (listTerminal.status !== 'PASS') {
      result.status = listTerminal.status as ActivityChainResult['status']
      result.reasonCode = listTerminal.reasonCode
      result.reasons = listTerminal.reasons
      result.expected = listTerminal.expected
      return result
    }

    const selectedIndex = result.selected?.index ?? 0
    const row = page.locator('.el-table__body-wrapper tbody tr').nth(selectedIndex)
    const editButton = row.getByRole('button', { name: '编辑', exact: true }).first()
    const buttonCount = await editButton.count().catch(() => 0)
    const visible = buttonCount > 0 ? await editButton.isVisible().catch(() => false) : false
    const disabled = buttonCount > 0 ? await editButton.isDisabled().catch(() => null) : null

    result.permission = {
      state: buttonCount === 0 || !visible ? 'absent' : disabled ? 'disabled' : 'allowed',
      buttonCount,
      disabled,
      visible
    }

    if (result.permission.state !== 'allowed') {
      const verdict = classifyActivityChain({
        menu: result.menuBootstrap,
        list: result.list,
        selection: { recordCount: result.list.recordCount, eligibleCount: result.selection.eligibleCount },
        permission: result.permission,
        navigation: result.navigation,
        detail: result.detail,
        form: result.form,
        safety: { unexpectedMutationCount: 0 }
      })
      result.status = verdict.status as ActivityChainResult['status']
      result.reasonCode = verdict.reasonCode
      result.reasons = verdict.reasons
      result.expected = verdict.expected
      return result
    }

    const detailResponsePromise = page.waitForResponse((candidate: Response) => {
      return candidate.request().method().toUpperCase() === 'GET' &&
        isDetailUrl(candidate.url(), expectedId)
    }, { timeout: queryWaitMs }).catch(() => undefined)

    await editButton.click({ timeout: 10_000 })

    await page.waitForURL(new RegExp(`activityListEdit/${expectedId}(?:[/?#]|$)`), {
      timeout: Math.min(10_000, deadlineRemaining(started, timeoutMs))
    }).catch(() => undefined)

    result.navigation.finalUrl = page.url()
    result.navigation.actualId = extractEditId(page.url())
    result.navigation.expectedId = expectedId
    result.navigation.idMatch = result.navigation.actualId === expectedId

    const detailBlocked = isBlockedByGuard(
      options.guard,
      decisionStart,
      (item) => item.method.toUpperCase() === 'GET' && isDetailUrl(item.url, expectedId)
    )

    const detailResponse = detailBlocked ? undefined : await detailResponsePromise
    if (detailBlocked) {
      result.detail.blocked = true
      result.detail.requestUrl = `${options.origin}/api/activity/queryActivityDetail/${expectedId}`
    } else if (detailResponse) {
      const detailJson = await readJsonResponse(detailResponse)
      result.detail = {
        observed: true,
        httpStatus: detailResponse.status(),
        code: detailJson?.code ?? null,
        blocked: false,
        requestUrl: detailResponse.url()
      }

      const expectedTitle = detailJson?.data?.activityTitle ? String(detailJson.data.activityTitle) : ''
      if (expectedTitle) {
        await page.waitForFunction((title) => {
          const input = document.querySelector<HTMLInputElement>('input[placeholder="请输入活动标题"]')
          return Boolean(input && input.value === title)
        }, expectedTitle, { timeout: 5_000 }).catch(() => undefined)
      } else {
        await page.waitForTimeout(800)
      }

      const actualValues = await page.evaluate((fields) => {
        const values: Record<string, string | null> = {}
        for (const field of fields) {
          const items = Array.from(document.querySelectorAll<HTMLElement>('.el-form-item'))
          const item = items.find((element) => {
            const label = element.querySelector('.el-form-item__label')?.textContent || ''
            return label.replace(/[\s*:：]/g, '').includes(field.label)
          })
          const control = item?.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input')
          values[field.key] = control ? control.value : null
        }
        return values
      }, ACTIVITY_BACKFILL_FIELDS.map(({ key, label }) => ({ key, label })))

      const comparison = compareActivityBackfill(detailJson, actualValues)
      result.form.fields = comparison.fields
      result.form.mismatches = comparison.mismatches
    }

    result.screenshots.edit = await captureScreenshot(page, options.reportDir, 'activity-edit.png')
  } catch (error) {
    result.executionError = `链路执行异常：${String((error as Error)?.message || error).slice(0, 300)}`
    result.reasons.push(result.executionError)
  } finally {
    const decisions = options.guard.decisions.slice(decisionStart)
    result.blockedRequests = decisions
      .filter((item) => item.action === 'block')
      .map((item) => ({ method: item.method, url: item.url, reason: item.reason }))
      .slice(0, 50)

    const mutationRequests = decisions
      .filter((item) => MUTATION_PATTERN.test(new URL(item.url).pathname))
      .map((item) => ({
        method: item.method,
        url: item.url,
        action: item.action,
        reason: item.reason
      }))

    result.safety = {
      nonGetRequestCount: decisions.filter((item) => !['GET', 'HEAD', 'OPTIONS'].includes(item.method.toUpperCase())).length,
      mutationRequestCount: mutationRequests.length,
      allowedMutationCount: mutationRequests.filter((item) => item.action === 'allow').length,
      blockedMutationCount: mutationRequests.filter((item) => item.action === 'block').length,
      mutationRequests: mutationRequests.slice(0, 30)
    }

    await page.off('console', onConsole)
    await page.off('requestfailed', onRequestFailed)
    await Promise.race([
      page.close().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 5_000))
    ])

    result.finishedAt = new Date().toISOString()
    result.durationMs = Date.now() - started

    const verdict = classifyActivityChain({
      menu: result.menuBootstrap,
      list: result.list,
      selection: {
        recordCount: result.list.recordCount,
        eligibleCount: result.selection.eligibleCount
      },
      permission: result.permission,
      navigation: result.navigation,
      detail: result.detail,
      form: result.form,
      safety: { unexpectedMutationCount: result.safety.allowedMutationCount }
    })

    const verdictReasons = [...verdict.reasons]
    if (result.executionError) verdictReasons.push(result.executionError)

    // 异常兜底不得覆盖已经明确的 FAIL/BLOCKED 原因；若裁决仍为 PASS，则异常本身是 FAIL。
    if (result.executionError && verdict.status === 'PASS') {
      result.status = 'FAIL'
      result.reasonCode = 'execution-error'
      result.reasons = verdictReasons
      result.expected = verdict.expected
    } else if (result.reasonCode === 'not-executed' || verdict.status !== 'PASS') {
      result.status = verdict.status as ActivityChainResult['status']
      result.reasonCode = verdict.reasonCode
      result.reasons = verdictReasons.length ? verdictReasons : result.reasons
      result.expected = verdict.expected
    } else {
      result.status = verdict.status as ActivityChainResult['status']
      result.reasonCode = verdict.reasonCode
      result.reasons = verdictReasons
      result.expected = verdict.expected
    }
  }

  return result
}
