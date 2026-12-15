import { blocked, failed, passed } from './chain-kit.mjs'

/**
 * Day 5 / WP3：剩余动态路由的真实入口与只读验证配置。
 *
 * 这里只描述“从哪个真实父级页面进入、进入后必须看到什么、必须命中哪个只读接口”，
 * 不描述点击细节；点击编排在 site/lib/wp3-chain.ts，避免配置膨胀成通用流程引擎。
 */
export const WP3_ROUTES = [
  {
    key: 'achievementFair',
    routeId: 'web.achievementFairDetail',
    name: '成果集市详情',
    parentRoute: '/achievementfair',
    navigationPattern: /\/achievementFair\/detail\/[^/?#]+/i,
    apiPattern: /\/api\/outcome\/detail\/[^/?#]+/,
    apiMethod: 'GET',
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
    requiredTexts: ['成果标签', '共找到'],
    keyField: '[0].outcomeName',
    mode: 'card',
    requireQuery: ['areaName', 'areaType']
  },
  {
    key: 'detailOutcome',
    routeId: 'platform.DetailOutcome',
    name: '我的成果详情',
    parentRoute: '/myoutcome',
    navigationPattern: /\/detailOutcome\/[^/?#]+/i,
    apiPattern: /\/api\/outcome\/detail\/[^/?#]+/,
    apiMethod: 'GET',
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
    navigationPattern: /\/productManage\/detail\/[^/?#]+/i,
    apiPattern: /\/api\/sys\/product\/productInfoImportDetail\/[^/?#]+/,
    apiMethod: 'GET',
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
    navigationPattern: /\/revolutionManage\/detail\/[^/?#]+/i,
    apiPattern: /\/api\/sys\/innovation\/onTheJobInnovationImportDetail\/[^/?#]+/,
    apiMethod: 'GET',
    requiredTexts: ['在岗革新成果信息', '项目成员信息'],
    keyField: 'resultName',
    mode: 'row'
  },
  {
    key: 'flowconfig',
    routeId: 'platform.Flowconfig',
    name: '流程配置',
    parentRoute: '/lineManage',
    navigationPattern: /\/flowconfig\/[^/?#]+/i,
    apiPattern: /\/api\/flow\/design\/detail\/[^/?#]+/,
    apiMethod: 'GET',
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
    navigationPattern: /\/DetailsBusiness\/[^/?#]+/i,
    apiPattern: /\/api\/businessOpportunity\/queryBusinessOpportunity\/[^/?#]+/,
    apiMethod: 'GET',
    requiredTexts: ['基础信息', '转化进展', '结项信息'],
    keyField: 'opportunityName',
    mode: 'row'
  },
  {
    key: 'businessFinish',
    routeId: 'platform.BusinessFinish',
    name: '商机结项',
    parentRoute: '/businessManage',
    navigationPattern: /\/businessFinish\/[^/?#]+/i,
    apiPattern: /\/api\/businessOpportunity\/queryBusinessOpportunity\/[^/?#]+/,
    apiMethod: 'GET',
    requiredTexts: ['结项信息', '结项证明材料'],
    keyField: 'opportunityName',
    mode: 'search-row'
  },
  {
    key: 'flowTrack',
    routeId: 'platform.FlowTrack',
    name: '流程跟踪',
    parentRoute: '/myapplication',
    navigationPattern: /\/flowTrack(?:\/[^/?#]+)?/i,
    apiPattern: /\/api\/sys\/application\/[^/?#]+\/detail(?:\/|$)/,
    apiMethod: 'GET',
    requiredTexts: ['流程', '跟踪'],
    mode: 'profit-track'
  }
]

export function getWp3Route(key) {
  return WP3_ROUTES.find((item) => item.key === key) || null
}

function textPresent(page, text) {
  return Boolean(page?.requiredTexts?.find((item) => item.text === text)?.present)
}

/**
 * WP3 统一裁决。入口页本身不可用才 FAIL；父级页面没有可操作数据记 BLOCKED，
 * 不把“没有数据”伪装成“页面通过”，也不通过猜 URL 绕过真实入口。
 */
export function classifyWp3(profile, evidence = {}) {
  if (evidence.executionError) {
    return failed('execution-error', [`执行异常：${evidence.executionError}`])
  }
  if (evidence.blocked) {
    return blocked(evidence.blocked.reasonCode || 'blocked', evidence.blocked.reasons || ['缺少测试数据'])
  }

  const entry = evidence.entry || {}
  if (!entry.attempted) return blocked('entry-not-attempted', ['未执行父级入口'])
  if (!entry.observed) return failed('parent-page-not-ready', ['父级页面未加载出可操作内容'])

  const nav = evidence.navigation || {}
  if (!nav.attempted) return blocked('entry-absent', [nav.reason || '父级页面没有可用的详情入口'])
  if (!nav.patternMatched) return failed('route-mismatch', [`跳转 URL 不符合预期：${nav.finalUrl || ''}`])
  if (nav.idMatch === false) {
    return failed('id-mismatch', [`URL ID ${nav.actualId || ''} 与接口 ID ${nav.expectedId || ''} 不一致`])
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
      status: passedItems.length ? 'PASS' : 'BLOCKED',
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
  if (result.entry) {
    lines.push('## 入口', '')
    lines.push(`- 父级页面：${result.entry.url || '-'}`)
    lines.push(`- 可操作行/卡片：${result.entry.rowCount ?? result.entry.cardCount ?? 0}`)
    if (result.entry.search) lines.push(`- 搜索条件：${result.entry.search}`)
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