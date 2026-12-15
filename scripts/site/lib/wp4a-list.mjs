/**
 * WP4-A 全站列表页功能测试的纯判定层。
 *
 * 状态语义：
 * - PASS：该能力真实执行并通过；
 * - FAIL：页面/接口/查询/重置/分页/行操作执行后结果不符合预期；
 * - BLOCKED：没有可用数据、没有权限或接口未被策略放行，无法证明通过；
 * - NOT_APPLICABLE：页面本身不具备该能力（无查询区、无第二页、非列表页等）。
 *
 * 任何结构巡检结果都不能直接当作功能测试 PASS。
 */

export const LIST_FACETS = ['open', 'table', 'query', 'reset', 'pagination', 'rowAction']

export function facet(status, reasonCode = '', reasons = []) {
  return {
    status,
    reasonCode,
    reasons: Array.isArray(reasons) ? reasons : [String(reasons)]
  }
}

export function passFacet(reasonCode = 'ok', reasons = []) {
  return facet('PASS', reasonCode, reasons)
}

export function failFacet(reasonCode, reasons) {
  return facet('FAIL', reasonCode, reasons)
}

export function blockedFacet(reasonCode, reasons) {
  return facet('BLOCKED', reasonCode, reasons)
}

export function naFacet(reasonCode = 'not-applicable', reasons = []) {
  return facet('NOT_APPLICABLE', reasonCode, reasons)
}

/**
 * 汇总单页结论。FAIL 优先，其次 BLOCKED，最后 PASS。
 * 某个能力 N/A 不影响整页 PASS，但会在 facets 中单独保留。
 */
export function classifyListPage(profile, observation = {}) {
  if (profile?.notList) {
    return {
      status: 'NOT_APPLICABLE',
      reasonCode: 'not-a-list-page',
      reasons: [profile.note || '该路由不是列表页'],
      facets: Object.fromEntries(LIST_FACETS.map((name) => [name, naFacet('not-a-list-page')]))
    }
  }
  if (observation.executionError) {
    return {
      status: 'FAIL',
      reasonCode: 'execution-error',
      reasons: [`执行异常：${observation.executionError}`],
      facets: observation.facets || {}
    }
  }
  if (observation.blocked) {
    return {
      status: 'BLOCKED',
      reasonCode: observation.blocked.reasonCode || 'blocked',
      reasons: observation.blocked.reasons || ['缺少测试数据'],
      facets: observation.facets || {}
    }
  }

  const facets = observation.facets || {}
  const entries = Object.entries(facets)
  const failed = entries.filter(([, value]) => value?.status === 'FAIL')
  const blocked = entries.filter(([, value]) => value?.status === 'BLOCKED')
  const passed = entries.filter(([, value]) => value?.status === 'PASS')
  const applicable = entries.filter(([, value]) => value?.status !== 'NOT_APPLICABLE')

  if (failed.length) {
    return {
      status: 'FAIL',
      reasonCode: `${failed[0][0]}-failed`,
      reasons: failed.flatMap(([name, value]) => (value.reasons || []).map((text) => `${name}: ${text}`)),
      facets
    }
  }
  if (blocked.length) {
    return {
      status: 'BLOCKED',
      reasonCode: `${blocked[0][0]}-blocked`,
      reasons: blocked.flatMap(([name, value]) => (value.reasons || []).map((text) => `${name}: ${text}`)),
      facets
    }
  }
  if (!applicable.length) {
    return {
      status: 'NOT_APPLICABLE',
      reasonCode: 'no-applicable-capability',
      reasons: ['页面没有可执行的功能测试能力'],
      facets
    }
  }
  return {
    status: 'PASS',
    reasonCode: 'list-functional-verified',
    reasons: [],
    facets,
    passedFacets: passed.map(([name]) => name)
  }
}

export function aggregateListVerdict(results) {
  const list = Array.isArray(results) ? results : []
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_APPLICABLE: 0 }
  for (const item of list) {
    if (counts[item.status] !== undefined) counts[item.status] += 1
  }
  const failed = list.filter((item) => item.status === 'FAIL')
  const blocked = list.filter((item) => item.status === 'BLOCKED')
  const status = failed.length ? 'FAIL' : blocked.length ? 'BLOCKED' : counts.PASS ? 'PASS' : 'NOT_APPLICABLE'
  return {
    status,
    reasonCode: status === 'FAIL' ? 'wp4a-failed' : status === 'BLOCKED' ? 'wp4a-blocked' : status === 'PASS' ? 'wp4a-verified' : 'wp4a-not-applicable',
    counts,
    total: list.length,
    failedPages: failed.map((item) => item.routeId),
    blockedPages: blocked.map((item) => item.routeId)
  }
}

function fieldText(record, key) {
  if (!record || !key) return ''
  let value = record
  for (const part of String(key).match(/\[(\d+)\]|[^.]+/g) || []) {
    if (value === null || value === undefined) return ''
    value = part.startsWith('[') ? value[Number(part.slice(1, -1))] : value[part]
  }
  if (Array.isArray(value)) return value.map((item) => String(item ?? '')).join(',')
  if (value && typeof value === 'object') return JSON.stringify(value)
  return value === null || value === undefined ? '' : String(value)
}

/** 从真实记录提取查询值；跳过空值和过长值，避免把 ID 拼进标题输入框。 */
export function pickQueryValue(records, recordKey, maxLength = 80) {
  const list = Array.isArray(records) ? records : []
  for (const record of list) {
    const value = fieldText(record, recordKey).trim()
    if (!value || value === '-') continue
    if (value.length > maxLength) continue
    return value
  }
  return ''
}

/** 查询结果必须与查询值一致（包含匹配，兼容后端模糊查询）。 */
export function queryResultsMatch(records, recordKey, queryValue) {
  const list = Array.isArray(records) ? records : []
  if (!queryValue) return { matched: false, checked: 0, mismatches: [] }
  const needle = String(queryValue).toLowerCase()
  const mismatches = []
  let checked = 0
  for (const record of list) {
    const value = fieldText(record, recordKey).toLowerCase()
    checked += 1
    if (!value.includes(needle)) mismatches.push({ actual: fieldText(record, recordKey) })
  }
  return { matched: mismatches.length === 0 && checked > 0, checked, mismatches: mismatches.slice(0, 5) }
}

function normalizedText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/** UI 表格的查询列必须逐行包含查询值；空单元格同样算不匹配。 */
export function uiQueryResultsMatch(values, queryValue) {
  const list = Array.isArray(values) ? values : []
  if (!queryValue) return { matched: false, checked: 0, mismatches: [] }
  const needle = String(queryValue).toLowerCase()
  const mismatches = []
  let checked = 0
  for (const value of list) {
    const text = normalizedText(value)
    checked += 1
    if (!text || !text.toLowerCase().includes(needle)) mismatches.push({ actual: text })
  }
  return { matched: mismatches.length === 0 && checked > 0, checked, mismatches: mismatches.slice(0, 5) }
}

/**
 * 表格实际渲染行数必须与接口当前页记录数一致。
 * 树表（组织/标签/菜单）会把子节点展开成额外行，只要求有真实行，不强行等值。
 */
export function tableRowCountConsistent({ uiRowCount, apiRecordCount, treeTable = false }) {
  const ui = Number(uiRowCount) || 0
  const api = Number(apiRecordCount) || 0
  if (treeTable) {
    return { consistent: ui > 0, expected: null, difference: ui - api, treeTable: true }
  }
  return { consistent: api > 0 && ui === api, expected: api, difference: ui - api, treeTable: false }
}

/** 重置必须把列表恢复成查询前的真实基线，而不只是清空输入框。 */
export function resetRestored({ baseline, after }) {
  const base = baseline || {}
  const current = after || {}
  const baseRows = Number(base.rowCount) || 0
  const currentRows = Number(current.rowCount) || 0
  const baseTotal = base.total === null || base.total === undefined ? null : Number(base.total)
  const currentTotal = current.total === null || current.total === undefined ? null : Number(current.total)
  const checks = {
    rowCount: baseRows > 0 && currentRows === baseRows,
    firstRow: Boolean(normalizedText(base.firstRowText)) && normalizedText(current.firstRowText) === normalizedText(base.firstRowText),
    total: baseTotal === null || currentTotal === null ? true : currentTotal === baseTotal
  }
  const mismatches = []
  if (!checks.rowCount) mismatches.push(`行数未恢复：基线 ${baseRows} / 重置后 ${currentRows}`)
  if (!checks.firstRow) mismatches.push(`首行未恢复：基线“${normalizedText(base.firstRowText).slice(0, 60)}” / 重置后“${normalizedText(current.firstRowText).slice(0, 60)}”`)
  if (!checks.total) mismatches.push(`总数未恢复：基线 ${baseTotal} / 重置后 ${currentTotal}`)
  return { restored: mismatches.length === 0, checks, mismatches }
}

/** 第二页请求必须显式携带页码 2，且页大小与第一页一致。
 * @param {{ request?: any, expectedPage?: number, firstPageSize?: number|null }} input
 */
export function paginationRequestCheck({ request, expectedPage = 2, firstPageSize = null }) {
  const params = request && typeof request === 'object' ? request : {}
  const pageKeys = ['pageNumber', 'pageNum', 'current', 'page']
  const sizeKeys = ['pageSize', 'size', 'limit']
  const pageKey = pageKeys.find((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
  const sizeKey = sizeKeys.find((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
  const pageNumber = pageKey ? Number(params[pageKey]) : null
  const pageSize = sizeKey ? Number(params[sizeKey]) : null
  const reasons = []
  if (!pageKey) reasons.push('第二页请求未携带可识别的页码参数（pageNumber/pageNum/current/page）')
  else if (pageNumber !== expectedPage) reasons.push(`第二页请求页码为 ${Number.isNaN(pageNumber) ? String(params[pageKey]) : pageNumber}`)
  if (firstPageSize !== null && firstPageSize !== undefined && pageSize !== null && pageSize !== Number(firstPageSize)) {
    reasons.push(`第二页请求页大小 ${pageSize}，与第一页 ${firstPageSize} 不一致`)
  }
  return { ok: reasons.length === 0, pageKey, pageNumber, pageSize, reasons }
}

/** 第二页必须真实换了一页数据：首行变化，且不是整页重复。 */
export function secondPageChanged({ firstRows, secondRows }) {
  const first = (Array.isArray(firstRows) ? firstRows : []).map(normalizedText)
  const second = (Array.isArray(secondRows) ? secondRows : []).map(normalizedText)
  const firstRowChanged = Boolean(first[0] && second[0] && first[0] !== second[0])
  const overlapCount = second.filter((row) => first.includes(row)).length
  return {
    firstRowChanged,
    overlapCount,
    changed: firstRowChanged && second.length > 0 && overlapCount < second.length
  }
}

export function renderListMarkdown(result) {
  const lines = [
    `# ${result.name}（${result.routeId}）`,
    '',
    `- 结论：**${result.status}** / ${result.reasonCode}`,
    `- 页面：\`${result.path}\``,
    `- 主查询：\`${result.mainQuery?.method || '-'} ${result.mainQuery?.path || '-'}\``,
    `- HTTP / 业务码：${result.mainQuery?.httpStatus ?? '-'} / ${result.mainQuery?.code ?? '-'}`,
    `- 接口记录数 / 表格实际行数：${result.mainQuery?.resultCount ?? '-'} / ${result.table?.rowCount ?? '-'}`,
    `- 行数一致性：${result.table?.rowCountConsistent === true ? '一致' : result.table?.rowCountConsistent === false ? '不一致' : '-'}`,
    `- 耗时：${result.durationMs} ms`,
    ''
  ]
  if (result.reasons?.length) {
    lines.push('## 原因', '', ...result.reasons.map((item) => `- ${item}`), '')
  }
  if (result.facets) {
    lines.push('## 能力结论', '', '| 能力 | 结论 | 原因码 | 说明 |', '| --- | --- | --- | --- |')
    for (const name of LIST_FACETS) {
      const value = result.facets[name] || {}
      lines.push(`| ${name} | ${value.status || '-'} | ${value.reasonCode || '-'} | ${(value.reasons || []).join('；') || '-'} |`)
    }
    lines.push('')
  }
  if (result.query?.applicable) {
    lines.push('## 查询', '')
    lines.push(`- 字段：${result.query.label}`)
    lines.push(`- 值：${result.query.value}`)
    lines.push(`- 请求：${JSON.stringify(result.query.request || {})}`)
    lines.push(`- 接口结果：${result.query.resultCount ?? '-'} 条，匹配：${result.query.matched ? '是' : '否'}`)
    lines.push(`- 页面结果：${result.query.uiRowCount ?? '-'} 行，匹配：${result.query.uiMatched ? '是' : '否'}`)
    lines.push('')
  }
  if (result.reset?.applicable) {
    lines.push('## 重置', '')
    lines.push(`- 基线：${result.reset.baselineRowCount ?? '-'} 行 / 首行“${normalizedText(result.reset.baselineFirstRow).slice(0, 60)}”`)
    lines.push(`- 重置后：${result.reset.afterRowCount ?? '-'} 行 / 首行“${normalizedText(result.reset.afterFirstRow).slice(0, 60)}”`)
    lines.push(`- 请求次数：${result.reset.requestCount ?? '-'}，重复提交拦截：${result.reset.duplicateSubmitCount ?? 0}`)
    lines.push(`- 列表恢复：${result.reset.restored ? '是' : '否'}${result.reset.mismatches?.length ? `（${result.reset.mismatches.join('；')}）` : ''}`)
    lines.push('')
  }
  if (result.pagination?.applicable) {
    lines.push('## 分页', '')
    lines.push(`- 总数：${result.pagination.total ?? '-'}`)
    lines.push(`- 页大小：${result.pagination.pageSize ?? '-'}`)
    lines.push(`- 第二页请求：page=${result.pagination.requestPage ?? '-'}，pageSize=${result.pagination.requestPageSize ?? '-'}`)
    lines.push(`- 第二页接口/页面：${result.pagination.secondPageCount ?? '-'} / ${result.pagination.secondPageRowCount ?? '-'} 条`)
    lines.push(`- 首行变化：${result.pagination.firstRowChanged ? '是' : '否'}；重复行：${result.pagination.overlapCount ?? '-'}`)
    lines.push('')
  }
  if (result.table?.headers?.length) {
    lines.push('## 表格字段', '', result.table.headers.map((item) => `- ${item}`).join('\n'), '')
  }
  if (result.screenshots?.length) {
    lines.push('## 截图', '', ...result.screenshots.map((item) => `- \`${item}\``), '')
  }
  if (result.safety) {
    lines.push('## 安全', '', `- 业务写请求：${result.safety.writeCount || 0}`, `- 非 GET 请求：${result.safety.nonGetRequestCount || 0}`, '')
  }
  return `${lines.join('\n')}\n`
}