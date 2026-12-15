/**
 * WP4-B：详情页只读验证的纯判定层。
 *
 * 只消费执行器采集到的事实（入口、URL/query、详情接口、字段、附件、Tab、返回、
 * 安全守卫），不访问网络/页面/文件系统。状态仍为 PASS / FAIL / BLOCKED /
 * NOT_APPLICABLE，reasonCode 只细分原因。
 */

import { normalizeFieldValue, blocked, failed, passed } from './chain-kit.mjs'

export function getByPath(source, path) {
  if (!path) return source
  const tokens = String(path)
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean)
  let current = source
  for (const token of tokens) {
    if (current === null || current === undefined) return undefined
    current = current[token]
  }
  return current
}

export function normalizeDetailText(value) {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.map((item) => normalizeDetailText(item)).filter(Boolean).join('、')
  if (typeof value === 'object') return normalizeFieldValue(value)
  return String(value)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function comparable(value) {
  return normalizeDetailText(value).toLowerCase()
}

/** 字段逐项比对；mode=contains 适合富文本/长文本，equals 适合编号/ID。 */
export function comparePageFields(data, actualValues, fields = []) {
  const actual = actualValues && typeof actualValues === 'object' ? actualValues : {}
  const results = (fields || []).map((field) => {
    const expectedRaw = getByPath(data, field.detailKey || field.key)
    const expected = normalizeDetailText(
      typeof field.format === 'function' ? field.format(expectedRaw, data) : expectedRaw
    )
    const actualValue = normalizeDetailText(actual[field.key])
    const mode = field.match || 'contains'
    const required = field.required !== false
    const skipped = expected === '' && field.emptyAs === 'skip'
    let match = true
    if (!skipped && required) {
      if (!actualValue) match = false
      else if (mode === 'equals') match = comparable(actualValue) === comparable(expected)
      else match = comparable(actualValue).includes(comparable(expected))
    }
    return {
      key: field.key,
      label: field.label,
      detailKey: field.detailKey || field.key,
      expected,
      actual: actualValue,
      mode,
      required,
      skipped,
      match
    }
  })
  return {
    fields: results,
    compared: results.filter((item) => !item.skipped).length,
    mismatches: results.filter((item) => !item.skipped && !item.match),
    missingFields: results.filter((item) => !item.skipped && item.required && !item.actual)
  }
}

/** 从详情接口响应中提取附件数组，按文件名去重。 */
export function extractAttachments(data, keys = []) {
  const found = []
  for (const key of keys) {
    const value = getByPath(data, key)
    const list = Array.isArray(value) ? value : (value ? [value] : [])
    for (const item of list) {
      const name = normalizeDetailText(item?.fileName || item?.name || item?.originalName || '')
      if (!name) continue
      found.push({
        name,
        url: item?.downLoadUrl || item?.url || item?.filePath || '',
        size: item?.fileSize ?? null,
        id: item?.id || item?.fileId || ''
      })
    }
  }
  const byName = new Map()
  for (const item of found) if (!byName.has(item.name)) byName.set(item.name, item)
  return [...byName.values()]
}

export function compareAttachments(expected, actualNames = [], links = []) {
  const normalizedActual = actualNames.map(normalizeDetailText).filter(Boolean)
  const missing = expected.filter((item) => !normalizedActual.some((name) => name.includes(item.name) || item.name.includes(name)))
  const extra = normalizedActual.filter((name) => !expected.some((item) => name.includes(item.name) || item.name.includes(name)))
  const invalidLinks = links.filter((item) => !item || !String(item).trim())
  return {
    expectedCount: expected.length,
    actualCount: normalizedActual.length,
    matched: missing.length === 0 && normalizedActual.length === expected.length,
    missing,
    extra,
    invalidLinks
  }
}

const STATUS_KEYS = ['PASS', 'FAIL', 'BLOCKED', 'NOT_APPLICABLE']

/**
 * @param {object} cfg 页面配置
 * @param {object} obs 执行器观测
 */
export function classifyDetailPage(cfg, obs = {}) {
  const expected = [
    '真实父级入口可进入详情页',
    `URL/query 参数符合 ${cfg.path}`,
    `详情接口 ${cfg.detailApi?.method || ''} ${cfg.detailApi?.path || ''} 成功`,
    'URL/请求中的 ID 与父级记录一致',
    '接口字段与页面字段逐项一致',
    '附件名称/数量/下载入口一致',
    'Tab 与详情分组可切换',
    '返回行为回到真实父级'
  ]

  const menu = obs.menuBootstrap || {}
  if (menu.outcome && menu.outcome !== 'success') {
    return blocked('menu-bootstrap-failed', [
      `菜单初始化未成功：${menu.outcome}${menu.error ? `（${menu.error}）` : ''}`
    ], expected)
  }

  const entry = obs.entry || {}
  if (entry.blocked) return blocked(entry.reasonCode || 'entry-blocked', entry.reasons || ['真实入口不可用'], expected)
  if (!entry.observed) return failed('entry-not-observed', entry.reasons || ['未从真实父级进入详情页'], expected)
  if (entry.clicked === false && entry.reasonCode !== 'no-parent-entry') {
    return failed('entry-not-clicked', entry.reasons || ['父级入口点击失败'], expected)
  }

  const navigation = obs.navigation || {}
  if (navigation.matched === false) {
    return failed('url-param-mismatch', navigation.reasons || ['详情 URL 或 query 参数不符合预期'], expected)
  }
  if (navigation.idMatch === false) {
    return failed('detail-id-mismatch', navigation.reasons || ['详情 URL/请求 ID 与父级记录不一致'], expected)
  }

  const api = obs.api || {}
  if (!api.observed) {
    return api.blocked
      ? blocked('policy-blocked', [`详情接口被只读请求策略拦截：${api.blockedUrl || ''}`], expected)
      : failed('detail-api-not-observed', [`未观察到详情接口 ${cfg.detailApi?.method || ''} ${cfg.detailApi?.path || ''}`], expected)
  }
  if (api.httpStatus !== 200) return failed('detail-api-http', [`详情接口 HTTP ${api.httpStatus}`], expected)
  if (api.code !== 0) return failed('detail-api-biz', [`详情接口业务码 ${api.code}${api.msg ? `（${api.msg}）` : ''}`], expected)
  if (api.idMatch === false) return failed('detail-id-mismatch', api.idReasons || ['详情请求 ID 与父级记录不一致'], expected)

  const fields = obs.fields || {}
  if (!fields.applicable) {
    // 页面确实没有可枚举字段时允许 N/A；配置了字段却未采集则视为失败。
    if ((cfg.fields || []).length) return failed('fields-not-collected', ['详情页字段未采集'], expected)
  } else {
    if (fields.mismatches?.length) {
      return failed('detail-field-mismatch', [
        `${fields.mismatches.length} 个字段与接口不一致`,
        ...fields.mismatches.slice(0, 5).map((item) => `${item.label}：接口“${item.expected}” / 页面“${item.actual}”`)
      ], expected)
    }
    if (fields.missingFields?.length) {
      return failed('detail-field-missing', [
        `页面缺少字段：${fields.missingFields.map((item) => item.label).join('、')}`
      ], expected)
    }
  }

  const attachments = obs.attachments || {}
  if (attachments.applicable) {
    if (attachments.missing?.length) {
      return failed('attachment-missing', [
        `页面缺少附件：${attachments.missing.map((item) => item.name).join('、')}`
      ], expected)
    }
    if (!attachments.matched) {
      return failed('attachment-mismatch', [
        `接口 ${attachments.expectedCount} 个附件 / 页面 ${attachments.actualCount} 个`,
        ...(attachments.extra || []).slice(0, 5).map((name) => `页面多出：${name}`)
      ], expected)
    }
    if (attachments.invalidLinks?.length) {
      return failed('attachment-link-invalid', ['附件缺少可用下载地址'], expected)
    }
    if (attachments.downloadStatus === 'FAIL') {
      return failed('attachment-download-failed', attachments.downloadReasons || ['附件点击后未触发下载'], expected)
    }
  }

  const tables = obs.tables || {}
  if (tables.applicable && tables.failures?.length) {
    return failed('table-mismatch', tables.failures, expected)
  }

  const tabs = obs.tabs || {}
  if (tabs.applicable && tabs.failures?.length) {
    return failed('tab-mismatch', tabs.failures, expected)
  }

  const back = obs.back || {}
  if (back.applicable && back.returned === false) {
    return failed('back-not-returned', [back.reason || '点击返回后未回到父级页面'], expected)
  }

  const safety = obs.safety || {}
  if ((safety.writeCount || 0) > 0) {
    return failed('unexpected-write-request', [`出现 ${safety.writeCount} 个业务写请求`], expected)
  }

  if (entry.reasonCode === 'no-parent-entry') {
    return blocked('no-parent-entry', entry.reasons || ['源码中不存在该路由的真实父级入口'], expected)
  }

  return passed('detail-verified', expected)
}

export function aggregateDetailVerdict(results = []) {
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_APPLICABLE: 0 }
  for (const item of results) if (counts[item.status] !== undefined) counts[item.status] += 1
  const failedPages = results.filter((item) => item.status === 'FAIL').map((item) => item.routeId)
  const blockedPages = results.filter((item) => item.status === 'BLOCKED').map((item) => item.routeId)
  const status = counts.FAIL > 0 ? 'FAIL' : (counts.BLOCKED > 0 ? 'BLOCKED' : (counts.PASS > 0 ? 'PASS' : 'NOT_APPLICABLE'))
  return {
    status,
    reasonCode: status === 'PASS' ? 'all-details-verified' : `${status.toLowerCase()}-present`,
    total: results.length,
    counts,
    failedPages,
    blockedPages
  }
}

export function renderDetailMarkdown(result) {
  const lines = [
    `# ${result.name}（${result.routeId}）详情页验证`,
    '',
    `- 结论：**${result.status}** / ${result.reasonCode}`,
    `- 路径：\`${result.path}\``,
    `- 入口：${result.entry?.mode || '-'}，父级 \`${result.entry?.parentPath || '-'}\``,
    `- URL：\`${result.navigation?.finalUrl || '-'}\``,
    `- 详情接口：\`${result.api?.method || '-'} ${result.api?.url || result.api?.path || '-'}\``,
    `- HTTP / 业务码：${result.api?.httpStatus ?? '-'} / ${result.api?.code ?? '-'}`,
    `- 耗时：${result.durationMs} ms`,
    ''
  ]
  if (result.reasons?.length) {
    lines.push('## 原因', '', ...result.reasons.map((item) => `- ${item}`), '')
  }
  if (result.fields?.applicable) {
    lines.push('## 字段比对', '', '| 字段 | 接口值 | 页面值 | 结果 |', '| --- | --- | --- | --- |')
    for (const field of result.fields.fields || []) {
      lines.push(`| ${field.label} | ${String(field.expected).replace(/\|/g, '\\|')} | ${String(field.actual).replace(/\|/g, '\\|')} | ${field.match ? '一致' : '不一致'} |`)
    }
    lines.push('')
  }
  if (result.attachments?.applicable) {
    lines.push('## 附件', '')
    lines.push(`- 接口 ${result.attachments.expectedCount} 个 / 页面 ${result.attachments.actualCount} 个；一致：${result.attachments.matched ? '是' : '否'}`)
    lines.push(`- 下载验证：${result.attachments.downloadStatus || 'NOT_APPLICABLE'}`)
    if (result.attachments.missing?.length) lines.push(`- 缺失：${result.attachments.missing.map((item) => item.name).join('、')}`)
    lines.push('')
  }
  if (result.tabs?.applicable) {
    lines.push('## Tab', '')
    lines.push(`- 预期：${(result.tabs.expected || []).join('、')}`)
    lines.push(`- 实际：${(result.tabs.clicked || []).join('、')}`)
    lines.push('')
  }
  lines.push('## 能力结论', '')
  lines.push('| 能力 | 结论 | 原因 |')
  lines.push('| --- | --- | --- |')
  for (const [name, facet] of Object.entries(result.facets || {})) {
    lines.push(`| ${name} | ${facet.status} | ${(facet.reasons || []).join('；').replace(/\|/g, '\\|') || '-' } |`)
  }
  lines.push('')
  if (result.screenshots?.length) {
    lines.push('## 截图', '', ...result.screenshots.map((shot) => `- \`${shot}\``), '')
  }
  return `${lines.join('\n')}\n`
}