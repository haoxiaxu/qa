import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page, Response } from '@playwright/test'
import {
  bootstrapRealMenu,
  captureScreenshot,
  readFormStateByLabels,
  readJsonResponse,
  waitForApiResponse,
  waitForTableSettled
} from './dynamic-chain-kit'
import {
  checkControls,
  checkPageContent,
  classifyFormPage,
  compareFormBackfill,
  matchFieldLabels,
  normalizeFormText,
  renderFormMarkdown
} from '../../scripts/site/lib/wp4c-form.mjs'

type GuardLike = {
  decisions: any[]
  blockedUrls?: Set<string> | string[]
}

type Wp4cRoute = {
  key: string
  routeId: string
  name: string
  path: string
  pathPattern: string
  formMode: 'el-form' | 'custom' | 'dynamic-form' | 'list-form'
  entry: any
  detailApi?: any
  queryKeys?: string[]
  idQueryKeys?: string[]
  pathIdSegment?: string
  fields: Array<{ label: string; required: boolean }>
  controls?: Record<string, number>
  requireSelectOptions?: boolean
  expectedTexts?: string[]
  tables?: number
  buttons?: string[]
  minTextLength?: number
  compare?: any[]
  expectBlocked?: string
}

type Wp4cOptions = {
  origin: string
  role: 'admin' | 'viewer'
  token: string
  guard: GuardLike
  reportDir: string
  timeoutMs: number
  queryWaitMs: number
}

class Wp4cBlocked extends Error {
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

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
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

function rowLocator(page: Page) {
  return page.locator('.el-table__body-wrapper tbody tr')
}

async function waitForRows(page: Page, timeout = 12_000) {
  await rowLocator(page).first().waitFor({ state: 'visible', timeout }).catch(() => undefined)
}

function maskSensitive(text: string) {
  return normalizeFormText(text)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '***@***')
    .replace(/1[3-9]\d{9}/g, '1**********')
    .slice(0, 160)
}

async function clickVisibleByText(page: Page, label: string) {
  const pattern = new RegExp(`^\\s*${label}\\s*$`)
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const button = page.getByRole('button', { name: pattern }).first()
    if ((await button.count().catch(() => 0)) && (await button.isVisible().catch(() => false)) && !(await button.isDisabled().catch(() => true))) {
      await button.click({ timeout: 10_000 })
      return 'button'
    }
    const link = page.locator('.el-link, a, .el-button').filter({ hasText: pattern }).first()
    if ((await link.count().catch(() => 0)) && (await link.isVisible().catch(() => false))) {
      await link.click({ timeout: 10_000 })
      return 'link'
    }
    await page.waitForTimeout(500)
  }
  return ''
}

async function clickRowEdit(page: Page, label: string, maxRows: number, scanPages = 1) {
  const rows = rowLocator(page)
  let checked = 0
  let disabled = 0
  let rowSeen = 0
  for (let pageIndex = 0; pageIndex < Math.max(1, scanPages); pageIndex += 1) {
    await waitForRows(page)
    const count = await rows.count().catch(() => 0)
    if (!count) {
      if (pageIndex === 0) return { clicked: false, reasonCode: 'no-row-data', reasons: ['父级列表没有真实数据行'], rowCount: 0, checked, disabled }
      break
    }
    rowSeen = Math.max(rowSeen, count)
    for (let index = 0; index < Math.min(count, maxRows); index += 1) {
      const row = rows.nth(index)
      if (!(await row.isVisible().catch(() => false))) continue
      checked += 1
      const target = row.getByText(new RegExp(`^\\s*${label}\\s*$`)).first()
      if ((await target.count().catch(() => 0)) && (await target.isVisible().catch(() => false))) {
        const blocked = await target.evaluate((element) => {
          const node = element as HTMLElement
          const html = node.closest('button, .el-button, .el-link, a') as HTMLElement | null
          return Boolean(
            (html as HTMLButtonElement | null)?.disabled
            || node.classList.contains('is-disabled')
            || node.closest('.is-disabled')
            || html?.classList.contains('is-disabled')
            || html?.getAttribute('aria-disabled') === 'true'
          )
        }).catch(() => false)
        if (blocked) {
          disabled += 1
          continue
        }
        const rowText = maskSensitive(await row.innerText().catch(() => ''))
        await target.click({ timeout: 10_000 })
        return { clicked: true, mode: 'text', rowIndex: index, rowCount: count, checked, disabled, rowText }
      }
      const more = row.getByRole('button', { name: /更\s*多/ }).first()
      if ((await more.count().catch(() => 0)) && (await more.isVisible().catch(() => false))) {
        await more.click({ timeout: 5_000 }).catch(() => undefined)
        const item = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item')
          .filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first()
        const visible = await item.waitFor({ state: 'visible', timeout: 1_500 }).then(() => true).catch(() => false)
        if (visible) {
          const rowText = maskSensitive(await row.innerText().catch(() => ''))
          await item.click({ timeout: 10_000 })
          return { clicked: true, mode: 'dropdown', rowIndex: index, rowCount: count, checked, disabled, rowText }
        }
        await page.keyboard.press('Escape').catch(() => undefined)
      }
    }
    const next = page.locator('.el-pagination .btn-next').first()
    if (pageIndex + 1 >= scanPages) break
    if (!(await next.count().catch(() => 0)) || await next.isDisabled().catch(() => true)) break
    await next.click({ timeout: 10_000 }).catch(() => undefined)
    await waitForTableSettled(page)
  }
  return {
    clicked: false,
    reasonCode: disabled ? 'no-editable-record' : 'entry-absent',
    reasons: [disabled ? `检查 ${checked} 行（${rowSeen} 行/页），“${label}”入口全部不可用或不存在` : `检查 ${checked} 行，没有可用的“${label}”入口`],
    rowCount: rowSeen,
    checked,
    disabled
  }
}

function apiPredicate(cfg: Wp4cRoute) {
  return (response: Response) => {
    if (!cfg.detailApi) return false
    const method = response.request().method().toUpperCase()
    if (method !== String(cfg.detailApi.method || 'GET').toUpperCase()) return false
    let pathname = ''
    try {
      pathname = new URL(response.url()).pathname
    } catch {
      return false
    }
    const expected = String(cfg.detailApi.path || '')
    return cfg.detailApi.match === 'prefix' ? pathname.startsWith(expected) : pathname === expected
  }
}

async function readControlCounts(page: Page) {
  return page.evaluate(() => {
    const count = (selector: string) => document.querySelectorAll(selector).length
    return {
      inputs: count('form input:not([type=hidden]), .el-form input:not([type=hidden]), .quick-form-container input:not([type=hidden])'),
      selects: count('.el-form .el-select, .quick-form-container .el-select'),
      dates: count('.el-form .el-date-editor, .quick-form-container .el-date-editor'),
      uploads: count('.el-form .el-upload, .quick-form-container .el-upload'),
      textareas: count('.el-form textarea, .quick-form-container textarea')
    }
  })
}

async function waitForPageReady(page: Page) {
  await page.waitForTimeout(500)
  await page.waitForFunction(() => String(document.body.innerText || '').length > 200, undefined, { timeout: 8_000 }).catch(() => undefined)
  let last = -1
  let stable = 0
  for (let index = 0; index < 14; index += 1) {
    const counts = await readControlCounts(page).catch(() => ({ inputs: 0, selects: 0, dates: 0, uploads: 0, textareas: 0 }))
    const signal = counts.inputs * 3 + counts.selects * 5 + counts.dates * 7 + counts.uploads * 11 + counts.textareas * 2
    if (signal === last) {
      stable += 1
      if (stable >= 2) break
    } else {
      stable = 0
      last = signal
    }
    await page.waitForTimeout(300)
  }
  await page.waitForTimeout(300)
}

async function readFormFacts(page: Page) {
  return page.evaluate(() => {
    const norm = (value: string | null | undefined) => String(value || '').replace(/[\s*:：]/g, '')
    const forms = document.querySelectorAll('form, .el-form, .quick-form')
    const items = Array.from(document.querySelectorAll('.el-form-item'))
    const labels = items
      .map((item) => {
        const label = item.querySelector('.el-form-item__label')
        return {
          text: String(label?.textContent || '').trim(),
          required: item.classList.contains('is-required') || Boolean(label?.classList.contains('is-required'))
        }
      })
      .filter((item) => item.text)
    const bodyText = String(document.body.innerText || '').replace(/\s+/g, ' ').trim()
    const formValuesText = Array.from(document.querySelectorAll('input, textarea'))
      .filter((element) => {
        const input = element as HTMLInputElement
        const type = String(input.type || '').toLowerCase()
        return ['text', 'textarea', 'number', 'tel', 'email', 'search', ''].includes(type)
      })
      .map((element) => String((element as HTMLInputElement).value || '').trim())
      .filter((value) => value && !/^\*+$/.test(value) && value.length < 120)
      .slice(0, 120)
      .join(' ')
    return {
      forms: forms.length,
      labels,
      bodyText,
      formValuesText,
      textLength: bodyText.length,
      tables: document.querySelectorAll('.el-table').length,
      buttons: Array.from(document.querySelectorAll('button')).map((button) => String(button.innerText || '').trim()).filter(Boolean)
    }
  })
}

async function openEntry(page: Page, cfg: Wp4cRoute, options: Wp4cOptions) {
  const entry = cfg.entry || {}
  if (cfg.expectBlocked === 'role-restricted') {
    await gotoWithRetry(page, `${options.origin}${cfg.path}`, Math.min(30_000, options.timeoutMs))
    await page.waitForTimeout(1_200)
    const initialPath = new URL(page.url()).pathname
    if (initialPath === cfg.path) {
      await page.waitForURL((url) => url.pathname !== cfg.path || /^\/login/.test(url.pathname), { timeout: 8_000 }).catch(() => undefined)
    }
    const finalUrl = page.url()
    const finalPath = new URL(finalUrl).pathname
    const body = normalizeFormText(await page.locator('body').innerText().catch(() => ''))
    // 管理员被设计性拦截时页面会 replace 到 /main，并弹一次“当前角色不支持此功能”；
    // 提示是瞬时的，不能只靠文案判断，重定向本身 + 源码权限函数共同作为证据。
    if (finalPath !== cfg.path && !/^\/login/.test(finalPath)) {
      throw new Wp4cBlocked('role-restricted', [
        `admin 打开 ${cfg.path} 后被重定向到 ${finalPath}${/当前角色不支持此功能/.test(body) ? '，页面提示“当前角色不支持此功能”' : ''}`,
        '源码 canAddOutcome() 要求 hasPermission(addOutcome) 且 !whetherAdmin，按设计不对管理员开放；非产品缺陷'
      ], { mode: 'role-check', observed: true, clicked: false, finalUrl, finalPath })
    }
    return { entry: { mode: 'role-check', observed: true, clicked: false, finalUrl } }
  }

  if (entry.mode === 'button') {
    const parentUrl = `${options.origin}${entry.parentPath}`
    await gotoWithRetry(page, parentUrl, Math.min(30_000, options.timeoutMs))
    await waitForTableSettled(page)
    await page.waitForTimeout(500)
    const clickedAs = await clickVisibleByText(page, entry.actionLabel || '新增')
    if (!clickedAs) {
      throw new Wp4cBlocked('entry-absent', [`父级 ${entry.parentPath} 没有可点击的“${entry.actionLabel || '新增'}”按钮`], {
        mode: 'button', observed: true, clicked: false, parentPath: entry.parentPath
      })
    }
    await page.waitForTimeout(900)
    return {
      entry: {
        mode: 'button', observed: true, clicked: true, clickedAs,
        parentPath: entry.parentPath, actionLabel: entry.actionLabel || '新增'
      }
    }
  }

  if (entry.mode === 'row') {
    await gotoWithRetry(page, `${options.origin}${entry.parentPath}`, Math.min(30_000, options.timeoutMs))
    await waitForTableSettled(page)
    await waitForRows(page)
    const opened = await clickRowEdit(page, entry.actionLabel || '编辑', Number(entry.maxRows || 10), Number(entry.scanPages || 1))
    if (!opened.clicked) {
      throw new Wp4cBlocked(opened.reasonCode || 'entry-absent', opened.reasons || ['没有可用的编辑入口'], {
        ...opened, mode: 'row', observed: true, clicked: false, parentPath: entry.parentPath
      })
    }
    await page.waitForTimeout(900)
    return { entry: { ...opened, mode: 'row', observed: true, parentPath: entry.parentPath } }
  }

  await gotoWithRetry(page, `${options.origin}${cfg.path}`, Math.min(30_000, options.timeoutMs))
  return {
    entry: {
      mode: 'direct', observed: true, clicked: false, reason: entry.reason || '直接打开，无父级入口'
    }
  }
}

async function captureDetail(response: Response | undefined, cfg: Wp4cRoute, guard: GuardLike, decisionStart: number) {
  const base = {
    observed: false,
    method: cfg.detailApi?.method || '',
    path: cfg.detailApi?.path || '',
    url: '',
    httpStatus: null as number | null,
    code: null as number | null,
    msg: '',
    requestBody: null as any,
    data: null as any,
    id: '',
    idMatch: true,
    idReasons: [] as string[]
  }
  if (!response) {
    const blocked = guard.decisions.slice(decisionStart).find((decision) => {
      if (decision.action !== 'block') return false
      if (String(decision.method || '').toUpperCase() !== String(cfg.detailApi?.method || 'GET').toUpperCase()) return false
      try {
        const pathname = new URL(decision.url).pathname
        return cfg.detailApi?.match === 'prefix'
          ? pathname.startsWith(String(cfg.detailApi?.path || ''))
          : pathname === String(cfg.detailApi?.path || '')
      } catch {
        return false
      }
    })
    if (blocked) return { ...base, blocked: true, blockedUrl: blocked.url }
    return base
  }
  const json = await readJsonResponse(response)
  let requestBody: any = null
  try {
    requestBody = response.request().postDataJSON()
  } catch {
    requestBody = null
  }
  return {
    ...base,
    observed: true,
    url: response.url(),
    httpStatus: response.status(),
    code: json?.code ?? null,
    msg: json?.msg || '',
    requestBody,
    data: json?.data ?? null
  }
}

function detailRequestId(cfg: Wp4cRoute, detail: any, navId: string) {
  if (cfg.detailApi?.idSource === 'body') {
    const key = cfg.detailApi.idField || 'id'
    return normalizeFormText(detail.requestBody?.[key])
  }
  if (cfg.detailApi?.idSource === 'url') {
    try {
      const url = new URL(detail.url)
      const segments = url.pathname.split('/').filter(Boolean)
      const last = segments[segments.length - 1] || ''
      if (/^[A-Za-z0-9_-]{2,}$/.test(last) && last !== String(cfg.detailApi.path).split('/').filter(Boolean).pop()) return last
      return url.searchParams.get('id') || navId
    } catch {
      return navId
    }
  }
  return navId
}

function navigationId(cfg: Wp4cRoute, finalUrl: string) {
  try {
    const url = new URL(finalUrl)
    for (const key of cfg.idQueryKeys || cfg.queryKeys || ['id']) {
      if (url.searchParams.get(key)) return url.searchParams.get(key) || ''
    }
    if (cfg.pathIdSegment) {
      const segments = url.pathname.split('/').filter(Boolean)
      const index = segments.indexOf(cfg.pathIdSegment)
      if (index >= 0) return segments[index + 1] || ''
      const last = segments[segments.length - 1] || ''
      if (/^\d{3,}$/.test(last)) return last
    }
    const last = url.pathname.split('/').filter(Boolean).pop() || ''
    return /^\d{3,}$/.test(last) ? last : ''
  } catch {
    return ''
  }
}

async function checkSelectOptions(page: Page, cfg: Wp4cRoute, guard: GuardLike, decisionStart: number) {
  if (!cfg.requireSelectOptions) return { required: false, attempted: false, checked: 0, loaded: false, optionCount: 0 }
  const selects = page.locator('.el-form .el-select, .quick-form .el-select')
  const total = await selects.count().catch(() => 0)
  let checked = 0
  let loaded = false
  let optionCount = 0
  for (let index = 0; index < Math.min(total, 3); index += 1) {
    const select = selects.nth(index)
    if (!(await select.isVisible().catch(() => false))) continue
    await select.click({ timeout: 5_000 }).catch(() => undefined)
    await page.waitForTimeout(700)
    const options = page.locator('.el-select-dropdown:visible .el-select-dropdown__item')
    const count = await options.count().catch(() => 0)
    checked += 1
    if (count > 0) {
      loaded = true
      optionCount = count
      await page.keyboard.press('Escape').catch(() => undefined)
      break
    }
    await page.keyboard.press('Escape').catch(() => undefined)
    await page.waitForTimeout(150)
  }
  const blocked = guard.decisions.slice(decisionStart).filter((decision) => {
    if (decision.action !== 'block') return false
    try {
      return /\/api\//.test(new URL(decision.url).pathname)
    } catch {
      return false
    }
  })
  return {
    required: true,
    attempted: checked > 0,
    checked,
    loaded,
    optionCount,
    blocked: blocked.length > 0,
    blockedUrls: blocked.slice(0, 5).map((decision) => decision.url)
  }
}

function summarizeSafety(guard: GuardLike, decisionStart: number) {
  const decisions = guard.decisions.slice(decisionStart)
  const writeRequests = decisions.filter((decision) => {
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
  return {
    nonGetRequestCount: decisions.filter((decision) => !['GET', 'HEAD', 'OPTIONS'].includes(String(decision.method || '').toUpperCase())).length,
    writeCount: writeRequests.length,
    allowedWriteCount: writeRequests.filter((item) => item.action === 'allow').length,
    blockedWriteCount: writeRequests.filter((item) => item.action === 'block').length,
    writeRequests
  }
}

export type Wp4cResult = {
  key: string
  routeId: string
  name: string
  path: string
  formMode: string
  status: string
  reasonCode: string
  reasons: string[]
  startedAt: string
  durationMs: number
  entry: any
  open: any
  labels: any
  controls: any
  selectOptions: any
  detail: any
  backfill: any
  content: any
  jsErrors: string[]
  consoleErrors: string[]
  safety: any
  screenshots: string[]
  executionError?: string
  menuBootstrap?: any
}

export async function runWp4cForm(context: BrowserContext, cfg: Wp4cRoute, options: Wp4cOptions): Promise<Wp4cResult> {
  const started = Date.now()
  const page = await context.newPage()
  const shots: string[] = []
  const jsErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', (error) => jsErrors.push(String((error as Error)?.message || error).slice(0, 200)))
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text()
      if (!/Failed to load resource|ERR_BLOCKED_BY_CLIENT/.test(text)) consoleErrors.push(text.slice(0, 200))
    }
  })

  const result: Wp4cResult = {
    key: cfg.key,
    routeId: cfg.routeId,
    name: cfg.name,
    path: cfg.path,
    formMode: cfg.formMode || 'el-form',
    status: 'FAIL',
    reasonCode: 'not-run',
    reasons: [],
    startedAt: new Date(started).toISOString(),
    durationMs: 0,
    entry: {},
    open: {},
    labels: {},
    controls: {},
    selectOptions: {},
    detail: {},
    backfill: {},
    content: {},
    jsErrors,
    consoleErrors,
    safety: {},
    screenshots: shots
  }

  try {
    const decisionStart = options.guard.decisions.length
    result.menuBootstrap = await bootstrapRealMenu(context, options.origin, options.token)
    if (result.menuBootstrap.outcome !== 'success') {
      throw new Wp4cBlocked('menu-bootstrap-failed', [`菜单初始化未成功：${result.menuBootstrap.outcome}`])
    }

    const detailPromise = cfg.detailApi
      ? waitForApiResponse(page, apiPredicate(cfg), options.queryWaitMs + 12_000)
      : Promise.resolve(undefined)

    const opened = await openEntry(page, cfg, options)
    result.entry = opened.entry

    await waitForPageReady(page)

    const finalUrl = page.url()
    const url = new URL(finalUrl)
    const pathname = url.pathname
    const pathMatched = cfg.pathPattern.endsWith('/')
      ? pathname.startsWith(cfg.pathPattern)
      : pathname === cfg.pathPattern
    const loginRedirect = /^\/login/.test(pathname)
    const facts = await readFormFacts(page)
    result.open = {
      finalUrl,
      pathname,
      pathMatched,
      loginRedirect,
      textLength: facts.textLength,
      formPresent: facts.forms > 0,
      ok: pathMatched && !loginRedirect && facts.textLength >= 60,
      reasons: [
        ...(pathMatched ? [] : [`最终路径 ${pathname} 不符合 ${cfg.pathPattern}`]),
        ...(loginRedirect ? ['页面被重定向到登录页'] : []),
        ...(facts.textLength >= 60 ? [] : [`页面正文仅 ${facts.textLength} 字`])
      ]
    }

    if (cfg.formMode === 'el-form' || cfg.formMode === 'dynamic-form') {
      result.labels = matchFieldLabels(cfg.fields, facts.labels)
      const actualControls = await readControlCounts(page)
      const controlCheck = checkControls(cfg.controls || {}, actualControls)
      result.controls = { expected: cfg.controls || {}, actual: actualControls, failures: controlCheck.failures }
      if (cfg.formMode === 'el-form') {
        result.selectOptions = await checkSelectOptions(page, cfg, options.guard, decisionStart)
      }
    } else {
      result.content = checkPageContent(cfg, facts)
    }

    if (cfg.detailApi) {
      const response = await detailPromise
      const detail = await captureDetail(response, cfg, options.guard, decisionStart)
      const navId = navigationId(cfg, finalUrl)
      const requestId = detailRequestId(cfg, detail, navId)
      detail.id = requestId
      if (detail.observed && requestId && navId && requestId !== navId) {
        detail.idMatch = false
        detail.idReasons = [`详情请求 ID ${requestId} 与 URL ID ${navId} 不一致`]
      }
      result.detail = detail

      if (detail.observed && detail.code === 0 && detail.data) {
        const compareFields = cfg.compare || []
        const values = compareFields.length
          ? (await readFormStateByLabels(page, compareFields.map((field: any) => ({ key: field.label, label: field.label })))).values
          : {}
        result.backfill = compareFormBackfill(detail.data, values, compareFields, `${facts.bodyText} ${facts.formValuesText}`)
      }
    }

    result.safety = summarizeSafety(options.guard, decisionStart)
    shots.push(await captureScreenshot(page, options.reportDir, `${cfg.key}.png`))

    const verdict: any = classifyFormPage(cfg, {
      menuBootstrap: result.menuBootstrap,
      open: result.open,
      labels: result.labels,
      controls: result.controls,
      selectOptions: result.selectOptions,
      detail: result.detail,
      backfill: result.backfill,
      content: result.content,
      jsErrors,
      safety: result.safety
    })
    result.status = verdict.status
    result.reasonCode = verdict.reasonCode
    result.reasons = verdict.reasons || []
  } catch (error) {
    if (error instanceof Wp4cBlocked) {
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
  fs.writeFileSync(path.join(options.reportDir, 'chain.md'), renderFormMarkdown(result))
  return result
}