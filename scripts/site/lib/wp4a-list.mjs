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

export function renderListMarkdown(result) {
  const lines = [
    `# ${result.name}（${result.routeId}）`,
    '',
    `- 结论：**${result.status}** / ${result.reasonCode}`,
    `- 页面：\`${result.path}\``,
    `- 主查询：\`${result.mainQuery?.method || '-'} ${result.mainQuery?.path || '-'}\``,
    `- HTTP / 业务码：${result.mainQuery?.httpStatus ?? '-'} / ${result.mainQuery?.code ?? '-'}`,
    `- 数据行：${result.table?.rowCount ?? '-'}`,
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
    lines.push(`- 结果：${result.query.resultCount ?? '-'} 条，匹配：${result.query.matched ? '是' : '否'}`)
    lines.push('')
  }
  if (result.pagination?.applicable) {
    lines.push('## 分页', '')
    lines.push(`- 总数：${result.pagination.total ?? '-'}`)
    lines.push(`- 页大小：${result.pagination.pageSize ?? '-'}`)
    lines.push(`- 第二页：${result.pagination.secondPageCount ?? '-'} 条`)
    lines.push(`- 首页/次页首条不同：${result.pagination.firstRowChanged ? '是' : '否'}`)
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