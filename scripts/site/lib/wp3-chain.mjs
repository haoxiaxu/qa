import { blocked, failed, passed } from './chain-kit.mjs'

/**
 * Day 5 / WP3：剩余动态路由的真实入口与只读验证配置。
 *
 * 这里只描述“从哪个真实父级页面进入、进入后必须看到什么、必须命中哪个只读接口”，
 * 不描述点击细节；点击编排在 site/lib/wp3-chain.ts，避免配置膨胀成通用流程引擎。
 *
 * WP3.1 补充：
 * - 详情 ID 来源显式声明（URL / 请求体 / 无 ID），不再假定 URL 末段就是业务 ID；
 * - 流程跟踪使用 POST 详情接口，ID 从请求体读取；
 * - 固定测试数据（商机编号等）移入 config/site/wp3-fixtures.json。
 */
export const WP3_ROUTES = [
  {
    key: 'achievementFair',
    routeId: 'web.achievementFairDetail',
    name: '成果集市详情',
    parentRoute: '/achievementfair',
    navigationPattern: /\/achievementFair\/detail\/([^/?#]+)/i,
    routeIdGroup: 1,
    apiPattern: /\/api\/outcome\/detail\/([^/?#]+)/,
    apiMethod: 'GET',
    requestIdSource: 'url',
    requiredTexts: ['成果详情', '技术能力'],
    keyField: 'baseInfo.outcomeName',
    mode: 'card'
  },
  {
    key: 'specialArea',
    routeId: 'web.SpecialAreaDetail',
    name: '专区详情',
    parentRoute: '/SpecialArea',
    navigationPattern: /\/SpecialArea\/detail\/[^/?#]+/i,
    apiPattern: /\/api\/sys\/market\/outcome\/search/,
    apiMethod: 'POST',
    requestIdSource: 'none',
    requireQuery: ['areaName', 'areaType'],
    requiredTexts: ['成果标签', '共找到'],
    keyField: '[0].outcomeName',
    mode: 'card'
  },
  {
    key: 'detailOutcome',
    routeId: 'platform.DetailOutcome',
    name: '我的成果详情',
    parentRoute: '/myoutcome',
    navigationPattern: /\/detailOutcome\/([^/?#]+)/i,
    routeIdGroup: 1,
    apiPattern: /\/api\/outcome\/detail\/([^/?#]+)/,
    apiMethod: 'GET',
    requestIdSource: 'url',
    requiredTexts: ['成果编号', '成果名称'],
    keyField: 'baseInfo.outcomeName',
    mode: 'row',
    action: '查看'
  },
  {
    key: 'productDetail',
    routeId: 'platform.ProductDetail',
    name: '产品详情',
    parentRoute: '/productManage',
    navigationPattern: /\/productManage\/detail\/([^/?#]+)/i,
    routeIdGroup: 1,
    apiPattern: /\/api\/sys\/product\/productInfoImportDetail\/([^/?#]+)/,
    apiMethod: 'GET',
    requestIdSource: 'url',
    requiredTexts: ['产品信息', '子产品信息'],
    keyField: 'productName',
    mode: 'row',
    requireQuery: ['productId'],
    requireSubTableRows: true
  },
  {
    key: 'revolutionDetail',
    routeId: 'platform.revolutionDetail',
    name: '在岗革新成果详情',
    parentRoute: '/revolutionManage',
    navigationPattern: /\/revolutionManage\/detail\/([^/?#]+)/i,
    routeIdGroup: 1,
    apiPattern: /\/api\/sys\/innovation\/onTheJobInnovationImportDetail\/([^/?#]+)/,
    apiMethod: 'GET',
    requestIdSource: 'url',
    requiredTexts: ['在岗革新成果信息', '项目成员信息'],
    keyField: 'resultName',
    mode: 'row'
  },
  {
    key: 'flowconfig',
    routeId: 'platform.Flowconfig',
    name: '流程配置',
    parentRoute: '/lineManage',
    navigationPattern: /\/flowconfig\/([^/?#]+)/i,
    routeIdGroup: 1,
    apiPattern: /\/api\/flow\/design\/detail\/([^/?#]+)/,
    apiMethod: 'GET',
    requestIdSource: 'url',
    requiredTexts: ['流程配置', '开始节点'],
    keyField: 'flowName',
    mode: 'row',
    action: '配置'
  },
  {
    key: 'detailsBusiness',
    routeId: 'platform.DetailsBusiness',
    name: '商机详情',
    parentRoute: '/businessManage',
    navigationPattern: /\/DetailsBusiness\/([^/?#]+)/i,
    routeIdGroup: 1,
    apiPattern: /\/api\/businessOpportunity\/queryBusinessOpportunity\/([^/?#]+)/,
    apiMethod: 'GET',
    requestIdSource: 'url',
    requiredTexts: ['基础信息', '转化进展', '结项信息'],
    keyField: 'opportunityName',
    mode: 'row'
  },
  {
    key: 'businessFinish',
    routeId: 'platform.BusinessFinish',
    name: '商机结项',
    parentRoute: '/businessManage',
    navigationPattern: /\/businessFinish\/([^/?#]+)/i,
    routeIdGroup: 1,
    apiPattern: /\/api\/businessOpportunity\/queryBusinessOpportunity\/([^/?#]+)/,
    apiMethod: 'GET',
    requestIdSource: 'url',
    requiredTexts: ['结项信息', '结项证明材料'],
    keyField: 'opportunityName',
    mode: 'search-row',
    fixturesKey: 'businessFinish'
  },
  {
    key: 'flowTrack',
    routeId: 'platform.FlowTrack',
    name: '流程跟踪',
    parentRoute: '/myapplication',
    navigationPattern: /\/flowTrack(?:\/[^/?#]+)?/i,
    apiPattern: /\/api\/sys\/application\/([^/]+)\/detail/,
    apiMethod: 'POST',
    requestIdSource: 'body',
    requiredTexts: ['效益详情', '状态'],
    keyField: 'year',
    keyFieldsByType: {
      externalRevenue: 'customerName',
      costReduction: 'costSavings',
      marketBenefit: 'otherBenefitDesc',
      otherBenefit: 'otherBenefitDesc'
    },
    mode: 'profit-track',
    fixturesKey: 'flowTrack'
  }
]

export function getWp3Route(key) {
  return WP3_ROUTES.find((item) => item.key === key) || null
}

function textPresent(page, text) {
  return Boolean(page?.requiredTexts?.find((item) => item.text === text)?.present)
}

function safeUrl(value) {
  try {
    return new URL(String(value || ''))
  } catch {
    return null
  }
}

function searchParam(value, key) {
  return safeUrl(value)?.searchParams.get(key) || ''
}

/** 从接口 URL 中按配置的捕获组提取业务 ID；没有捕获组视为“不可确认”。 */
export function extractResponseId(url, pattern) {
  if (!url || !(pattern instanceof RegExp)) return ''
  const match = String(url).match(pattern)
  if (!match) return ''
  const captured = match.slice(1).find((item) => item !== undefined && item !== null && item !== '')
  return captured ? decodeURIComponent(String(captured)) : ''
}

/**
 * 统一 ID 证据。
 * - true：页面 URL 与接口 ID 一致；
 * - false：页面 URL 缺少 ID，或两侧 ID 明确不一致；
 * - null：接口没有提供可确认的 ID（含请求体缺失），只能 BLOCKED。
 */
export function validateIdEvidence(profile, input = {}) {
  const pageUrl = String(input.pageUrl || '')
  const responseUrl = String(input.responseUrl || '')
  const requestBody = input.requestBody || {}
  const source = profile?.requestIdSource || 'url'

  if (source === 'none') {
    const required = Array.isArray(profile?.requireQuery) ? profile.requireQuery : []
    const missing = required.filter((key) => !searchParam(pageUrl, key))
    return {
      source,
      actualId: '',
      expectedId: '',
      idMatch: missing.length ? false : true,
      reason: missing.length ? `URL 缺少查询参数：${missing.join('、')}` : '该页面无详情 ID，按查询参数校验'
    }
  }

  if (source === 'body') {
    const actualId = searchParam(pageUrl, 'recordId') || lastPathId(pageUrl)
    const expectedId = requestBody?.id === undefined || requestBody?.id === null ? '' : String(requestBody.id)
    if (!actualId) {
      return { source, actualId, expectedId, idMatch: false, reason: '页面 URL 缺少 recordId' }
    }
    if (!expectedId) {
      return { source, actualId, expectedId, idMatch: null, reason: '详情接口请求体缺少 id' }
    }
    return {
      source,
      actualId,
      expectedId,
      idMatch: actualId === expectedId,
      reason: actualId === expectedId ? 'URL recordId 与请求体 id 一致' : 'URL recordId 与请求体 id 不一致'
    }
  }

  const actualId = lastPathId(pageUrl)
  const expectedId = extractResponseId(responseUrl, profile?.apiPattern)
  if (!actualId) {
    return { source, actualId, expectedId, idMatch: false, reason: '页面 URL 缺少末段 ID' }
  }
  if (!expectedId) {
    return {
      source,
      actualId,
      expectedId,
      idMatch: null,
      reason: '接口 URL 中没有可捕获的业务 ID（禁止用 URL 末段猜测）'
    }
  }
  return {
    source,
    actualId,
    expectedId,
    idMatch: actualId === expectedId,
    reason: actualId === expectedId ? 'URL ID 与接口 ID 一致' : 'URL ID 与接口 ID 不一致'
  }
}

export function lastPathId(url) {
  const parsed = safeUrl(url)
  if (!parsed) return ''
  const segments = parsed.pathname.split('/').filter(Boolean)
  return segments.length ? decodeURIComponent(segments[segments.length - 1]) : ''
}

/**
 * 商机结项资格：必须能在真实列表响应中找到配置的编号，且 canProjectCompletion === true。
 * 返回全部候选的资格快照，便于报告说明为什么 BLOCKED。
 */
export function selectBusinessFinishRecord(records, opportunityCodes) {
  const list = Array.isArray(records) ? records : []
  const codes = (Array.isArray(opportunityCodes) ? opportunityCodes : []).map(String)
  const matched = list.filter((item) => codes.includes(String(item?.opportunityCode || '')))
  const eligible = matched.find((item) => item?.canProjectCompletion === true) || null
  return {
    record: eligible,
    matchedCount: matched.length,
    checked: matched.map((item) => ({
      opportunityCode: String(item?.opportunityCode || ''),
      canProjectCompletion: item?.canProjectCompletion === true,
      opportunityStatus: String(item?.opportunityStatus || '')
    }))
  }
}

/** 流程跟踪：真实 recordId 与详情请求体 id 必须一致；请求体缺失时返回 null。 */
export function validateFlowTrackRecord(recordId, requestBody) {
  const actualId = String(recordId || '')
  const expectedId = requestBody?.id === undefined || requestBody?.id === null ? '' : String(requestBody.id)
  if (!actualId) return { actualId, expectedId, idMatch: false, reason: '入口行未提供 recordId' }
  if (!expectedId) return { actualId, expectedId, idMatch: null, reason: '详情接口请求体缺少 id' }
  return {
    actualId,
    expectedId,
    idMatch: actualId === expectedId,
    reason: actualId === expectedId ? 'recordId 与请求体 id 一致' : 'recordId 与请求体 id 不一致'
  }
}

/** 三类效益记录计数：经济效益含对外创收 + 降本增效，市场效益单独计数。 */
export function benefitCounts(data) {
  const source = data && typeof data === 'object' ? data : {}
  const counts = {
    externalRevenue: (source.sysExternalRevenues || []).length,
    costReduction: (source.sysCostReductions || []).length,
    market: (source.sysMarketBenefitList || source.sysMarketBenefits || []).length,
    other: (source.sysOtherBenefits || []).length
  }
  return {
    counts,
    total: counts.externalRevenue + counts.costReduction + counts.market + counts.other
  }
}

/** 只有真实存在效益记录的应用才进入后续 UI 检查；没有记录的也必须已扫描。 */
export function selectBenefitCandidates(screened) {
  const list = Array.isArray(screened) ? screened : []
  return list.filter((item) => Number(item?.total || 0) > 0)
}

/** 分页扫描摘要：用于报告“扫了几页、几条、是否有重复”。 */
export function summarizeApplicationScan(pages, applications) {
  const pageList = Array.isArray(pages) ? pages : []
  const appList = Array.isArray(applications) ? applications : []
  return {
    pages: pageList.length,
    records: appList.length,
    pageNumbers: pageList.map((item) => Number(item?.pageNo || 0)),
    lastPageRecords: pageList.length ? Number(pageList[pageList.length - 1]?.records || 0) : 0
  }
}

/**
 * 行操作选择：传入每一行的可操作状态，返回第一个真实可用的行。
 * 用于替代“永远点第一行”，也便于单测穷举首行无权限、次行有权限的场景。
 */
export function pickActionRow(rows) {
  const list = Array.isArray(rows) ? rows : []
  for (const row of list) {
    if (row?.directEnabled) return { index: Number(row.index), mode: 'direct' }
    if (row?.dropdownEnabled) return { index: Number(row.index), mode: 'dropdown' }
  }
  return null
}

/**
 * WP3 只读 POST 白名单：逐条按完整路径匹配，禁止用前缀吞掉 pageDelete 之类的写接口。
 * 埋点单独归类，不算业务只读接口。
 */
const READ_POST_PATTERNS = [
  /^\/api\/outcome\/page$/,
  /^\/api\/outcome\/manage\/page$/,
  /^\/api\/outcome\/outcomeList$/,
  /^\/api\/outcome\/recommend$/,
  /^\/api\/sys\/outcomemanage\/[^/]+\/page$/,
  /^\/api\/sys\/outcomemanage\/[^/]+\/detail$/,
  /^\/api\/sys\/achievementpromotion\/comment\/getComment(?:List|Page)$/,
  /^\/api\/sys\/application\/page$/,
  /^\/api\/sys\/application\/benefit\/list$/,
  /^\/api\/sys\/product\/productInfoPage$/,
  /^\/api\/sys\/innovation\/onTheJobInnovationPage$/,
  /^\/api\/sys\/user\/page$/,
  /^\/api\/sys\/user\/userList$/,
  /^\/api\/sys\/role\/page$/,
  /^\/api\/sys\/infohelp\/page$/,
  /^\/api\/sys\/systemnotice\/page$/,
  /^\/api\/news\/queryNewsPage$/,
  /^\/api\/sys\/market\/questionFeedback\/page$/,
  /^\/api\/sys\/market\/question\/page$/,
  /^\/api\/sys\/market\/evaluation\/page$/,
  /^\/api\/sys\/market\/outcome\/search$/,
  /^\/api\/sys\/market\/recommend$/,
  /^\/api\/sys\/market\/deptRank$/,
  /^\/api\/sys\/specialarea\/page$/,
  /^\/api\/businessOpportunity\/queryBusinessOpportunityPage$/,
  /^\/api\/businessOpportunity\/outcomeList$/,
  /^\/api\/flow\/design\/page$/,
  /^\/api\/sys\/personal\/evaluation\/page$/,
  /^\/api\/sys\/personal\/question\/pageOwn$/,
  /^\/api\/tasks\/list$/,
  /^\/api\/activity\/queryActivityPage$/,
  /^\/api\/branchOutcomeApply\/page$/,
  /^\/api\/approval\/(?:todo|done)$/
]

const TELEMETRY_POST_PATTERNS = [/^\/api\/sys\/analytics\/(?:event|page-view)$/]

export function isWp3TelemetryPost(pathname) {
  return TELEMETRY_POST_PATTERNS.some((pattern) => pattern.test(String(pathname || '')))
}

export function isWp3ReadOnlyPost(pathname) {
  const path = String(pathname || '')
  if (!path) return false
  return READ_POST_PATTERNS.some((pattern) => pattern.test(path))
}

/** 非 GET 且不在只读白名单内，一律视为业务写请求；未分类不再默认只读。 */
export function isWp3WritePath(pathname, method) {
  const verb = String(method || '').toUpperCase()
  if (['GET', 'HEAD', 'OPTIONS'].includes(verb)) return false
  return !isWp3ReadOnlyPost(pathname)
}

/**
 * 业务写请求：排除明确分类的埋点上报。
 * 埋点不是“默认只读”，而是单独归类；其余未分类 POST 仍然算写。
 */
export function isWp3BusinessWritePath(pathname, method) {
  if (isWp3TelemetryPost(pathname)) return false
  return isWp3WritePath(pathname, method)
}

/**
 * WP3 统一裁决。入口页本身不可用才 FAIL；父级页面没有可操作数据记 BLOCKED，
 * 不把“没有数据”伪装成“页面通过”，也不通过猜 URL 绕过真实入口。
 * 菜单初始化失败时无法证明权限/入口有效，必须 BLOCKED，绝不能 PASS。
 */
export function classifyWp3(profile, evidence = {}) {
  if (evidence.executionError) {
    return failed('execution-error', [`执行异常：${evidence.executionError}`])
  }
  if (evidence.blocked) {
    return blocked(evidence.blocked.reasonCode || 'blocked', evidence.blocked.reasons || ['缺少测试数据'])
  }

  const menu = evidence.menu
  if (menu && menu.outcome !== 'success') {
    return blocked('menu-bootstrap-failed', [
      `菜单初始化未成功：${menu.outcome || 'unknown'}${menu.reason ? `（${menu.reason}）` : ''}`
    ])
  }

  const entry = evidence.entry || {}
  if (!entry.attempted) return blocked('entry-not-attempted', ['未执行父级入口'])
  if (!entry.observed) return failed('parent-page-not-ready', ['父级页面未加载出可操作内容'])

  const nav = evidence.navigation || {}
  if (!nav.attempted) return blocked('entry-absent', [nav.reason || '父级页面没有可用的详情入口'])
  if (!nav.patternMatched) return failed('route-mismatch', [`跳转 URL 不符合预期：${nav.finalUrl || ''}`])
  if (nav.idMatch === false) {
    return failed('id-mismatch', [nav.reason || `URL ID ${nav.actualId || ''} 与接口 ID ${nav.expectedId || ''} 不一致`])
  }
  if (nav.idMatch !== true) {
    return blocked('id-unverified', [nav.reason || '无法确认详情 ID'])
  }

  const response = evidence.response || {}
  if (!response.observed) return failed('detail-api-missing', ['未观察到详情只读接口响应'])
  if (response.httpStatus !== 200) return failed('detail-api-http', [`详情接口 HTTP ${response.httpStatus}`])
  if (response.code !== 0) return failed('detail-api-biz', [`详情接口业务码 ${response.code}`])

  const missing = (profile.requiredTexts || []).filter((text) => !textPresent(evidence.page, text))
  if (missing.length) return failed('required-content-missing', [`页面缺少关键内容：${missing.join('、')}`])
  if (profile.requireSubTableRows && !(evidence.page?.subTableRows > 0)) {
    return failed('sub-table-empty', ['子产品列表未渲染任何真实数据行'])
  }
  if (evidence.page?.failedChecks?.length) {
    return failed('page-check-failed', evidence.page.failedChecks)
  }

  const keyValue = evidence.page?.keyValue
  if (profile.keyField && keyValue?.value && !keyValue.present) {
    return failed('key-value-not-rendered', [
      `详情接口返回 ${profile.keyField}=“${keyValue.value}”，但页面未展示该值`
    ])
  }

  const safety = evidence.safety || {}
  if ((safety.writeCount || 0) > 0) {
    return failed('unexpected-write-request', [`出现 ${safety.writeCount} 个业务写请求`])
  }

  return passed('dynamic-detail-verified')
}

export function isSkippableWp3Result(result) {
  return result?.status === 'BLOCKED'
}

/** 汇总与单条结论保持一致：任一条 FAIL → FAIL，任一条 BLOCKED → BLOCKED。 */
export function aggregateWp3Verdict(results) {
  const list = Array.isArray(results) ? results : []
  const failedItems = list.filter((item) => item.status === 'FAIL')
  const blockedItems = list.filter((item) => item.status === 'BLOCKED')
  const passedItems = list.filter((item) => item.status === 'PASS')
  if (failedItems.length) {
    return failed('wp3-failed', [`${failedItems.length} 条路由 FAIL：${failedItems.map((item) => item.name).join('、')}`])
  }
  if (blockedItems.length) {
    return {
      status: 'BLOCKED',
      reasonCode: 'wp3-partial-blocked',
      reasons: [`${blockedItems.length} 条路由 BLOCKED：${blockedItems.map((item) => item.name).join('、')}`],
      passed: passedItems.length,
      blocked: blockedItems.length,
      failed: 0
    }
  }
  return {
    status: 'PASS',
    reasonCode: 'wp3-all-verified',
    reasons: [],
    passed: passedItems.length,
    blocked: 0,
    failed: 0
  }
}

export function renderWp3Markdown(result) {
  const lines = [
    `# ${result.name}（${result.routeId}）`,
    '',
    `- 结论：**${result.status}** / ${result.reasonCode}`,
    `- 父级入口：\`${result.parentRoute}\``,
    `- 最终 URL：\`${result.navigation?.finalUrl || '-'}\``,
    `- 详情接口：\`${result.response?.url || '-'}\`（HTTP ${result.response?.httpStatus ?? '-'} / code ${result.response?.code ?? '-'}）`,
    `- 耗时：${result.durationMs} ms`,
    ''
  ]
  if (result.reasons?.length) {
    lines.push('## 原因', '', ...result.reasons.map((item) => `- ${item}`), '')
  }
  if (result.menuBootstrap) {
    lines.push('## 菜单初始化', '')
    lines.push(`- 结论：${result.menuBootstrap.outcome || '-'}`)
    lines.push(`- 来源：${result.menuBootstrap.source || '-'}`)
    if (result.menuBootstrap.reason) lines.push(`- 原因：${result.menuBootstrap.reason}`)
    lines.push('')
  }
  if (result.entry) {
    lines.push('## 入口', '')
    lines.push(`- 父级页面：${result.entry.url || '-'}`)
    lines.push(`- 可操作行/卡片：${result.entry.rowCount ?? result.entry.cardCount ?? 0}`)
    if (result.entry.search) lines.push(`- 搜索条件：${result.entry.search}`)
    if (result.entry.scannedApplications !== undefined) {
      lines.push(`- 扫描应用记录：${result.entry.scannedApplications}`)
      lines.push(`- 扫描分页：${result.entry.pagesScanned ?? '-'}`)
      lines.push(`- 检查效益记录：${result.entry.benefitCandidatesChecked ?? '-'}`)
    }
    lines.push('')
  }
  if (result.navigation?.idMatch !== undefined) {
    lines.push('## ID 校验', '')
    lines.push(`- 来源：${result.navigation.source || '-'}`)
    lines.push(`- URL/记录 ID：${result.navigation.actualId || '-'}`)
    lines.push(`- 接口 ID：${result.navigation.expectedId || '-'}`)
    lines.push(`- 结论：${result.navigation.idMatch === true ? '一致' : result.navigation.idMatch === false ? '不一致' : '不可确认'}`)
    lines.push('')
  }
  if (result.page?.requiredTexts?.length) {
    lines.push('## 页面关键内容', '', '| 文本 | 存在 |', '| --- | --- |')
    for (const item of result.page.requiredTexts) lines.push(`| ${item.text} | ${item.present ? '是' : '否'} |`)
    lines.push('')
  }
  if (result.page?.keyValue?.field) {
    lines.push('## 关键数据回显', '')
    lines.push(`- 字段：\`${result.page.keyValue.field}\``)
    lines.push(`- 接口值：${result.page.keyValue.value}`)
    lines.push(`- 页面展示：${result.page.keyValue.present ? '是' : '否'}`)
    lines.push('')
  }
  if (result.safety) {
    lines.push('## 安全', '')
    lines.push(`- 业务写请求：${result.safety.writeCount || 0}`)
    lines.push(`- 非 GET 请求：${result.safety.nonGetRequestCount || 0}`)
    lines.push('')
  }
  if (result.screenshots?.length) {
    lines.push('## 截图', '', ...result.screenshots.map((item) => `- \`${item}\``), '')
  }
  return `${lines.join('\n')}\n`
}