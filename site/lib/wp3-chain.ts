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
  classifyWp3,
  isWp3BusinessWritePath,
  renderWp3Markdown,
  selectBusinessFinishRecord,
  validateFlowTrackRecord,
  validateIdEvidence
} from '../../scripts/site/lib/wp3-chain.mjs'
import { extractRecordPage } from '../../scripts/site/lib/chain-kit.mjs'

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
  keyFieldsByType?: Record<string, string>
  requireQuery?: string[]
  requireSubTableRows?: boolean
  requestIdSource?: 'url' | 'body' | 'none'
  fixturesKey?: string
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

type Wp3Fixtures = {
  businessFinish?: { opportunityCodes?: string[] }
  flowTrack?: {
    applicationScanPages?: number
    maxApplications?: number
    benefitTabs?: string[]
  }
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

function loadFixtures(): Wp3Fixtures {
  const file = path.resolve('config/site/wp3-fixtures.json')
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

function waitForWp3Api(page: Page, profile: Wp3Profile, timeoutMs: number, bodyIncludes?: string) {
  return waitForApiResponse(page, (candidate: Response) => {
    if (candidate.request().method().toUpperCase() !== profile.apiMethod) return false
    if (!profile.apiPattern.test(candidate.url())) return false
    if (!bodyIncludes) return true
    const raw = candidate.request().postData() || ''
    return raw.includes(bodyIncludes) || decodeURIComponent(raw).includes(bodyIncludes)
  }, timeoutMs)
}

async function waitForUrl(page: Page, pattern: RegExp, timeoutMs: number) {
  return page.waitForURL((url) => pattern.test(String(url)), { timeout: timeoutMs })
    .then(() => true)
    .catch(() => false)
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

async function captureResponse(response?: Response, keyField?: string) {
  if (!response) {
    return {
      observed: false,
      httpStatus: null,
      code: null,
      url: '',
      requestBody: null,
      data: null,
      records: [],
      total: null,
      keyValue: null
    }
  }
  const json = await readJsonResponse(response)
  let requestBody: any = null
  try {
    requestBody = response.request().postDataJSON()
  } catch {
    requestBody = null
  }
  const pageData = extractRecordPage(json, {})
  return {
    observed: true,
    httpStatus: response.status(),
    code: json?.code ?? null,
    url: response.url(),
    requestBody,
    data: json?.data ?? null,
    records: pageData.records || [],
    total: pageData.total ?? null,
    keyValue: keyField ? getByPath(json?.data, keyField) : null
  }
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
  let url: URL | null = null
  try {
    url = new URL(page.url())
  } catch {
    url = null
  }
  for (const queryKey of profile.requireQuery || []) {
    if (!url?.searchParams.get(queryKey)) failedChecks.push(`URL 缺少 query 参数 ${queryKey}`)
  }
  const subTableRows = await page.locator('.el-table__body-wrapper tbody tr').count().catch(() => 0)
  const screenshot = await captureScreenshot(page, reportDir, shotName)
  return {
    title: await page.title().catch(() => ''),
    url: page.url(),
    requiredTexts,
    failedChecks,
    subTableRows,
    bodyText: body.replace(/\s+/g, ' ').slice(0, 3000),
    controlValues: controlValues.replace(/\s+/g, ' ').slice(0, 3000),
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

function rowLocator(page: Page) {
  return page.locator('.el-table__body-wrapper tbody tr')
}

/**
 * 在真实数据行中寻找可用的只读入口：
 * 1. 不固定第一行；
 * 2. 跳过禁用按钮；
 * 3. 支持“更多”下拉。
 */
async function openActionRow(page: Page, actionNames: string[], maxRows = 10) {
  const rows = rowLocator(page)
  const rowCount = await rows.count().catch(() => 0)
  if (!rowCount) throw new Wp3Blocked('no-row-data', ['父级列表没有可操作的真实数据行'])

  let disabledCount = 0
  let checked = 0
  const limit = Math.min(rowCount, maxRows)
  for (let index = 0; index < limit; index += 1) {
    const row = rows.nth(index)
    if (!(await row.isVisible().catch(() => false))) continue
    checked += 1

    for (const actionName of actionNames) {
      const direct = row.getByRole('button', { name: actionName, exact: true }).first()
      if ((await direct.count().catch(() => 0)) && (await direct.isVisible().catch(() => false))) {
        if (await direct.isDisabled().catch(() => false)) {
          disabledCount += 1
          continue
        }
        await direct.click({ timeout: 10_000 })
        return { mode: 'direct', action: actionName, rowIndex: index, rowCount, checked, disabledCount }
      }
    }

    const more = row.getByRole('button', { name: /更\s*多/ }).first()
    if ((await more.count().catch(() => 0)) && (await more.isVisible().catch(() => false))) {
      await more.click({ timeout: 10_000 })
      let matched = false
      for (const actionName of actionNames) {
        const item = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item')
          .filter({ hasText: new RegExp(`^\\s*${actionName}\\s*$`) }).first()
        if (await item.waitFor({ state: 'visible', timeout: 1_500 }).then(() => true).catch(() => false)) {
          if (await item.locator('button').first().isDisabled().catch(() => false)) {
            disabledCount += 1
            matched = true
            break
          }
          await item.click({ timeout: 10_000 })
          return { mode: 'dropdown', action: actionName, rowIndex: index, rowCount, checked, disabledCount }
        }
      }
      if (!matched) await page.keyboard.press('Escape').catch(() => undefined)
      else await page.keyboard.press('Escape').catch(() => undefined)
    }
  }

  const reasonCode = disabledCount > 0 ? 'entry-disabled' : 'entry-absent'
  const reason = disabledCount > 0
    ? `检查 ${checked} 行，${actionNames.join('/')} 按钮均不可用`
    : `检查 ${checked} 行，没有 ${actionNames.join('/')} 入口`
  throw new Wp3Blocked(reasonCode, [reason])
}

async function runRowStage(page: Page, profile: Wp3Profile, options: Wp3Options) {
  const entryStart = Date.now()
  await gotoWithRetry(page, `${options.origin}${profile.parentRoute}`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await waitForRowData(page)
  await page.waitForTimeout(400)

  const rowCount = await rowLocator(page).count().catch(() => 0)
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
  const opened = await openActionRow(page, [profile.action || '详情', '查看'])
  const navMatched = await navPromise
  const response = await apiPromise
  await waitForTableSettled(page)
  await page.waitForTimeout(500)

  return { entry: { ...entry, ...opened, openMode: opened.mode }, navMatched, response }
}

async function runCardStage(page: Page, profile: Wp3Profile, options: Wp3Options, click: () => Promise<void>) {
  const entryStart = Date.now()
  await gotoWithRetry(page, `${options.origin}${profile.parentRoute}`, Math.min(30_000, options.timeoutMs))
  await page.waitForFunction(() => document.body.innerText.trim().length > 100, undefined, { timeout: 15_000 })
    .catch(() => undefined)
  const body = await page.locator('body').innerText().catch(() => '')
  const cardCount = await page.locator('.el-card, .area-card, .outcome-card, [class*="card"]').count().catch(() => 0)
  const entry = {
    attempted: true,
    observed: body.trim().length > 100,
    url: page.url(),
    rowCount: 0,
    cardCount,
    search: null,
    durationMs: Date.now() - entryStart
  }
  const apiPromise = waitForWp3Api(page, profile, options.queryWaitMs + 8_000)
  const navPromise = waitForUrl(page, profile.navigationPattern, 15_000)
  await click()
  entry.observed = true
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
  const fixtures = loadFixtures()
  const codes = (fixtures.businessFinish?.opportunityCodes || []).map(String).filter(Boolean)
  if (!codes.length) {
    throw new Wp3Blocked('fixture-missing', ['config/site/wp3-fixtures.json 未配置 businessFinish.opportunityCodes'])
  }

  const entryStart = Date.now()
  await gotoWithRetry(page, `${options.origin}${profile.parentRoute}`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await waitForRowData(page)

  const searchItem = page.locator('.el-form-item').filter({ hasText: '转化编号' }).first()
  if (!(await searchItem.count().catch(() => 0))) {
    throw new Wp3Blocked('search-field-absent', ['商机列表没有“转化编号”查询条件'])
  }

  const checked: any[] = []
  let selected: any = null
  let selectedCode = ''
  for (const code of codes) {
    await searchItem.locator('input').fill(code)
    const searchResponse = waitForApiResponse(page, (candidate) => {
      if (candidate.request().method().toUpperCase() !== 'POST') return false
      if (!candidate.url().includes('/api/businessOpportunity/queryBusinessOpportunityPage')) return false
      const raw = candidate.request().postData() || ''
      return raw.includes(code) || decodeURIComponent(raw).includes(code)
    }, options.queryWaitMs + 5_000)
    await page.getByRole('button', { name: /查\s*询/ }).first().click()
    const response = await searchResponse
    if (!response) {
      checked.push({ opportunityCode: code, error: '未观察到查询响应' })
      continue
    }
    const json = await readJsonResponse(response)
    const pageData = extractRecordPage(json, {})
    const selection = selectBusinessFinishRecord(pageData.records || [], [code])
    checked.push({ ...(selection.checked[0] || {}), opportunityCode: code })
    if (selection.record) {
      selected = selection.record
      selectedCode = code
      break
    }
  }

  if (!selected) {
    throw new Wp3Blocked('no-project-completable-opportunity', [
      `配置的商机编号均未满足 canProjectCompletion=true：${JSON.stringify(checked)}`
    ])
  }

  await waitForTableSettled(page)
  const rowCount = await rowLocator(page).count().catch(() => 0)
  const row = rowLocator(page).filter({ hasText: selectedCode }).first()
  const rowVisible = await row.count().catch(() => 0)
  const entry = {
    attempted: true,
    observed: Boolean(rowVisible),
    url: page.url(),
    rowCount,
    cardCount: null,
    search: `转化编号=${selectedCode}`,
    eligibility: {
      opportunityCode: selectedCode,
      canProjectCompletion: selected.canProjectCompletion === true,
      opportunityStatus: selected.opportunityStatus
    },
    durationMs: Date.now() - entryStart
  }
  if (!rowVisible) {
    throw new Wp3Blocked('eligible-opportunity-absent', [`接口确认 ${selectedCode} 可结项，但列表未渲染该行`])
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

async function scanApplications(page: Page, options: Wp3Options, maxPages: number) {
  await gotoWithRetry(page, `${options.origin}/myapplication`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await waitForRowData(page)

  return page.evaluate(async (input: { maxPages: number }) => {
    const token = sessionStorage.getItem('token') || ''
    const headers: Record<string, string> = { 'Content-Type': 'application/json', token }
    const applications: any[] = []
    const pages: any[] = []
    const seen = new Set<string>()
    let total = 0
    const pageSize = 50
    for (let pageNo = 1; pageNo <= input.maxPages; pageNo += 1) {
      const response = await fetch('/api/sys/application/page', {
        method: 'POST',
        headers,
        body: JSON.stringify({ pageNumber: pageNo, pageSize })
      })
      const json = await response.json()
      const data = json?.data || {}
      const records = data.records || data.rows || []
      total = Number(data.total || records.length)
      let added = 0
      for (const item of records) {
        const id = String(item?.id || '')
        if (!id || seen.has(id)) continue
        seen.add(id)
        applications.push({
          id,
          outcomeCode: String(item?.outcomeCode || item?.achievementNumber || ''),
          outcomeName: String(item?.outcomeName || '')
        })
        added += 1
      }
      pages.push({ pageNo, records: records.length, added })
      if (!records.length || applications.length >= total || records.length < pageSize) break
    }
    return { applications, pages, total, pageSize }
  }, { maxPages })
}

async function screenBenefits(page: Page, applications: Array<{ id: string; outcomeCode: string }>) {
  return page.evaluate(async (input: { applications: Array<{ id: string; outcomeCode: string }> }) => {
    const token = sessionStorage.getItem('token') || ''
    const headers: Record<string, string> = { 'Content-Type': 'application/json', token }
    const output: any[] = []
    for (const application of input.applications) {
      try {
        const benefitResponse = await fetch(`/api/sys/application/benefit/list?applicationId=${application.id}`, { headers })
        const benefitJson = await benefitResponse.json()
        const data = benefitJson?.data || {}
        const counts = {
          externalRevenue: (data.sysExternalRevenues || []).length,
          costReduction: (data.sysCostReductions || []).length,
          market: (data.sysMarketBenefitList || data.sysMarketBenefits || []).length,
          other: (data.sysOtherBenefits || []).length
        }
        output.push({
          id: application.id,
          code: application.outcomeCode,
          counts,
          total: Object.values(counts).reduce((sum: number, value: any) => sum + Number(value || 0), 0),
          error: ''
        })
      } catch {
        output.push({ id: application.id, code: application.outcomeCode, counts: null, total: 0, error: 'benefit-api-failed' })
      }
    }
    return output
  }, { applications })
}

async function runFlowTrack(page: Page, profile: Wp3Profile, options: Wp3Options) {
  const fixtures = loadFixtures().flowTrack || {}
  const maxPages = Number(process.env.WP3_FLOWTRACK_MAX_PAGES || fixtures.applicationScanPages || 10)
  const maxApplications = Number(process.env.WP3_FLOWTRACK_MAX_APPS || fixtures.maxApplications || 60)
  const tabs = fixtures.benefitTabs || ['经济效益', '市场效益', '其他效益']
  const entryStart = Date.now()

  const scan = await scanApplications(page, options, maxPages)
  console.log(`[wp3-flowtrack] scanned apps=${scan.applications.length} pages=${scan.pages.length}`)
  if (!scan.applications.length) {
    throw new Wp3Blocked('no-application-record', ['我的应用没有可操作的成果应用记录'])
  }

  let checkedCandidates = 0
  let checkedTabs = 0
  let trackButtons = 0
  const tabStats: any[] = []

  const screened = await screenBenefits(page, scan.applications as Array<{ id: string; outcomeCode: string }>)
  const benefitRecordCount = screened.reduce((sum, item) => sum + Number(item.total || 0), 0)
  const candidates = screened.filter((item) => Number(item.total || 0) > 0)
  const screenErrors = screened.filter((item) => item.error).length
  console.log(`[wp3-flowtrack] screened=${screened.length} records=${benefitRecordCount} candidates=${candidates.length} errors=${screenErrors}`)

  if (!candidates.length) {
    throw new Wp3Blocked('no-benefit-record', [
      `已扫描 ${scan.applications.length} 条应用、${scan.pages.length} 页、${screened.length} 条效益接口，0 条效益记录（经济效益/市场效益/其他效益）`
      + (screenErrors ? `；${screenErrors} 条接口失败` : '')
    ])
  }

  for (const candidate of candidates.slice(0, maxApplications)) {
    checkedCandidates += 1
    console.log(`[wp3-flowtrack] candidate ${checkedCandidates}/${Math.min(candidates.length, maxApplications)} ${candidate.code} records=${candidate.total}`)
    await gotoWithRetry(page, `${options.origin}${profile.parentRoute}`, Math.min(30_000, options.timeoutMs))
    await waitForTableSettled(page)
    await waitForRowData(page)

    const searchField = page.locator('.el-form-item').filter({ hasText: '成果编号' }).first()
    if (!(await searchField.count().catch(() => 0))) {
      throw new Wp3Blocked('search-field-absent', ['我的应用没有“成果编号”查询条件'])
    }
    await searchField.locator('input').fill(candidate.code)
    const searchResponse = waitForWp3Api(
      page,
      { apiMethod: 'POST', apiPattern: /\/api\/sys\/application\/page/ } as Wp3Profile,
      options.queryWaitMs + 5_000,
      candidate.code
    )
    await page.getByRole('button', { name: /查\s*询/ }).first().click()
    const search = await searchResponse
    console.log(`[wp3-flowtrack] search ${candidate.code} observed=${Boolean(search)}`)
    if (!search) continue
    await waitForTableSettled(page)

    const row = rowLocator(page).filter({ hasText: candidate.code }).first()
    if (!(await row.count().catch(() => 0)) || !(await row.isVisible().catch(() => false))) continue
    const maintain = row.getByRole('button', { name: '效益维护', exact: true }).first()
    if (!(await maintain.count().catch(() => 0)) || !(await maintain.isVisible().catch(() => false))) continue
    if (await maintain.isDisabled().catch(() => false)) continue

    const benefitResponse = waitForApiResponse(page, (response) => {
      return response.request().method().toUpperCase() === 'GET'
        && response.url().includes('/api/sys/application/benefit/list')
    }, options.queryWaitMs + 5_000)
    await maintain.click({ timeout: 10_000 })
    const benefit = await benefitResponse
    console.log(`[wp3-flowtrack] benefit ${candidate.code} observed=${Boolean(benefit)}`)
    await waitForUrl(page, /\/profitMaintenance/i, 10_000)
    const openedId = new URL(page.url()).searchParams.get('id') || ''
    if (candidate.id && openedId !== candidate.id) {
      console.log(`[wp3-flowtrack] candidate ${candidate.id} opened ${openedId || '-'} (duplicate code, skip)`)
      continue
    }
    await waitForTableSettled(page)
    await page.waitForTimeout(500)

    const counts = candidate.counts || {}
    const tabCounts: Record<string, number> = {
      经济效益: Number(counts.externalRevenue || 0) + Number(counts.costReduction || 0),
      市场效益: Number(counts.market || 0),
      其他效益: Number(counts.other || 0)
    }
    const orderedTabs = [...tabs].sort((left, right) => (tabCounts[right] || 0) - (tabCounts[left] || 0))

    for (const tab of orderedTabs) {
      const tabLocator = page.getByRole('tab', { name: new RegExp(tab) }).first()
      if (!(await tabLocator.count().catch(() => 0))) continue
      await tabLocator.click().catch(() => undefined)
      await page.waitForTimeout(400)
      checkedTabs += 1

      const buttons = page.getByRole('button', { name: /^\s*流程跟踪\s*$/ })
      const count = await buttons.count().catch(() => 0)
      let enabledIndex = -1
      for (let index = 0; index < count; index += 1) {
        if (!(await buttons.nth(index).isVisible().catch(() => false))) continue
        if (!(await buttons.nth(index).isDisabled().catch(() => false))) {
          enabledIndex = index
          break
        }
      }
      trackButtons += count
      tabStats.push({
        applicationId: candidate.id,
        outcomeCode: candidate.code,
        tab,
        apiRecords: tabCounts[tab] || 0,
        buttons: count,
        enabledIndex
      })
      console.log(`[wp3-flowtrack] tab ${candidate.code} ${tab} api=${tabCounts[tab] || 0} buttons=${count} enabled=${enabledIndex}`)
      if (enabledIndex >= 0) {
        const apiPromise = waitForWp3Api(page, profile, options.queryWaitMs + 8_000)
        const navPromise = waitForUrl(page, profile.navigationPattern, 15_000)
        await buttons.nth(enabledIndex).click({ timeout: 10_000 })
        const navMatched = await navPromise
        const response = await apiPromise
        await page.waitForTimeout(800)
        const type = new URL(page.url()).searchParams.get('type') || ''
        const keyField = profile.keyFieldsByType?.[type] || profile.keyField
        const entry = {
          attempted: true,
          observed: true,
          url: `${options.origin}${profile.parentRoute}`,
          rowCount: scan.applications.length,
          cardCount: null,
          search: `成果编号=${candidate.code}`,
          scannedApplications: scan.applications.length,
          pagesScanned: scan.pages.length,
          benefitCandidatesChecked: checkedCandidates,
          screenedRecords: benefitRecordCount,
          trackButtons,
          benefitType: type,
          tabStats,
          durationMs: Date.now() - entryStart
        }
        return { entry: { ...entry, openMode: 'row-button' }, navMatched, response, keyField }
      }
    }
  }

  throw new Wp3Blocked('no-benefit-record', [
    `已扫描 ${scan.applications.length} 条应用、${scan.pages.length} 页，发现 ${candidates.length} 条有数据的应用，但均无可用“流程跟踪”按钮（检查 ${checkedCandidates} 条应用 / ${checkedTabs} 个页签）`
  ])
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
    response: { observed: false, httpStatus: null, code: null, url: '', requestBody: null, records: [] },
    page: { title: '', url: '', requiredTexts: [], failedChecks: [], subTableRows: 0, bodyText: '', screenshot: '' },
    safety: { writeCount: 0, nonGetRequestCount: 0, allowedWriteCount: 0, blockedWriteCount: 0, writeRequests: [] },
    blocked: null,
    screenshots: []
  }
  const page = await context.newPage()
  const decisionStart = options.guard.decisions.length

  try {
    result.menuBootstrap = await bootstrapRealMenu(context, options.origin, options.token)
    if (result.menuBootstrap?.outcome !== 'success') {
      throw new Wp3Blocked('menu-bootstrap-failed', [
        `菜单初始化未成功：${result.menuBootstrap?.outcome || 'unknown'}${result.menuBootstrap?.reason ? `（${result.menuBootstrap.reason}）` : ''}`
      ])
    }

    const stage: any = profile.mode === 'search-row'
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
    const response = await captureResponse(stage.response, stage.keyField || profile.keyField)
    const ids = validateIdEvidence(
      { ...profile, keyField: stage.keyField || profile.keyField },
      { pageUrl: finalUrl, responseUrl: response.url, requestBody: response.requestBody }
    )
    result.navigation = {
      attempted: true,
      patternMatched: stage.navMatched && profile.navigationPattern.test(finalUrl),
      source: ids.source,
      actualId: ids.actualId,
      expectedId: ids.expectedId,
      idMatch: ids.idMatch,
      reason: ids.reason,
      finalUrl
    }
    if (profile.key === 'flowTrack') {
      const flowIds = validateFlowTrackRecord(ids.actualId, response.requestBody)
      result.navigation.idMatch = flowIds.idMatch
      result.navigation.reason = flowIds.reason
    }
    result.response = response
    result.page = await readPageEvidence(page, profile, options.reportDir, `${profile.key}-detail.png`)
    result.page.keyValue = response.keyValue
      ? {
          field: stage.keyField || profile.keyField,
          value: String(response.keyValue),
          present: `${result.page.bodyText} ${result.page.controlValues || ''}`.includes(
            String(response.keyValue).replace(/\s+/g, ' ').trim()
          )
        }
      : null
    result.screenshots = [result.page.screenshot].filter(Boolean)

    const summary = summarizeWriteDecisions(options.guard as any, decisionStart, isWp3BusinessWritePath)
    result.safety = summary

    const verdict: any = classifyWp3(profile, {
      menu: result.menuBootstrap,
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
      result.status = error.code === 'menu-bootstrap-failed' ? 'BLOCKED' : 'BLOCKED'
      result.reasonCode = error.code
      result.reasons = error.reasons
      result.entry.observed = false
      result.page = await readPageEvidence(page, profile, options.reportDir, `${profile.key}-blocked.png`).catch(() => result.page)
      result.screenshots = [result.page.screenshot].filter(Boolean)
    } else {
      const message = String((error as Error)?.message || error)
      result.executionError = message.slice(0, 300)
      const verdict: any = classifyWp3(profile, {
        menu: result.menuBootstrap,
        executionError: result.executionError
      })
      result.status = verdict.status
      result.reasonCode = verdict.reasonCode
      result.reasons = verdict.reasons || []
      result.screenshots = [await captureScreenshot(page, options.reportDir, `${profile.key}-error.png`)].filter(Boolean)
    }
    result.safety = summarizeWriteDecisions(options.guard as any, decisionStart, isWp3BusinessWritePath)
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