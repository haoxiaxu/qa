import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page, Response } from '@playwright/test'
import {
  bootstrapRealMenu,
  captureScreenshot,
  readJsonResponse,
  waitForApiResponse,
  waitForTableSettled
} from './dynamic-chain-kit'
import {
  classifyDetailPage,
  compareAttachments,
  comparePageFields,
  extractAttachments,
  getByPath,
  normalizeDetailText,
  renderDetailMarkdown
} from '../../scripts/site/lib/wp4b-detail.mjs'

type GuardLike = {
  decisions: any[]
  blockedUrls?: Set<string> | string[]
}

type Wp4bRoute = {
  key: string
  routeId: string
  name: string
  path: string
  pathPattern: string
  entry: any
  detailApi: any
  queryKeys: string[]
  idQueryKeys?: string[]
  fields: any[]
  fieldProfile?: string
  attachments: any
  tabs: string[]
  tables?: any[]
  projectTable?: boolean
}

type Wp4bOptions = {
  origin: string
  role: 'admin' | 'viewer'
  token: string
  guard: GuardLike
  reportDir: string
  timeoutMs: number
  queryWaitMs: number
}

type Prior = {
  kind: string
  key: string
  runDir: string
  status: string
  finalUrl: string
  data: any
  title: string
  chain: any
}

class Wp4bBlocked extends Error {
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

const QA_ROOT = process.cwd()
const PRIOR_BASES: Record<string, string> = {
  basic: path.join(QA_ROOT, 'reports/site/basic-chain'),
  patent: path.join(QA_ROOT, 'reports/site/patent-chain'),
  wp3: path.join(QA_ROOT, 'reports/site/wp3-chain'),
  wp4a: path.join(QA_ROOT, 'reports/site/wp4a-list')
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function readJson(file: string) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function latestRunDirs(kind: string) {
  const base = PRIOR_BASES[kind]
  if (!base || !fs.existsSync(base)) return []
  return fs.readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(base, entry.name))
    .sort((left, right) => path.basename(right).localeCompare(path.basename(left)))
}

function loadPrior(kind: string, key: string): Prior | null {
  for (const runDir of latestRunDirs(kind)) {
    const chainFile = kind === 'patent'
      ? path.join(runDir, 'chain.json')
      : path.join(runDir, key, 'chain.json')
    if (!fs.existsSync(chainFile)) continue
    const chain = readJson(chainFile)
    if (!chain) continue
    const data = kind === 'basic' || kind === 'patent'
      ? chain.detail?.response?.data
      : chain.response?.data
    const title = kind === 'wp3'
      ? normalizeDetailText(chain.response?.keyValue || pickTitle(data))
      : normalizeDetailText(pickTitle(data))
    return {
      kind,
      key,
      runDir,
      status: String(chain.status || ''),
      finalUrl: String(chain.detail?.navigation?.finalUrl || chain.navigation?.finalUrl || ''),
      data,
      title,
      chain
    }
  }
  return null
}

const TITLE_KEYS = [
  'thesisName', 'patentName', 'standardName', 'softwareName', 'awardName', 'threeFirstName',
  'projectName', 'achievementName', 'resultName', 'productName', 'outcomeName', 'newsTitle',
  'docTitle', 'activityTitle', 'questionName', 'applyNo', 'name', 'title'
]

function pickTitle(data: any): string {
  const queue = [data]
  const seen = new Set<any>()
  while (queue.length) {
    const current = queue.shift()
    if (!current || typeof current !== 'object' || seen.has(current)) continue
    seen.add(current)
    for (const key of TITLE_KEYS) {
      const value = current[key]
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    for (const value of Object.values(current)) {
      if (value && typeof value === 'object') queue.push(value)
    }
  }
  return ''
}

function priorTitleFromWp4a(key: string, chain: any): string {
  const rows: string[] = chain?.table?.rowTexts || []
  const first = rows[0] || ''
  if (!first) return ''
  if (key === 'tabletManage' || key === 'messageManage' || key === 'informationManage') {
    return first.split(/\s{2,}|\s+/)[0]
  }
  return first.split(/\s{2,}|\s+/)[0]
}

function priorTitleFor(cfg: Wp4bRoute): string {
  const priorCfg = cfg.entry?.prior
  if (!priorCfg) return ''
  if (priorCfg.kind === 'wp4a') {
    const prior = loadPrior('wp4a', priorCfg.key)
    if (!prior) return ''
    return priorTitleFromWp4a(priorCfg.key, prior.chain)
  }
  const prior = loadPrior(priorCfg.kind, priorCfg.key)
  return prior?.title || ''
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

function rowLocator(page: Page) {
  return page.locator('.el-table__body-wrapper tbody tr')
}

async function waitForRows(page: Page, timeout = 12_000) {
  await rowLocator(page).first().waitFor({ state: 'visible', timeout }).catch(() => undefined)
}

function queryOf(page: Page) {
  try {
    return new URL(page.url()).searchParams
  } catch {
    return new URLSearchParams()
  }
}

async function fillSearch(page: Page, label: string, value: string) {
  if (!value) return { attempted: false, filled: false, value: '' }
  const candidates = [
    page.getByPlaceholder(new RegExp(label)).first(),
    page.locator('.el-form-item').filter({
      has: page.locator(`.el-form-item__label:text-is("${label}")`)
    }).locator('input').first(),
    page.locator('input[placeholder*="标题"], input[placeholder*="名称"], input[placeholder*="编号"]').first()
  ]
  for (const input of candidates) {
    if (!(await input.count().catch(() => 0))) continue
    if (!(await input.isVisible().catch(() => false))) continue
    await input.fill(value).catch(() => undefined)
    await input.press('Enter').catch(() => undefined)
    await page.waitForTimeout(300)
    const button = page.getByRole('button', { name: /^查询$|^搜索$/ }).first()
    if (await button.count().catch(() => 0)) await button.click({ timeout: 5_000 }).catch(() => undefined)
    await waitForTableSettled(page)
    return { attempted: true, filled: true, value }
  }
  return { attempted: true, filled: false, value }
}

async function clickDropdownAction(page: Page, row: any, actionName: string) {
  const more = row.getByRole('button', { name: /更\s*多/ }).first()
  if (!(await more.count().catch(() => 0))) return false
  await more.click({ timeout: 5_000 }).catch(() => undefined)
  const item = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item')
    .filter({ hasText: new RegExp(`^\\s*${actionName}\\s*$`) }).first()
  const visible = await item.waitFor({ state: 'visible', timeout: 1_500 }).then(() => true).catch(() => false)
  if (!visible) {
    await page.keyboard.press('Escape').catch(() => undefined)
    return false
  }
  if (await item.isDisabled().catch(() => false) || /is-disabled/.test(await item.getAttribute('class').catch(() => '') || '')) {
    await page.keyboard.press('Escape').catch(() => undefined)
    return false
  }
  await item.click({ timeout: 5_000 })
  return true
}

async function clickRowAction(page: Page, actionLabels: string[], rowTitleMode: boolean, maxRows = 10, rowTitleSelector = '') {
  const rows = rowLocator(page)
  const count = await rows.count().catch(() => 0)
  if (!count) return { clicked: false, reasonCode: 'no-row-data', reasons: ['父级列表没有真实数据行'], rowCount: 0 }

  let checked = 0
  let disabled = 0
  for (let index = 0; index < Math.min(count, maxRows); index += 1) {
    const row = rows.nth(index)
    if (!(await row.isVisible().catch(() => false))) continue
    checked += 1

    for (const action of actionLabels) {
      const button = row.getByRole('button', { name: new RegExp(`^\\s*${action}\\s*$`) }).first()
      if ((await button.count().catch(() => 0)) && (await button.isVisible().catch(() => false))) {
        if (await button.isDisabled().catch(() => false)) {
          disabled += 1
          continue
        }
        await button.click({ timeout: 10_000 })
        return { clicked: true, mode: 'button', action, rowIndex: index, rowCount: count, checked, disabled }
      }
      const text = row.getByText(new RegExp(`^\\s*${action}\\s*$`)).first()
      if ((await text.count().catch(() => 0)) && (await text.isVisible().catch(() => false))) {
        await text.click({ timeout: 10_000 })
        return { clicked: true, mode: 'text', action, rowIndex: index, rowCount: count, checked, disabled }
      }
    }

    if (actionLabels.some((action) => /效益详情|详情|查看/.test(action))) {
      if (await clickDropdownAction(page, row, actionLabels[0])) {
        return { clicked: true, mode: 'dropdown', action: actionLabels[0], rowIndex: index, rowCount: count, checked, disabled }
      }
    }

    if (rowTitleMode) {
      const cell = row.locator('td').first()
      const configured = rowTitleSelector ? row.locator(rowTitleSelector).first() : null
      const target = configured && await configured.count().catch(() => 0)
        ? configured
        : cell.locator('a, .el-link, [class*="title"], span').first()
      const fallback = (await target.count().catch(() => 0)) ? target : cell
      await fallback.click({ timeout: 10_000 })
      return { clicked: true, mode: 'row-title', action: 'title', rowIndex: index, rowCount: count, checked, disabled }
    }
  }

  return {
    clicked: false,
    reasonCode: disabled ? 'entry-disabled' : 'entry-absent',
    reasons: [`检查 ${checked} 行，没有可用的 ${actionLabels.join('/') || '标题'} 入口`],
    rowCount: count
  }
}

async function captureApi(response: Response | undefined, cfg: Wp4bRoute) {
  if (!response) {
    return {
      observed: false,
      httpStatus: null,
      code: null,
      url: '',
      path: '',
      method: cfg.detailApi?.method || '',
      requestBody: null,
      data: null,
      id: '',
      idMatch: true,
      idReasons: [] as string[]
    }
  }
  const json = await readJsonResponse(response)
  let requestBody: any = null
  try {
    requestBody = response.request().postDataJSON()
  } catch {
    requestBody = null
  }
  return {
    observed: true,
    httpStatus: response.status(),
    code: json?.code ?? null,
    msg: json?.msg || '',
    url: response.url(),
    path: new URL(response.url()).pathname,
    method: response.request().method().toUpperCase(),
    requestBody,
    data: json?.data ?? null,
    id: '',
    idMatch: true,
    idReasons: [] as string[]
  }
}

function apiPredicate(cfg: Wp4bRoute) {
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

function requestId(cfg: Wp4bRoute, api: any, navId: string) {
  if (!cfg.detailApi || cfg.detailApi.idSource === 'none') return ''
  if (cfg.detailApi.idSource === 'url') return api.id || navId
  if (cfg.detailApi.idSource === 'body') {
    return normalizeDetailText(getByPath(api.requestBody, cfg.detailApi.idField || 'id'))
  }
  const keys = cfg.detailApi.idKeys || cfg.idQueryKeys || ['id']
  for (const key of keys) {
    const value = normalizeDetailText(getByPath(api.requestBody, key))
    if (value) return value
  }
  return navId
}

async function openInherited(page: Page, cfg: Wp4bRoute) {
  const priorCfg = cfg.entry.prior
  const prior = loadPrior(priorCfg.kind, priorCfg.key)
  if (!prior) throw new Wp4bBlocked('prior-run-missing', [`未找到 ${priorCfg.kind}/${priorCfg.key} 的既有业务链`])
  if (prior.status !== 'PASS') throw new Wp4bBlocked('prior-not-pass', [`既有业务链状态为 ${prior.status}`])
  if (!prior.finalUrl) throw new Wp4bBlocked('prior-url-missing', ['既有业务链缺少 finalUrl'])
  return {
    prior,
    entry: {
      mode: 'inherited',
      observed: true,
      clicked: true,
      parentPath: cfg.entry.parentPath || '',
      prior: {
        kind: prior.kind,
        key: prior.key,
        runDir: path.relative(QA_ROOT, prior.runDir).split(path.sep).join('/'),
        status: prior.status,
        finalUrl: prior.finalUrl
      },
      rowCount: null,
      title: prior.title
    }
  }
}

async function openPriority(page: Page, cfg: Wp4bRoute, options: Wp4bOptions) {
  if (cfg.entry.mode === 'nested-project') return openProjectInputs(page, cfg, options)
  if (cfg.entry.mode === 'direct-no-entry') return openNoParentEntry(page, cfg, options)

  const parentUrl = `${options.origin}${cfg.entry.parentPath}`
  await gotoWithRetry(page, parentUrl, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)

  if (cfg.entry.mode === 'card') {
    const card = page.locator(cfg.entry.selector).first()
    const visible = await card.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false)
    if (!visible) throw new Wp4bBlocked('no-card-data', [`父级 ${cfg.entry.parentPath} 没有可点击卡片`])
    const before = page.url()
    const apiPromise = cfg.detailApi ? waitForApiResponse(page, apiPredicate(cfg), options.queryWaitMs + 8_000) : Promise.resolve(undefined)
    await card.click({ timeout: 10_000 })
    await page.waitForTimeout(600)
    const changed = page.url() !== before
    await waitForTableSettled(page)
    return {
      entry: {
        mode: 'card',
        observed: true,
        clicked: true,
        parentPath: cfg.entry.parentPath,
        cardText: normalizeDetailText(await card.innerText().catch(() => '')).slice(0, 200),
        title: normalizeDetailText(await card.innerText().catch(() => '')).slice(0, 120),
        urlChanged: changed
      },
      apiPromise
    }
  }

  await waitForRows(page)
  const priorTitle = priorTitleFor(cfg)
  const search = cfg.entry.search
    ? await fillSearch(page, cfg.entry.search.label || '标题', priorTitle)
    : { attempted: false, filled: false, value: '' }
  const rowCount = await rowLocator(page).count().catch(() => 0)
  if (!rowCount) throw new Wp4bBlocked('no-row-data', [`父级 ${cfg.entry.parentPath} 没有真实数据行`])

  const before = page.url()
  const apiPromise = cfg.detailApi ? waitForApiResponse(page, apiPredicate(cfg), options.queryWaitMs + 10_000) : Promise.resolve(undefined)
  let opened: any = { clicked: false }
  const scanPages = Math.max(1, Number(cfg.entry.scanPages || 1))
  for (let pageIndex = 0; pageIndex < scanPages; pageIndex += 1) {
    opened = await clickRowAction(
      page,
      cfg.entry.actionLabel ? [cfg.entry.actionLabel] : [],
      cfg.entry.mode === 'row-title',
      cfg.entry.maxRows || 10,
      cfg.entry.titleSelector || ''
    )
    if (opened.clicked) break
    if (pageIndex + 1 >= scanPages) break
    const next = page.locator('.el-pagination .btn-next').first()
    if (!(await next.count().catch(() => 0)) || await next.isDisabled().catch(() => true)) break
    await next.click({ timeout: 10_000 }).catch(() => undefined)
    await waitForTableSettled(page)
    await waitForRows(page)
  }
  await page.waitForTimeout(700)
  const changed = page.url() !== before
  if (!opened.clicked) {
    throw new Wp4bBlocked(opened.reasonCode || 'entry-absent', opened.reasons || ['父级入口不可用'])
  }
  await waitForTableSettled(page)
  return {
    entry: {
      ...opened,
      mode: cfg.entry.mode,
      observed: true,
      clicked: true,
      parentPath: cfg.entry.parentPath,
      search,
      rowCount,
      urlChanged: changed,
      title: priorTitle
    },
    apiPromise
  }
}

async function openNoParentEntry(page: Page, cfg: Wp4bRoute, options: Wp4bOptions) {
  // NoticeDetail 路由存在但源码没有 push 入口：先借 messageManage 的真实记录取 id，
  // 再直接打开 /noticeDetail，保留“无父级入口”的 BLOCKED 语义和字段证据。
  const parentUrl = `${options.origin}/messageManage`
  await gotoWithRetry(page, parentUrl, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await waitForRows(page)
  const priorTitle = priorTitleFor(cfg)
  const search = await fillSearch(page, '文档标题', priorTitle)
  const opened = await clickRowAction(page, [], true, 5, '.docTitle')
  await page.waitForTimeout(800)
  if (!opened.clicked) throw new Wp4bBlocked('no-parent-entry', ['messageManage 没有可打开的真实记录，无法取得详情 id'])
  const helpUrl = new URL(page.url())
  const id = helpUrl.searchParams.get('id') || ''
  if (!id) throw new Wp4bBlocked('no-parent-entry', ['messageManage 详情 URL 未携带 id'])
  const target = `${options.origin}/noticeDetail?id=${encodeURIComponent(id)}`
  const apiPromise = waitForApiResponse(page, apiPredicate(cfg), options.queryWaitMs + 8_000)
  await gotoWithRetry(page, target, Math.min(30_000, options.timeoutMs))
  await page.waitForTimeout(500)
  return {
    entry: {
      mode: 'direct-no-entry',
      observed: true,
      clicked: false,
      reasonCode: 'no-parent-entry',
      reasons: ['源码中 /noticeDetail 没有真实 push 入口，使用 messageManage 真实记录 id 直接打开以保留字段证据'],
      parentPath: '/messageManage',
      search,
      id,
      title: priorTitle
    },
    apiPromise
  }
}

async function openProjectInputs(page: Page, cfg: Wp4bRoute, options: Wp4bOptions) {
  const attemptedEntry = {
    mode: 'nested-project',
    observed: false,
    clicked: false,
    parentPath: '/myoutcome',
    checkedOutcomes: 0,
    scannedDetailUrls: [] as string[],
    title: ''
  }
  await gotoWithRetry(page, `${options.origin}/myoutcome`, Math.min(30_000, options.timeoutMs))
  await waitForTableSettled(page)
  await waitForRows(page)
  const rows = rowLocator(page)
  const count = await rows.count().catch(() => 0)
  if (!count) throw new Wp4bBlocked('no-row-data', ['我的成果列表没有真实数据'], { ...attemptedEntry, observed: true })

  let detailUrl = ''
  let checked = 0
  const scannedDetailUrls: string[] = []
  for (let index = 0; index < Math.min(count, 3); index += 1) {
    const row = rows.nth(index)
    const action = row.getByRole('button', { name: /^\s*查看\s*$/ }).first()
    if (!(await action.count().catch(() => 0))) continue
    checked += 1
    await action.click({ timeout: 10_000 })
    await page.waitForTimeout(800)
    if (!/\/detailOutcome\//.test(page.url())) {
      await page.goBack({ timeout: 8_000 }).catch(() => undefined)
      await waitForTableSettled(page)
      continue
    }
    detailUrl = page.url()
    scannedDetailUrls.push(detailUrl)

    const tab = page.locator('.el-tabs__item, [role="tab"], .outcome-tabs .tab-item, .tab-item')
      .filter({ hasText: /研发项目信息/ }).first()
    if (!(await tab.count().catch(() => 0))) {
      throw new Wp4bBlocked('tab-absent', ['成果详情没有“研发项目信息”Tab'], {
        ...attemptedEntry,
        observed: true,
        clicked: true,
        detailUrl,
        checkedOutcomes: checked,
        scannedDetailUrls
      })
    }
    await tab.click({ timeout: 10_000 })
    await page.waitForTimeout(600)
    await waitForTableSettled(page)

    const projectRows = rowLocator(page)
    const projectCount = await projectRows.count().catch(() => 0)
    if (projectCount) {
      for (let projectIndex = 0; projectIndex < Math.min(projectCount, 5); projectIndex += 1) {
        const projectRow = projectRows.nth(projectIndex)
        const projectAction = projectRow.getByText(/^\s*项目投入\s*$/).first()
        if ((await projectAction.count().catch(() => 0)) && (await projectAction.isVisible().catch(() => false))) {
          await projectAction.click({ timeout: 10_000 })
          await page.waitForTimeout(700)
          return {
            entry: {
              mode: 'nested-project',
              observed: true,
              clicked: true,
              parentPath: '/myoutcome',
              detailUrl,
              outcomeIndex: index,
              checkedOutcomes: checked,
              scannedDetailUrls,
              title: ''
            },
            apiPromise: Promise.resolve(undefined)
          }
        }
      }
    }
    // 当前成果没有研发项目或没有“项目投入”入口，回到列表尝试下一个成果。
    await page.goBack({ timeout: 8_000 }).catch(() => undefined)
    await waitForTableSettled(page)
    await waitForRows(page)
  }
  throw new Wp4bBlocked('no-project-data', [`检查 ${checked} 个成果详情，研发项目信息均无真实项目行`], {
    ...attemptedEntry,
    observed: true,
    clicked: true,
    detailUrl,
    checkedOutcomes: checked,
    scannedDetailUrls
  })
}

async function verifyNavigation(page: Page, cfg: Wp4bRoute, entry: any, api: any) {
  const url = new URL(page.url())
  const query: Record<string, string> = {}
  for (const key of cfg.queryKeys || []) query[key] = url.searchParams.get(key) || ''
  const missingQuery = (cfg.queryKeys || []).filter((key) => !query[key])
  const pathMatched = url.pathname === cfg.path || url.pathname.startsWith(cfg.pathPattern || cfg.path)
  let navId = ''
  for (const key of cfg.idQueryKeys || ['id', 'recordId', 'newsId']) {
    if (url.searchParams.get(key)) {
      navId = url.searchParams.get(key) || ''
      break
    }
  }
  if (!navId) {
    const segments = url.pathname.split('/').filter(Boolean)
    const last = segments[segments.length - 1] || ''
    if (/^\d{6,}$/.test(last)) navId = last
  }
  const expectedId = entry?.prior?.finalUrl ? new URL(entry.prior.finalUrl).pathname.split('/').filter(Boolean).pop() || '' : ''
  const idToCompare = normalizeDetailText(expectedId)
  const idMatch = !idToCompare || !navId || idToCompare === navId
  const titleKey = cfg.fields?.find((field) => /Title|Name|DocTitle|applyNo/.test(String(field.detailKey || field.key)))?.detailKey
  const expectedTitle = normalizeDetailText(entry?.title || '')
  const dataTitle = normalizeDetailText(getByPath(api.data, titleKey || ''))
  const titleMatch = !expectedTitle || !dataTitle || dataTitle.includes(expectedTitle) || expectedTitle.includes(dataTitle)
  return {
    finalUrl: page.url(),
    pathname: url.pathname,
    matched: pathMatched && missingQuery.length === 0,
    pathMatched,
    query,
    missingQuery,
    id: navId,
    expectedId: idToCompare,
    idMatch,
    titleMatch,
    titleKey,
    dataTitle,
    reasons: [
      ...(pathMatched ? [] : [`路径 ${url.pathname} 不符合 ${cfg.path}`]),
      ...missingQuery.map((key) => `缺少 query 参数 ${key}`)
    ]
  }
}

async function readSelector(page: Page, selector: string) {
  if (!selector) return ''
  const locator = page.locator(selector).first()
  if (!(await locator.count().catch(() => 0))) return ''
  return normalizeDetailText(await locator.innerText().catch(() => ''))
}

async function readLabelField(page: Page, label: string, body: string) {
  const candidates = [
    page.locator('.el-form-item').filter({
      has: page.locator(`.el-form-item__label:text-is("${label}")`)
    }).locator('.el-form-item__content').first(),
    page.locator('.el-descriptions__label').filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first().locator('xpath=following-sibling::*[1]'),
    page.locator('.quick-form-label').filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first().locator('xpath=following-sibling::*[1]'),
    page.locator('.info-label').filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first().locator('xpath=following-sibling::*[1]')
  ]
  for (const candidate of candidates) {
    if (!(await candidate.count().catch(() => 0))) continue
    const text = normalizeDetailText(await candidate.innerText().catch(() => ''))
    if (text) return text
  }
  // 兜底：在“标签 + 值”的通用结构里找。
  const loose = page.locator(`text=${label}`).first()
  if (await loose.count().catch(() => 0)) {
    const parent = loose.locator('xpath=..')
    const text = normalizeDetailText(await parent.innerText().catch(() => ''))
    if (text && text !== label) return text.replace(label, '').trim()
  }
  return ''
}

async function readInfoField(page: Page, label: string) {
  const labelNode = page.locator('.info-label').filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first()
  if (await labelNode.count().catch(() => 0)) {
    const sibling = labelNode.locator('xpath=following-sibling::*[contains(@class,"info-value")][1]')
    if (await sibling.count().catch(() => 0)) return normalizeDetailText(await sibling.innerText().catch(() => ''))
  }
  return readLabelField(page, label, '')
}

async function collectFields(page: Page, cfg: Wp4bRoute, data: any, prior: Prior | null) {
  let fields = cfg.fields || []
  if (cfg.fieldProfile && prior?.chain?.detail?.fields) {
    fields = prior.chain.detail.fields
      .filter((field: any) => normalizeDetailText(getByPath(data, field.key)))
      .map((field: any) => ({
        key: field.key,
        label: field.label,
        detailKey: field.key,
        mode: 'label',
        match: 'equals'
      }))
  }
  if (!fields.length) return { applicable: false, fields: [], compared: 0, mismatches: [], missingFields: [] }

  const body = normalizeDetailText(await page.locator('body').innerText().catch(() => ''))
  const actualValues: Record<string, string> = {}
  for (const field of fields) {
    let actual = ''
    if (field.selector) actual = await readSelector(page, field.selector)
    else if (field.mode === 'info') actual = await readInfoField(page, field.label)
    else if (field.mode === 'body') {
      const expected = normalizeDetailText(getByPath(data, field.detailKey || field.key))
      actual = expected && body.includes(expected) ? expected : ''
    } else actual = await readLabelField(page, field.label, body)
    actualValues[field.key] = actual
  }
  const compared = comparePageFields(data, actualValues, fields)
  return { applicable: true, ...compared, actualValues }
}

async function verifyAttachments(page: Page, cfg: Wp4bRoute, data: any) {
  const attCfg = cfg.attachments
  if (!attCfg) return { applicable: false, expectedCount: 0, actualCount: 0, matched: true, missing: [], extra: [], invalidLinks: [], downloadStatus: 'NOT_APPLICABLE' }

  if (attCfg.fileIdsKey) {
    const raw = normalizeDetailText(getByPath(data, attCfg.fileIdsKey))
    const expectedCount = raw ? raw.split(',').filter(Boolean).length : 0
    if (!expectedCount) return { applicable: false, reason: `${attCfg.fileIdsKey} 为空`, expectedCount: 0, actualCount: 0, matched: true, missing: [], extra: [], invalidLinks: [], downloadStatus: 'NOT_APPLICABLE' }
    const links = page.locator(attCfg.container || 'a')
    const actualCount = await links.count().catch(() => 0)
    const hrefs = await links.evaluateAll((nodes) => nodes.map((node) => (node as HTMLAnchorElement).href || '')).catch(() => [] as string[])
    return {
      applicable: true,
      expectedCount,
      actualCount,
      matched: expectedCount === actualCount,
      missing: [],
      extra: [],
      invalidLinks: hrefs.filter((href) => !href),
      downloadStatus: 'SKIPPED',
      note: '接口只返回 fileIds，按数量与下载链接存在性验证'
    }
  }

  const expected = extractAttachments(data, attCfg.apiKeys || [])
  if (!expected.length) return { applicable: false, reason: '接口无附件', expectedCount: 0, actualCount: 0, matched: true, missing: [], extra: [], invalidLinks: [], downloadStatus: 'NOT_APPLICABLE' }

  if (attCfg.openText) {
    const opener = page.locator('.base-btn, button, .el-button').filter({ hasText: attCfg.openText }).first()
    if (await opener.count().catch(() => 0)) {
      await opener.click({ timeout: 5_000 }).catch(() => undefined)
      await page.waitForTimeout(500)
    }
  }

  let actualNames: string[] = []
  if (attCfg.container === 'body') {
    const body = normalizeDetailText(await page.locator('body').innerText().catch(() => ''))
    actualNames = expected.filter((item) => body.includes(item.name)).map((item) => item.name)
  } else {
    const nodes = page.locator(attCfg.container)
    const count = await nodes.count().catch(() => 0)
    for (let index = 0; index < count; index += 1) {
      const text = normalizeDetailText(await nodes.nth(index).innerText().catch(() => ''))
      if (!text) continue
      actualNames.push(text.split('\n')[0].trim())
    }
    actualNames = [...new Set(actualNames)]
  }

  const links = await page.locator(`${attCfg.container} a, a`).evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLAnchorElement).href || '')
  ).catch(() => [] as string[])
  const compared = compareAttachments(expected, actualNames, links)
  let downloadStatus = 'SKIPPED'
  let downloadReasons: string[] = []
  if (attCfg.downloadTest && expected.length) {
    const apiUrl = expected[0]?.url || ''
    let sameOrigin = false
    try {
      sameOrigin = Boolean(apiUrl) && new URL(apiUrl).origin === new URL(page.url()).origin
    } catch {
      sameOrigin = false
    }
    if (!sameOrigin) {
      downloadStatus = 'SKIPPED'
      downloadReasons = ['附件下载地址为跨域地址，未点击以避免离开只读详情页；已校验名称/数量和 downLoadUrl 存在']
    } else {
      const target = page.locator(attCfg.container).first()
      const downloadPromise = page.waitForEvent('download', { timeout: 5_000 }).catch(() => null)
      await target.click({ timeout: 5_000 }).catch(() => undefined)
      const download = await downloadPromise
      if (download) {
        downloadStatus = 'PASS'
        await download.cancel().catch(() => undefined)
      } else {
        const href = await page.locator(`${attCfg.container} a`).first().getAttribute('href').catch(() => null)
        if (href || apiUrl) {
          downloadStatus = 'SKIPPED'
          downloadReasons = [href
            ? '附件点击未触发 download 事件，但存在可用的下载 href'
            : '附件点击未触发 download 事件，但接口附件带 downLoadUrl，已校验名称/数量']
        } else {
          downloadStatus = 'FAIL'
          downloadReasons = ['附件点击后未触发下载，且接口和页面都没有可用下载地址']
        }
      }
    }
  }
  if (attCfg.openText) await page.keyboard.press('Escape').catch(() => undefined)
  return { applicable: true, ...compared, downloadStatus, downloadReasons }
}

async function verifyTabs(page: Page, cfg: Wp4bRoute) {
  const expected = cfg.tabs || []
  if (!expected.length) return { applicable: false, expected, clicked: [], failures: [] }
  const clicked: string[] = []
  const failures: string[] = []
  for (const label of expected) {
    const tab = page.locator('.el-tabs__item, [role="tab"], .outcome-tabs .tab-item, .tab-item')
      .filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first()
    if (!(await tab.count().catch(() => 0))) {
      failures.push(`Tab 缺失：${label}`)
      continue
    }
    await tab.click({ timeout: 10_000 }).catch(() => undefined)
    await page.waitForTimeout(450)
    const paneVisible = await page.locator('.el-tab-pane:visible, [role="tabpanel"]:visible, .detail-tab-pane:visible, .tab-pane:visible').count().catch(() => 0)
    if (!paneVisible) failures.push(`Tab 点击后没有可见面板：${label}`)
    clicked.push(label)
  }
  return { applicable: true, expected, clicked, failures }
}

async function verifyTables(page: Page, cfg: Wp4bRoute, data: any) {
  if (!cfg.tables?.length) return { applicable: false, results: [], failures: [] }
  const results: any[] = []
  const failures: string[] = []
  for (const table of cfg.tables) {
    const tab = page.locator('.el-tabs__item, [role="tab"], .outcome-tabs .tab-item, .tab-item')
      .filter({ hasText: new RegExp(`^\\s*${table.tab}\\s*$`) }).first()
    if (await tab.count().catch(() => 0)) {
      await tab.click({ timeout: 10_000 }).catch(() => undefined)
      await page.waitForTimeout(450)
      await waitForTableSettled(page)
    }
    const expectedRows = getByPath(data, table.apiKey)
    const expected = Array.isArray(expectedRows) ? expectedRows : []
    const rows = rowLocator(page)
    const rowCount = await rows.count().catch(() => 0)
    const firstText = normalizeDetailText(await rows.first().innerText().catch(() => ''))
    const expectedName = normalizeDetailText(getByPath(expected[0], table.nameKey))
    const match = expected.length === rowCount && (!expectedName || firstText.includes(expectedName))
    results.push({ tab: table.tab, apiKey: table.apiKey, expectedCount: expected.length, rowCount, expectedName, firstText: firstText.slice(0, 200), match })
    if (!match) failures.push(`${table.tab}：接口 ${expected.length} 行 / 页面 ${rowCount} 行${expectedName && !firstText.includes(expectedName) ? `，首行不含“${expectedName}”` : ''}`)
  }
  if (results.every((item) => item.expectedCount === 0 && item.rowCount === 0)) {
    return { applicable: false, reason: '三张效益表接口与页面均为空，无法做字段比对', results, failures: [] }
  }
  return { applicable: true, results, failures }
}

async function verifyProjectInputs(page: Page, cfg: Wp4bRoute) {
  const raw = queryOf(page).get('row') || ''
  if (!raw) return { applicable: true, failures: ['URL 缺少 row 参数'], results: [] }
  let expectedRows: any[] = []
  try {
    expectedRows = JSON.parse(raw)
  } catch {
    return { applicable: true, failures: ['row 参数不是合法 JSON'], results: [] }
  }
  if (!Array.isArray(expectedRows) || !expectedRows.length) {
    return { applicable: true, failures: ['row 参数不是非空数组'], results: [] }
  }
  const rows = rowLocator(page)
  const rowCount = await rows.count().catch(() => 0)
  const uiRows: string[][] = []
  for (let index = 0; index < rowCount; index += 1) {
    const cells = await rows.nth(index).locator('td').allInnerTexts().catch(() => [] as string[])
    uiRows.push(cells.map((cell) => normalizeDetailText(cell)))
  }
  const failures: string[] = []
  if (rowCount !== expectedRows.length + 1) failures.push(`表格 ${rowCount} 行，预期 ${expectedRows.length} 条数据 + 1 行合计`)
  const totalText = (uiRows[uiRows.length - 1] || []).join(' ')
  if (!totalText.includes('合计')) failures.push('表格最后一行不是“合计”')
  const columnCount = Math.min(uiRows[0]?.length || 0, 8)
  expectedRows.forEach((expected, rowIndex) => {
    const actual = uiRows[rowIndex] || []
    const values = [
      expected.projectYear, expected.outsourcingCost, expected.internalCost,
      expected.ownLaborMonths, expected.ownLaborCost, expected.otherCost, expected.totalCost
    ]
    values.forEach((value, columnIndex) => {
      if (value === undefined || value === null || value === '') return
      if (columnIndex >= columnCount) return
      const actualValue = actual[columnIndex + 1] || ''
      if (!actualValue.includes(normalizeDetailText(value))) {
        failures.push(`第 ${rowIndex + 1} 行第 ${columnIndex + 1} 列：URL ${value} / 页面 ${actualValue}`)
      }
    })
  })
  return {
    applicable: true,
    failures,
    results: [{ expectedRows: expectedRows.length, uiRows: rowCount, headers: uiRows[0] || [], totalRow: totalText.slice(0, 200) }]
  }
}

async function verifyBack(page: Page, cfg: Wp4bRoute, entry: any) {
  const before = page.url()
  if (entry?.mode === 'inherited') {
    return {
      applicable: false,
      method: 'none',
      before,
      after: before,
      returned: true,
      reason: '直接打开既有链 finalUrl，浏览器历史中没有父级页面；返回行为不作为本页判定，真实父级入口由 WP2/WP3 链证明'
    }
  }
  const backButton = page.getByRole('button', { name: /^\s*返回\s*$/ }).first()
  const hasBack = await backButton.count().catch(() => 0)
  if (!hasBack && entry?.mode === 'inherited') {
    return {
      applicable: false,
      method: 'none',
      before,
      after: before,
      returned: true,
      reason: '直接打开既有链 finalUrl，页面没有“返回”按钮，浏览器后退不作为详情页能力判定'
    }
  }
  let method = 'button'
  if (hasBack) await backButton.click({ timeout: 5_000 }).catch(() => undefined)
  else {
    method = 'browser-back'
    await page.goBack({ timeout: 8_000 }).catch(() => undefined)
  }
  await page.waitForTimeout(600)
  const after = page.url()
  const parentBase = String(entry?.parentPath || '').split('?')[0]
  const returned = after !== before && (!parentBase || new URL(after).pathname.startsWith(parentBase))
  return {
    applicable: true,
    method,
    before,
    after,
    returned,
    reason: returned ? '' : `返回后 URL 为 ${after}，未回到父级 ${parentBase || '(未知)'}`
  }
}

function facet(status: string, reasons: string[] = []) {
  return { status, reasons }
}

function summarizeWp4bSafety(guard: GuardLike, decisionStart: number) {
  const decisions = (guard.decisions || []).slice(decisionStart)
  const writeRequests = decisions.filter((decision) => {
    if (!decision.write) return false
    let pathname = ''
    try {
      pathname = new URL(decision.url).pathname
    } catch {
      pathname = String(decision.url || '')
    }
    // 只读查询里有大量 POST（page/list/detail/query/recommend），不能按“非 GET”一刀切；
    // 埋点/统计也不是业务写请求。命中明确写动作词且不是查询语义时才计数。
    if (/\/api\/sys\/analytics\//i.test(pathname)) return false
    const looksWrite = /(save|submit|delete|remove|update|add|create|edit|audit|approve|reject|publish|offline|cancel|revoke|import|upload|bind|config)/i.test(pathname)
    const looksRead = /(query|detail|list|page|search|get|check|validate|export|download|recommend|analytics|track|report|stat)/i.test(pathname)
    return looksWrite && !looksRead
  }).map((decision) => ({
    method: decision.method,
    url: decision.url,
    action: decision.action,
    reason: decision.reason
  }))
  return {
    nonGetRequestCount: decisions.filter((decision) => !['GET', 'HEAD', 'OPTIONS'].includes(String(decision.method || '').toUpperCase())).length,
    writeCount: writeRequests.length,
    allowedWriteCount: writeRequests.filter((item) => item.action === 'allow').length,
    blockedWriteCount: writeRequests.filter((item) => item.action === 'block').length,
    writeRequests
  }
}

export type Wp4bResult = {
  key: string
  routeId: string
  name: string
  path: string
  status: string
  reasonCode: string
  reasons: string[]
  startedAt: string
  durationMs: number
  entry: any
  navigation: any
  api: any
  fields: any
  attachments: any
  tabs: any
  tables: any
  back: any
  safety: any
  facets: Record<string, any>
  screenshots: string[]
  executionError?: string
  menuBootstrap?: any
}

export async function runWp4bDetail(context: BrowserContext, cfg: Wp4bRoute, options: Wp4bOptions): Promise<Wp4bResult> {
  const started = Date.now()
  const startedAt = new Date().toISOString()
  const page = await context.newPage()
  const shots: string[] = []
  const result: Wp4bResult = {
    key: cfg.key,
    routeId: cfg.routeId,
    name: cfg.name,
    path: cfg.path,
    status: 'FAIL',
    reasonCode: 'not-run',
    reasons: [],
    startedAt,
    durationMs: 0,
    entry: {},
    navigation: {},
    api: {},
    fields: {},
    attachments: {},
    tabs: {},
    tables: {},
    back: {},
    safety: {},
    facets: {},
    screenshots: shots
  }

  const decisionStart = options.guard.decisions.length
  try {
    result.menuBootstrap = await bootstrapRealMenu(context, options.origin, options.token)
    if (result.menuBootstrap.outcome !== 'success') {
      result.status = 'BLOCKED'
      result.reasonCode = 'menu-bootstrap-failed'
      result.reasons = [`菜单初始化未成功：${result.menuBootstrap.outcome}`]
      result.facets.menu = facet('BLOCKED', result.reasons)
      result.safety = summarizeWp4bSafety(options.guard, decisionStart)
      result.safety.blockedDetailRequests = 0
      shots.push(await captureScreenshot(page, options.reportDir, 'menu-blocked.png'))
      return result
    }

    let entry: any
    let apiPromise: Promise<Response | undefined> = Promise.resolve(undefined)
    if (cfg.entry.mode === 'inherited') {
      const opened = await openInherited(page, cfg)
      entry = opened.entry
      apiPromise = waitForApiResponse(page, apiPredicate(cfg), options.queryWaitMs + 8_000)
      await gotoWithRetry(page, opened.prior.finalUrl, Math.min(30_000, options.timeoutMs))
      await page.waitForTimeout(600)
    } else {
      const opened = await openPriority(page, cfg, options)
      entry = opened.entry
      apiPromise = opened.apiPromise
    }
    result.entry = entry

    const response = await apiPromise
    const api = await captureApi(response, cfg)
    const nav = await verifyNavigation(page, cfg, entry, api)
    result.navigation = nav

    // ID 核对：URL / 请求 / 既有链三者能取到的都对齐。
    let requestIdValue = requestId(cfg, api, nav.id)
    if (cfg.projectTable) requestIdValue = nav.id || 'local'
    if (!requestIdValue && cfg.detailApi?.idSource === 'url') requestIdValue = api.id || nav.id
    api.id = requestIdValue
    const navId = nav.id
    if (api.observed && requestIdValue && navId) api.idMatch = requestIdValue === navId
    if (entry?.prior?.finalUrl) {
      const priorId = new URL(entry.prior.finalUrl).pathname.split('/').filter(Boolean).pop() || ''
      if (priorId && navId && priorId !== navId) api.idMatch = false
    }
    if (!api.observed && cfg.detailApi) {
      api.idReasons = [`未捕获 ${cfg.detailApi.method} ${cfg.detailApi.path}`]
    } else if (api.idMatch === false) {
      api.idReasons = [`请求 ID ${requestIdValue || '-'} 与 URL ID ${navId || '-'} 不一致`]
    }
    result.api = api

    if (cfg.projectTable) {
      const project = await verifyProjectInputs(page, cfg)
      result.fields = { applicable: false }
      result.tables = { applicable: true, results: project.results, failures: project.failures }
      result.attachments = { applicable: false }
      result.tabs = { applicable: false }
      result.api = {
        observed: true,
        httpStatus: 200,
        code: 0,
        url: page.url(),
        path: new URL(page.url()).pathname,
        method: 'LOCAL',
        requestBody: null,
        data: null,
        id: nav.id || 'local',
        idMatch: true,
        idReasons: [],
        note: 'ProjectInputs 完全读取 route.query.row，无详情接口'
      }
    } else {
      result.fields = await collectFields(page, cfg, api.data, entry.prior ? loadPrior(entry.prior.kind, entry.prior.key) : null)
      result.attachments = await verifyAttachments(page, cfg, api.data)
      result.tabs = await verifyTabs(page, cfg)
      result.tables = await verifyTables(page, cfg, api.data)
    }

    if (entry?.reasonCode === 'no-parent-entry') {
      result.back = { applicable: false, returned: true, method: 'none', reason: '无父级入口，返回行为不作为判定' }
    } else {
      result.back = await verifyBack(page, cfg, entry)
    }
    result.safety = summarizeWp4bSafety(options.guard, decisionStart)
    result.safety.blockedDetailRequests = (options.guard.decisions || []).filter((decision) => decision.action === 'block' && String(decision.url || '').includes(String(cfg.detailApi?.path || ''))).length

    shots.push(await captureScreenshot(page, options.reportDir, `${cfg.key}.png`))

    const verdict = classifyDetailPage(cfg, {
      menuBootstrap: result.menuBootstrap,
      entry: result.entry,
      navigation: result.navigation,
      api: result.api,
      fields: result.fields,
      attachments: result.attachments,
      tabs: result.tabs,
      tables: result.tables,
      back: result.back,
      safety: result.safety
    })
    result.status = verdict.status
    result.reasonCode = verdict.reasonCode
    result.reasons = verdict.reasons || []

    result.facets = {
      entry: facet(result.entry.observed && result.entry.clicked !== false ? 'PASS' : 'FAIL', result.entry.reasons || []),
      navigation: facet(result.navigation.matched && result.navigation.idMatch !== false && result.navigation.titleMatch !== false ? 'PASS' : 'FAIL', result.navigation.reasons || []),
      api: facet(result.api.observed && result.api.httpStatus === 200 && result.api.code === 0 ? 'PASS' : 'FAIL', result.api.idReasons || []),
      fields: facet(result.fields.applicable ? (result.fields.mismatches?.length || result.fields.missingFields?.length ? 'FAIL' : 'PASS') : 'NOT_APPLICABLE', []),
      attachments: facet(result.attachments.applicable ? (result.attachments.matched && !result.attachments.missing?.length && result.attachments.downloadStatus !== 'FAIL' ? 'PASS' : 'FAIL') : 'NOT_APPLICABLE', result.attachments.downloadReasons || []),
      tabs: facet(result.tabs.applicable ? (result.tabs.failures?.length ? 'FAIL' : 'PASS') : 'NOT_APPLICABLE', result.tabs.failures || []),
      tables: facet(result.tables.applicable ? (result.tables.failures?.length ? 'FAIL' : 'PASS') : 'NOT_APPLICABLE', result.tables.failures || []),
      back: facet(result.back.returned === false ? 'FAIL' : 'PASS', result.back.reason ? [result.back.reason] : []),
      safety: facet(result.safety.writeCount > 0 ? 'FAIL' : 'PASS', result.safety.writeCount > 0 ? [`出现 ${result.safety.writeCount} 个业务写请求`] : [])
    }
  } catch (error) {
    if (error instanceof Wp4bBlocked) {
      result.status = 'BLOCKED'
      result.reasonCode = error.reasonCode
      result.reasons = error.reasons
      if (error.entry) result.entry = error.entry
      result.facets.entry = facet('BLOCKED', error.reasons)
    } else {
      result.status = 'FAIL'
      result.reasonCode = 'execution-error'
      result.reasons = [String((error as Error)?.stack || error)]
      result.executionError = String((error as Error)?.message || error)
    }
    result.safety = summarizeWp4bSafety(options.guard, decisionStart)
    result.safety.blockedDetailRequests = (options.guard.decisions || []).filter((decision) => decision.action === 'block' && String(decision.url || '').includes(String(cfg.detailApi?.path || ''))).length
    shots.push(await captureScreenshot(page, options.reportDir, `${cfg.key}-error.png`))
  } finally {
    result.durationMs = Date.now() - started
    await page.close().catch(() => undefined)
    // Persist from finally so early BLOCKED returns and thrown errors have the same evidence contract.
    writeJson(path.join(options.reportDir, 'chain.json'), result)
    fs.writeFileSync(path.join(options.reportDir, 'chain.md'), renderDetailMarkdown(result))
  }

  return result
}