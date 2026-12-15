/**
 * WP4-D：21 个特殊页面（自定义 / 看板 / 业务流程）只读验证的纯判定层。
 *
 * 只消费执行器采集的事实：入口、最终 URL、核心区块、组件、查询接口、图表渲染、
 * 流程节点与操作按钮、JS 异常、请求守卫决策。
 */

import { normalizeFieldValue, blocked, failed, passed } from './chain-kit.mjs'

export function normalizeText(value) {
  return String(value ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function checkContent(cfg, facts = {}) {
  const text = normalizeText(facts.bodyText)
  const missingTexts = (cfg.expectedTexts || []).filter((item) => !text.includes(item))
  const tooShort = Number(facts.textLength || 0) < Number(cfg.minTextLength || 0)
  const tableFailures = cfg.tables ? (Number(facts.tables || 0) >= Number(cfg.tables) ? [] : [`表格 ${facts.tables || 0} 个，低于预期 ${cfg.tables} 个`]) : []
  const rowFailures = cfg.minRows ? (Number(facts.rows || 0) >= Number(cfg.minRows) ? [] : [`数据行 ${facts.rows || 0} 行，低于预期 ${cfg.minRows} 行`]) : []
  const buttonText = (facts.buttons || []).map((item) => normalizeText(item.text ?? item))
  const missingButtons = (cfg.buttons || []).filter((label) => !buttonText.some((item) => item === normalizeText(label) || item.includes(normalizeText(label))))
  return {
    ok: missingTexts.length === 0 && !tooShort && tableFailures.length === 0 && rowFailures.length === 0 && missingButtons.length === 0,
    missingTexts,
    tooShort,
    textLength: Number(facts.textLength || 0),
    minTextLength: Number(cfg.minTextLength || 0),
    tableFailures,
    rowFailures,
    missingButtons
  }
}

export function checkComponents(cfg, facts = {}) {
  const checks = (cfg.components || []).map((component) => {
    const count = Number(facts.componentCounts?.[component.selector] ?? 0)
    return { name: component.name, selector: component.selector, min: Number(component.min || 1), count, ok: count >= Number(component.min || 1) }
  })
  return { checks, failures: checks.filter((item) => !item.ok) }
}

export function checkApiResults(expectedApis = [], observed = []) {
  const results = (expectedApis || []).map((expected) => {
    const hit = (observed || []).find((item) => {
      if (expected.method && String(item.method).toUpperCase() !== String(expected.method).toUpperCase()) return false
      const url = String(item.url || '')
      return expected.match === 'prefix' ? url.includes(expected.path) : url.split('?')[0].endsWith(expected.path)
    })
    return {
      key: expected.key || expected.path,
      method: expected.method || 'GET',
      path: expected.path,
      required: expected.required !== false,
      observed: Boolean(hit),
      httpStatus: hit?.httpStatus ?? null,
      code: hit?.code ?? null,
      url: hit?.url || '',
      dataEmpty: hit?.dataEmpty ?? null
    }
  })
  return {
    results,
    missing: results.filter((item) => item.required && !item.observed),
    httpFailures: results.filter((item) => item.observed && item.httpStatus !== 200),
    bizFailures: results.filter((item) => item.observed && item.httpStatus === 200 && item.code !== 0),
    emptyData: results.filter((item) => item.observed && item.code === 0 && item.dataEmpty)
  }
}

function collectNumbers(value, out = [], depth = 0) {
  if (depth > 3 || out.length >= 40) return out
  if (typeof value === 'number' && Number.isFinite(value)) out.push(value)
  else if (Array.isArray(value)) for (const item of value.slice(0, 20)) collectNumbers(item, out, depth + 1)
  else if (value && typeof value === 'object') for (const item of Object.values(value)) collectNumbers(item, out, depth + 1)
  return out
}

/** 看板指标对应：接口里的数字是否至少有一个以原文/千分位形式出现在页面正文。 */
export function checkMetricCorrespondence(apiData, pageText) {
  const numbers = [...new Set(collectNumbers(apiData).filter((value) => Math.abs(value) >= 1))]
  if (!numbers.length) return { applicable: false, checked: 0, matched: 0, samples: [] }
  const text = normalizeText(pageText)
  const samples = []
  for (const value of numbers.slice(0, 30)) {
    const raw = String(Number.isInteger(value) ? value : Number(value.toFixed(2)))
    const formatted = Number(raw).toLocaleString('en-US')
    if (text.includes(raw) || text.includes(formatted)) samples.push(raw)
  }
  return { applicable: true, checked: Math.min(numbers.length, 30), matched: samples.length, samples: samples.slice(0, 8) }
}

export function checkCharts(cfg, facts = {}) {
  const expected = Number(cfg.charts?.min || 0)
  if (!expected) return { applicable: false, chartCount: 0, rendered: 0, ok: true }
  const chartCount = Number(facts.canvases || 0) + Number(facts.svgsRendered || 0)
  const rendered = Number(facts.canvasesRendered || 0) + Number(facts.svgsRendered || 0)
  return { applicable: true, chartCount, rendered, expected, ok: rendered >= expected }
}

export function checkFlow(cfg, facts = {}) {
  if (!cfg.flow) return { applicable: false }
  const nodes = Number(facts.flowNodes || 0)
  const actions = facts.flowActions || []
  const statusTexts = (cfg.flow.statusTexts || []).filter((item) => !normalizeText(facts.bodyText).includes(item))
  const nodeOk = !cfg.flow.minNodes || nodes >= Number(cfg.flow.minNodes)
  const actionOk = !cfg.flow.requireActions || actions.length > 0
  return {
    applicable: true,
    nodeCount: nodes,
    actionCount: actions.length,
    actions,
    missingStatusTexts: statusTexts,
    ok: nodeOk && actionOk && statusTexts.length === 0,
    failures: [
      ...(nodeOk ? [] : [`流程节点 ${nodes} 个，低于预期 ${cfg.flow.minNodes} 个`]),
      ...(actionOk ? [] : ['页面没有渲染流程操作按钮']),
      ...statusTexts.map((item) => `缺少流程状态文案：${item}`)
    ]
  }
}

export function classifySpecialPage(cfg, obs = {}) {
  const expected = [
    '页面正常打开且未被重定向到登录页',
    '核心区域与主要组件正常显示',
    '主要查询接口成功并返回有效数据',
    '图表/流程节点真实渲染',
    '没有影响页面功能的 JavaScript 异常',
    '没有出现业务写请求'
  ]
  if (obs.menuBootstrap && obs.menuBootstrap.outcome !== 'success') {
    return blocked('menu-bootstrap-failed', [`菜单初始化未成功：${obs.menuBootstrap.outcome}`], expected)
  }
  if (obs.blocked) return blocked(obs.blocked.reasonCode || 'blocked', obs.blocked.reasons || ['页面验证被阻塞'], expected)

  const open = obs.open || {}
  if (open.loginRedirect) return failed('login-redirect', [`页面被重定向到登录页：${open.finalUrl || ''}`], expected)
  if (!open.ok) return failed('page-not-opened', open.reasons || [`页面未正常打开：${open.finalUrl || ''}`], expected)
  if ((obs.safety?.writeCount || 0) > 0) return failed('unexpected-write-request', [`出现 ${obs.safety.writeCount} 个业务写请求`], expected)

  const content = obs.content || {}
  if (!content.ok) {
    const reasons = []
    if (content.missingTexts?.length) reasons.push(`缺少核心内容：${content.missingTexts.join('、')}`)
    if (content.tooShort) reasons.push(`正文仅 ${content.textLength} 字，低于 ${content.minTextLength} 字`)
    if (content.tableFailures?.length) reasons.push(...content.tableFailures)
    if (content.rowFailures?.length) reasons.push(...content.rowFailures)
    if (content.missingButtons?.length) reasons.push(`缺少操作按钮：${content.missingButtons.join('、')}`)
    return failed('page-content-missing', reasons, expected)
  }

  const components = obs.components || {}
  if ((components.failures || []).length) {
    return failed('component-missing', components.failures.map((item) => `${item.name}（${item.selector}）实际 ${item.count}，低于 ${item.min}`), expected)
  }

  const apis = obs.apis || {}
  if ((apis.missing || []).length) {
    return failed('query-api-not-observed', apis.missing.map((item) => `未捕获 ${item.method} ${item.path}`), expected)
  }
  if ((apis.httpFailures || []).length) {
    return failed('query-api-http', apis.httpFailures.map((item) => `${item.path} HTTP ${item.httpStatus}`), expected)
  }
  if ((apis.bizFailures || []).length) {
    return failed('query-api-biz', apis.bizFailures.map((item) => `${item.path} code ${item.code}`), expected)
  }

  if ((obs.apis?.emptyData || []).length && cfg.requireApiData) {
    return failed('query-api-empty', obs.apis.emptyData.map((item) => `${item.path} 返回空数据`), expected)
  }

  const charts = obs.charts || {}
  if (charts.applicable && !charts.ok) {
    return failed('chart-not-rendered', [`图表容器 ${charts.chartCount} 个，实际渲染 ${charts.rendered} 个，低于预期 ${charts.expected}`], expected)
  }
  const metric = obs.metric || {}
  if (cfg.metricCorrespondence && metric.applicable && metric.matched === 0) {
    return failed('metric-not-corresponding', [`接口返回 ${metric.checked} 个数值，页面正文未出现任何对应值`], expected)
  }

  const flow = obs.flow || {}
  if (flow.applicable && !flow.ok) {
    return failed('flow-not-rendered', flow.failures, expected)
  }

  if ((obs.jsErrors || []).length) return failed('page-js-error', obs.jsErrors.slice(0, 3), expected)

  return passed(`${cfg.specialType || 'special'}-verified`, expected)
}

export function aggregateSpecialVerdict(results = []) {
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_APPLICABLE: 0 }
  for (const item of results) if (counts[item.status] !== undefined) counts[item.status] += 1
  const status = counts.FAIL > 0 ? 'FAIL' : (counts.BLOCKED > 0 ? 'BLOCKED' : (counts.PASS > 0 ? 'PASS' : 'NOT_APPLICABLE'))
  return {
    status,
    reasonCode: status === 'PASS' ? 'all-special-verified' : `${status.toLowerCase()}-present`,
    total: results.length,
    counts,
    failedPages: results.filter((item) => item.status === 'FAIL').map((item) => item.routeId),
    blockedPages: results.filter((item) => item.status === 'BLOCKED').map((item) => item.routeId),
    byType: ['custom', 'dashboard', 'business'].reduce((acc, type) => {
      const rows = results.filter((item) => item.specialType === type)
      acc[type] = {
        total: rows.length,
        PASS: rows.filter((item) => item.status === 'PASS').length,
        FAIL: rows.filter((item) => item.status === 'FAIL').length,
        BLOCKED: rows.filter((item) => item.status === 'BLOCKED').length,
        NOT_APPLICABLE: rows.filter((item) => item.status === 'NOT_APPLICABLE').length
      }
      return acc
    }, {})
  }
}

export function renderSpecialMarkdown(result) {
  const lines = [
    `# ${result.name}（${result.routeId}）特殊页面验证`,
    '',
    `- 结论：**${result.status}** / ${result.reasonCode}`,
    `- 类型：${result.specialType}`,
    `- 最终 URL：\`${result.open?.finalUrl || '-'}\``,
    `- 入口：${result.entry?.mode || '-'}${result.entry?.parentPath ? `，父级 \`${result.entry.parentPath}\`` : ''}`,
    `- 正文长度：${result.open?.textLength ?? '-'}`,
    `- 查询接口：${(result.apis?.results || []).filter((item) => item.observed).length}/${(result.apis?.results || []).length} 已观测`,
    `- 图表：${result.charts?.applicable ? `${result.charts.rendered}/${result.charts.chartCount}` : '不适用'}`,
    `- 流程节点/动作：${result.flow?.applicable ? `${result.flow.nodeCount}/${result.flow.actionCount}` : '不适用'}`,
    `- 业务写请求：${result.safety?.writeCount ?? 0}`,
    `- 耗时：${result.durationMs} ms`,
    ''
  ]
  if (result.reasons?.length) lines.push('## 原因', '', ...result.reasons.map((item) => `- ${item}`), '')
  if (result.apis?.results?.length) {
    lines.push('## 查询接口', '', '| 接口 | 观测 | HTTP | code | 数据 |', '| --- | --- | --- | --- | --- |')
    for (const item of result.apis.results) {
      lines.push(`| \`${item.method} ${item.path}\` | ${item.observed ? '是' : '否'} | ${item.httpStatus ?? '-'} | ${item.code ?? '-'} | ${item.dataEmpty === null ? '-' : (item.dataEmpty ? '空' : '有数据')} |`)
    }
    lines.push('')
  }
  if (result.components?.checks?.length) {
    lines.push('## 组件', '', '| 名称 | 选择器 | 实际 | 预期 | 结果 |', '| --- | --- | --- | --- | --- |')
    for (const item of result.components.checks) lines.push(`| ${item.name} | \`${item.selector}\` | ${item.count} | ${item.min} | ${item.ok ? '通过' : '不通过'} |`)
    lines.push('')
  }
  if (result.flow?.applicable) {
    lines.push('## 流程', '', `- 节点：${result.flow.nodeCount}，缺失状态文案：${result.flow.missingStatusTexts.join('、') || '无'}`)
    lines.push(`- 操作按钮：${result.flow.actions.map((item) => `${item.text}${item.disabled ? '（禁用）' : ''}`).join('、') || '无'}`)
    lines.push('')
  }
  if (result.screenshots?.length) lines.push('## 截图', '', ...result.screenshots.map((shot) => `- \`${shot}\``), '')
  return `${lines.join('\n')}\n`
}