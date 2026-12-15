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
import { classifyWp3, renderWp3Markdown } from '../../scripts/site/lib/wp3-chain.mjs'

type Wp3Profile = {
  key: string
  routeId: string
  name: string
  parentRoute: string
  navigationPattern: RegExp
  apiPattern: RegExp
  apiMethod: string
  requiredTexts: string[]
  mode: 'card' | 'row' | 'search-row' | 'profit-track'
  action?: string
  keyField?: string
  requireQuery?: string[]
  requireSubTableRows?: boolean
}

type GuardLike = {
  decisions: any[]
  blockedUrls?: Set<string> | string[]
}

type Wp3Options = {
  origin: string
  role: 'admin' | 'viewer'
  token: string
  guard: GuardLike
  reportDir: string
  timeoutMs: number
  queryWaitMs: number
}

export type Wp3Result = {
  key: string
  routeId: string
  name: string
  parentRoute: string
  status: string
  reasonCode: string
  reasons: string[]
  startedAt: string
  durationMs: number
  entry: any
  navigation: any
  response: any
  page: any
  safety: any
  blocked?: { reasonCode: string; reasons: string[] } | null
  executionError?: string
  screenshots: string[]
  menuBootstrap?: any
}

class Wp3Blocked extends Error {
  code: string
  reasons: string[]
  constructor(code: string, reasons: string[]) {
    super(reasons.join('；'))
    this.code = code
    this.reasons = reasons
  }
}

const READ_POST_PATHS = [
  '/api/sys/analytics/',
  '/api/sys/specialarea/page',
  '/api/sys/product/productInfoPage',
  '/api/sys/innovation/onTheJobInnovationPage',
  '/api/businessOpportunity/queryBusinessOpportunityPage',
  '/api/businessOpportunity/outcomeList',
  '/api/outcome/outcomeList',
  '/api/outcome/page',
  '/api/outcome/manage/page',
  '/api/outcome/recommend',
  '/api/flow/design/page',
  '/api/sys/application/page',
  '/api/sys/user/userList',
  '/api/sys/market/evaluation/page',
  '/api/sys/market/recommend',
  '/api/sys/market/outcome/search',
  '/api/sys/market/question/page',
  '/api/sys/market/deptRank'
]

function isWp3WritePath(pathname: string, method: string) {
  const verb = String(method || '').toUpperCase()
  if (['GET', 'HEAD', 'OPTIONS'].includes(verb)) return false
  return !READ_POST_PATHS.some((prefix) => pathname.startsWith(prefix))
}

function lastPathId(url: string) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean)
    return parts.length ? decodeURIComponent(parts[parts.length - 1]) : ''
  } catch {
    return ''
  }
}

function responseId(url: string, pattern: RegExp) {
  const match = String(url || '').match(pattern)
  return match ? lastPathId(match[0]) : ''
}

function waitForWp3Api(page: Page, profile: Wp3Profile, timeoutMs: number) {
  return waitForApiResponse(page, (candidate: Response) => {
    return candidate.request().method().toUpperCase() === profile.apiMethod
      && profile.apiPattern.test(candidate.url())
  }, timeoutMs)
}

async function waitForUrl(page: Page, pattern: RegExp, timeoutMs: number) {
  return page.waitForURL((url) => pattern.test(String(url)), { timeout: timeoutMs })
    .then(() => true)
    .catch(() => false)
}

async function captureResponse(response?: Response, profile?: Wp3Profile) {
  if (!response) {
    return { observed: false, httpStatus: null, code: null, url: '', keyValue: null }
  }
  const json = await readJsonResponse(response)
  return {
    observed: true,
    httpStatus: response.status(),
    code: json?.code ?? null,
    url: response.url(),
    keyValue: profile?.keyField ? getByPath(json?.data, profile.keyField) : null
  }
}

function getByPath(value: any, pathValue?: string) {
  if (!pathValue) return null
  let current = value
  for (const part of String(pathValue).match(/\[(\d+)\]|[^.]+/g) || []) {
    if (!current) return null
    if (part.startsWith('[')) {
      current = current[Number(part.slice(1, -1))]
    } else {
      current = current[part]
    }
  }
  return current
}

async function readPageEvidence(page: Page, profile: Wp3Profile, reportDir: string, shotName: string) {
  const body = await page.locator('body').innerText().catch(() => '')
  const controlValues = await page.locator('input, textarea').evaluateAll((elements) =>
    elements.map((element) => String((element as HTMLInputElement | HTMLTextAreaElement).value || '')).join(' ')
  ).catch(() => '')
  const requiredTexts = (profile.requiredTexts || []).map((text) => ({
    text,
    present: body.includes(text)
  }))
  const failedChecks: string[] = []
  const url = new URL(page.url())
  for (const queryKey of profile.requireQuery || []) {
    if (!url.searchParams.get(queryKey)) failedChecks.push(`URL 缺少 query 参数 ${queryKey}`)
  }
  const subTableRows = await page.locator('.el-table__body-wrapper tbody tr').count().catch(() => 0)
  const screenshot = await captureScreenshot(page, reportDir, shotName)
  return {
    title: await page.title().catch(() => ''),
    url: page.url(),
    requiredTexts,
    failedChecks,
    subTableRows,
    bodyText: body.replace(/\s+/g, ' ').slice(0, 1500),
    controlValues: controlValues.replace(/\s+/g, ' ').slice(0, 1500),
    screenshot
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
      if (attempt < 2) await page.waitForTimeout(1_000)
    }
  }
  throw lastError
}

async function waitForRowData(page: Page, timeout = 10_000) {
  await page.locator('.el-table__body-wrapper tbody tr').first()
    .waitFor({ state: 'visible', timeout })
    .catch(() => undefined)
}

async function openRow(page: Page, actionName: string) {
  const row = page.locator('.el-table__body-wrapper tbody tr').first()
  const rowCount = await page.locator('.el-table__body-wrapper tbody tr').count().catch(() => 0)
  if (!rowCount) throw new Wp3Blocked('no-row-data', ['父级列表没有可操作的真实数据行'])
  const direct = row.getByRole('button', { name: actionName, exact: true }).first()
  if (await direct.count().catch(() => 0) && await direct.isVisible().catch(() => false)) {
    const disabled = await direct.isDisabled().catch(() => false)
    if (disabled) throw new Wp3Blocked('entry-disabled', [`首行“${actionName}”按钮不可用`])
    await direct.click({ timeout: 10_000 })
    return { mode: 'direct', rowCount }
  }

  const more = row.getByRole('button', { name: /更\s*多/ }).first()
  if (!(await more.count().catch(() => 0)) || !(await more.isVisible().catch(() => false))) {
    throw new Wp3Blocked('entry-absent', [`首行没有“${actionName}”或“更多”入口`])
  }
  await more.click({ timeout: 10_000 })
  const item = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item')
    .filter({ hasText: new RegExp(`^\\s*${actionName}\\s*$`) }).first()
  if (!(await item.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true).catch(() => false))) {
    throw new Wp3Blocked('entry-absent', [`“更多”菜单中没有“${actionName}”`])
  }
  await item.click({ timeout: 10_000 })
  return { mode: 'dropdown', rowCount }
}

async function runRowStage(page: Page, profile: Wp3Profile, options: Wp3Options) {
  const entryStart = Date.now()
  await gotoWithRetry(page, `${options.origin}${profile.parentRoute}`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await waitForRowData(page)
  await page.waitForTimeout(400)

  const rowCount = await page.locator('.el-table__body-wrapper tbody tr').count().catch(() => 0)
  const entry = {
    attempted: true,
    observed: rowCount > 0,
    url: page.url(),
    rowCount,
    cardCount: null,
    search: null,
    durationMs: Date.now() - entryStart
  }
  if (!rowCount) throw new Wp3Blocked('no-row-data', ['父级列表没有可操作的真实数据行'])

  const apiPromise = waitForWp3Api(page, profile, options.queryWaitMs + 8_000)
  const navPromise = waitForUrl(page, profile.navigationPattern, 15_000)
  const opened = await openRow(page, profile.action || '详情')
  const navMatched = await navPromise
  const response = await apiPromise
  await waitForTableSettled(page)
  await page.waitForTimeout(500)

  return { entry: { ...entry, openMode: opened.mode }, navMatched, response }
}

async function runCardStage(page: Page, profile: Wp3Profile, options: Wp3Options, click: () => Promise<void>) {
  const entryStart = Date.now()
  await gotoWithRetry(page, `${options.origin}${profile.parentRoute}`, Math.min(30_000, options.timeoutMs))
  await page.waitForTimeout(1_200)
  const body = await page.locator('body').innerText().catch(() => '')
  const cardCount = await page.locator('.el-card, .area-card, .outcome-card, [class*="card"]').count().catch(() => 0)
  const entry = {
    attempted: true,
    observed: body.length > 100,
    url: page.url(),
    rowCount: 0,
    cardCount,
    search: null,
    durationMs: Date.now() - entryStart
  }
  const apiPromise = waitForWp3Api(page, profile, options.queryWaitMs + 8_000)
  const navPromise = waitForUrl(page, profile.navigationPattern, 15_000)
  await click()
  const navMatched = await navPromise
  const response = await apiPromise
  await page.waitForTimeout(800)
  return { entry, navMatched, response }
}

async function runAchievementFair(page: Page, profile: Wp3Profile, options: Wp3Options) {
  return runCardStage(page, profile, options, async () => {
    const target = page.getByText('【0525】测试成果集市1', { exact: true }).first()
    const visible = await target.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    if (!visible) {
      throw new Wp3Blocked('fair-banner-absent', ['成果集市首页没有可点击的轮播成果标题'])
    }
    await target.click({ timeout: 10_000 })
  })
}

async function runSpecialArea(page: Page, profile: Wp3Profile, options: Wp3Options) {
  return runCardStage(page, profile, options, async () => {
    const target = page.getByText('中国移动紫金（江苏）创新研究院（全称）专区', { exact: true }).first()
    const visible = await target.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false)
    if (!visible) {
      throw new Wp3Blocked('area-card-absent', ['专区首页没有可点击的专区卡片'])
    }
    await target.click({ timeout: 10_000 })
  })
}

async function runBusinessFinish(page: Page, profile: Wp3Profile, options: Wp3Options) {
  const entryStart = Date.now()
  await gotoWithRetry(page, `${options.origin}${profile.parentRoute}`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await waitForRowData(page)

  const searchItem = page.locator('.el-form-item').filter({ hasText: '转化编号' }).first()
  if (!(await searchItem.count().catch(() => 0))) {
    throw new Wp3Blocked('search-field-absent', ['商机列表没有“转化编号”查询条件'])
  }
  await searchItem.locator('input').fill('KCSJ20260831001')
  const searchResponse = waitForApiResponse(page, (candidate) => {
    return candidate.request().method().toUpperCase() === 'POST'
      && candidate.url().includes('/api/businessOpportunity/queryBusinessOpportunityPage')
  }, options.queryWaitMs + 5_000)
  await page.getByRole('button', { name: /查\s*询/ }).first().click()
  await searchResponse
  await waitForTableSettled(page)

  const rowCount = await page.locator('.el-table__body-wrapper tbody tr').count().catch(() => 0)
  const row = page.locator('.el-table__body-wrapper tbody tr').filter({ hasText: 'KCSJ20260831001' }).first()
  const rowVisible = await row.count().catch(() => 0)
  const entry = {
    attempted: true,
    observed: Boolean(rowVisible),
    url: page.url(),
    rowCount,
    cardCount: null,
    search: '转化编号=KCSJ20260831001',
    durationMs: Date.now() - entryStart
  }
  if (!rowVisible) {
    throw new Wp3Blocked('eligible-opportunity-absent', ['未搜索到可结项商机 KCSJ20260831001'])
  }

  const apiPromise = waitForWp3Api(page, profile, options.queryWaitMs + 8_000)
  const navPromise = waitForUrl(page, profile.navigationPattern, 15_000)

  const more = row.getByRole('button', { name: /更\s*多/ }).first()
  if (!(await more.count().catch(() => 0)) || !(await more.isVisible().catch(() => false))) {
    throw new Wp3Blocked('entry-absent', ['可结项商机行没有“更多”入口'])
  }
  await more.click({ timeout: 10_000 })
  const finishItem = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item')
    .filter({ hasText: /^\s*结项\s*$/ }).first()
  if (!(await finishItem.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true).catch(() => false))) {
    throw new Wp3Blocked('entry-absent', ['“更多”菜单中没有“结项”'])
  }
  await finishItem.click({ timeout: 10_000 })

  const navMatched = await navPromise
  const response = await apiPromise
  await page.waitForTimeout(800)
  return { entry: { ...entry, openMode: 'dropdown' }, navMatched, response }
}

async function runFlowTrack(page: Page, profile: Wp3Profile, options: Wp3Options) {
  const entryStart = Date.now()
  await gotoWithRetry(page, `${options.origin}${profile.parentRoute}`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await waitForRowData(page)
  const appRows = await page.locator('.el-table__body-wrapper tbody tr').count().catch(() => 0)
  if (!appRows) throw new Wp3Blocked('no-application-record', ['我的应用没有可操作的成果应用记录'])

  await page.locator('.el-table__body-wrapper tbody tr').first()
    .getByRole('button', { name: '效益维护', exact: true }).click()
  await page.waitForTimeout(1_200)

  const tabs = ['经济效益', '市场效益', '其他效益']
  let trackButtons = 0
  for (const tab of tabs) {
    await page.getByRole('tab', { name: new RegExp(tab) }).click().catch(() => undefined)
    await page.waitForTimeout(500)
    trackButtons += await page.getByRole('button', { name: '跟踪', exact: true }).count().catch(() => 0)
  }

  const entry = {
    attempted: true,
    observed: trackButtons > 0,
    url: page.url(),
    rowCount: trackButtons,
    cardCount: null,
    search: null,
    durationMs: Date.now() - entryStart
  }
  if (!trackButtons) {
    throw new Wp3Blocked('no-benefit-record', [
      '当前账号首个应用的“经济效益/市场效益/其他效益”三个页签均无效益记录，无法从真实入口进入流程跟踪'
    ])
  }

  const apiPromise = waitForWp3Api(page, profile, options.queryWaitMs + 8_000)
  const navPromise = waitForUrl(page, profile.navigationPattern, 15_000)
  await page.getByRole('button', { name: '跟踪', exact: true }).first().click()
  const navMatched = await navPromise
  const response = await apiPromise
  await page.waitForTimeout(800)
  return { entry: { ...entry, openMode: 'row-button' }, navMatched, response }
}

function buildIdEvidence(profile: Wp3Profile, pageUrl: string, responseUrl: string) {
  const actualId = lastPathId(pageUrl)
  const expectedId = responseId(responseUrl, profile.apiPattern)
  if (profile.key === 'specialArea') {
    return { actualId, expectedId: actualId, idMatch: Boolean(actualId) }
  }
  if (profile.key === 'flowTrack') {
    const queryRecordId = new URL(pageUrl).searchParams.get('recordId') || ''
    return {
      actualId: queryRecordId,
      expectedId: expectedId || queryRecordId,
      idMatch: Boolean(queryRecordId) && (!expectedId || expectedId === queryRecordId)
    }
  }
  return {
    actualId,
    expectedId,
    idMatch: Boolean(actualId) && (!expectedId || actualId === expectedId)
  }
}

export async function runWp3Chain(
  context: BrowserContext,
  profile: Wp3Profile,
  options: Wp3Options
): Promise<Wp3Result> {
  const started = Date.now()
  const result: Wp3Result = {
    key: profile.key,
    routeId: profile.routeId,
    name: profile.name,
    parentRoute: profile.parentRoute,
    status: 'FAIL',
    reasonCode: 'not-run',
    reasons: [],
    startedAt: new Date(started).toISOString(),
    durationMs: 0,
    entry: { attempted: false, observed: false, url: '', rowCount: 0, cardCount: null, search: null },
    navigation: { attempted: false, patternMatched: false, actualId: '', expectedId: '', idMatch: null, finalUrl: '' },
    response: { observed: false, httpStatus: null, code: null, url: '' },
    page: { title: '', url: '', requiredTexts: [], failedChecks: [], subTableRows: 0, bodyText: '', screenshot: '' },
    safety: { writeCount: 0, nonGetRequestCount: 0, allowedWriteCount: 0, blockedWriteCount: 0, writeRequests: [] },
    blocked: null,
    screenshots: []
  }
  const page = await context.newPage()
  const decisionStart = options.guard.decisions.length

  try {
    result.menuBootstrap = await bootstrapRealMenu(context, options.origin, options.token)
    const stage = profile.mode === 'search-row'
      ? await runBusinessFinish(page, profile, options)
      : profile.mode === 'profit-track'
        ? await runFlowTrack(page, profile, options)
        : profile.mode === 'card'
          ? profile.key === 'achievementFair'
            ? await runAchievementFair(page, profile, options)
            : await runSpecialArea(page, profile, options)
          : await runRowStage(page, profile, options)

    result.entry = stage.entry
    const finalUrl = page.url()
    const response = await captureResponse(stage.response, profile)
    const ids = buildIdEvidence(profile, finalUrl, response.url)
    result.navigation = {
      attempted: true,
      patternMatched: stage.navMatched && profile.navigationPattern.test(finalUrl),
      actualId: ids.actualId,
      expectedId: ids.expectedId,
      idMatch: ids.idMatch,
      finalUrl
    }
    result.response = response
    result.page = await readPageEvidence(page, profile, options.reportDir, `${profile.key}-detail.png`)
    result.page.keyValue = response.keyValue
      ? {
          field: profile.keyField,
          value: String(response.keyValue),
          present: `${result.page.bodyText} ${result.page.controlValues || ''}`.includes(
            String(response.keyValue).replace(/\s+/g, ' ').trim()
          )
        }
      : null
    result.screenshots = [result.page.screenshot].filter(Boolean)

    const summary = summarizeWriteDecisions(options.guard as any, decisionStart, isWp3WritePath)
    result.safety = summary

    const verdict: any = classifyWp3(profile, {
      entry: result.entry,
      navigation: result.navigation,
      response: result.response,
      page: result.page,
      safety: result.safety
    })
    result.status = verdict.status
    result.reasonCode = verdict.reasonCode
    result.reasons = verdict.reasons || []
  } catch (error) {
    if (error instanceof Wp3Blocked) {
      result.blocked = { reasonCode: error.code, reasons: error.reasons }
      result.status = 'BLOCKED'
      result.reasonCode = error.code
      result.reasons = error.reasons
      result.entry.observed = false
      result.page = await readPageEvidence(page, profile, options.reportDir, `${profile.key}-blocked.png`).catch(() => result.page)
      result.screenshots = [result.page.screenshot].filter(Boolean)
    } else {
      const message = String((error as Error)?.message || error)
      result.executionError = message.slice(0, 300)
      const verdict: any = classifyWp3(profile, { executionError: result.executionError })
      result.status = verdict.status
      result.reasonCode = verdict.reasonCode
      result.reasons = verdict.reasons || []
      result.screenshots = [await captureScreenshot(page, options.reportDir, `${profile.key}-error.png`)].filter(Boolean)
    }
    result.safety = summarizeWriteDecisions(options.guard as any, decisionStart, isWp3WritePath)
  } finally {
    result.durationMs = Date.now() - started
    result.screenshots = Array.from(new Set(result.screenshots))
    fs.mkdirSync(options.reportDir, { recursive: true })
    fs.writeFileSync(path.join(options.reportDir, 'chain.json'), `${JSON.stringify(result, null, 2)}\n`)
    fs.writeFileSync(path.join(options.reportDir, 'chain.md'), renderWp3Markdown(result))
    await page.close().catch(() => undefined)
  }

  return result
}