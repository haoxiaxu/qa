/**
 * ActivityList -> ActivityListEdit 单条只读业务链的纯判定逻辑。
 *
 * 浏览器执行器负责采集真实响应、URL、控件值和截图；本文件不依赖 Playwright，
 * 便于用 node:test 覆盖无数据、状态不合格、无权限、策略拦截、接口失败、
 * ID 不一致、回填不一致和正常通过等分支。
 *
 * 状态仍沿用全站巡检的 PASS / FAIL / BLOCKED；reasonCode 只是细分原因，
 * 不构成新的状态机。
 */

export const ACTIVITY_EDIT_STATUSES = Object.freeze(['1', '4'])

export const ACTIVITY_STATUS_LABELS = Object.freeze({
  1: '草稿',
  4: '已驳回'
})

/**
 * 只比较稳定的基础输入框。富文本、上传组件、树选择器存在异步结构转换，
 * 不适合在这条最小链路里用 innerText 做脆弱的全量相等断言。
 */
export const ACTIVITY_BACKFILL_FIELDS = Object.freeze([
  { key: 'activityTitle', label: '活动标题', detailKey: 'activityTitle' },
  { key: 'drafterName', label: '拟稿人', detailKey: 'drafterName' },
  { key: 'draftDeptName', label: '拟稿部门', detailKey: 'draftDeptName' }
])

export function statusKey(value) {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}

export function normalizeFieldValue(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value).replace(/\s+/g, ' ').trim()
}

/** 兼容 axios 拦截器已解包 / 原始 HTTP 响应两种 JSON 形态。 */
export function extractActivityPage(payload) {
  const envelope = payload && typeof payload === 'object' ? payload : {}
  const data = envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope
  const records = Array.isArray(data?.records)
    ? data.records
    : Array.isArray(data?.list)
      ? data.list
      : Array.isArray(data?.rows)
        ? data.rows
        : []

  return {
    code: envelope.code ?? data?.code ?? null,
    msg: envelope.msg ?? data?.msg ?? '',
    total: Number(data?.total ?? data?.totalCount ?? records.length) || 0,
    pageNumber: data?.pageNumber ?? data?.pageNum ?? null,
    pageSize: data?.pageSize ?? null,
    records
  }
}

export function selectEditableRecord(records) {
  const all = Array.isArray(records) ? records : []
  const eligible = []
  const statusCounts = {}

  all.forEach((record, index) => {
    const status = statusKey(record?.status)
    statusCounts[status || 'unknown'] = (statusCounts[status || 'unknown'] || 0) + 1
    if (ACTIVITY_EDIT_STATUSES.includes(status)) {
      eligible.push({
        index,
        id: record?.id === null || record?.id === undefined ? '' : String(record.id),
        title: normalizeFieldValue(record?.activityTitle),
        status,
        statusLabel: ACTIVITY_STATUS_LABELS[status] || status,
        record
      })
    }
  })

  return {
    selected: eligible[0] || null,
    eligible,
    statusCounts
  }
}

export function compareActivityBackfill(detailPayload, actualValues, fields = ACTIVITY_BACKFILL_FIELDS) {
  const detail = detailPayload?.data && typeof detailPayload.data === 'object'
    ? detailPayload.data
    : (detailPayload || {})
  const actual = actualValues && typeof actualValues === 'object' ? actualValues : {}

  const fieldsWithResult = fields.map((field) => {
    const expected = normalizeFieldValue(detail?.[field.detailKey || field.key])
    const actualValue = normalizeFieldValue(actual[field.key])
    return {
      key: field.key,
      label: field.label,
      expected,
      actual: actualValue,
      match: expected === actualValue
    }
  })

  return {
    fields: fieldsWithResult,
    mismatches: fieldsWithResult.filter((item) => !item.match)
  }
}

function blocked(reasonCode, reasons, expected = []) {
  return { status: 'BLOCKED', reasonCode, reasons, expected }
}

function failed(reasonCode, reasons, expected = []) {
  return { status: 'FAIL', reasonCode, reasons, expected }
}

function passed(expected = []) {
  return { status: 'PASS', reasonCode: 'backfill-verified', reasons: [], expected }
}

/**
 * 按业务链的真实推进顺序裁决。
 *
 * 输入全部是执行器观测值；本函数不访问网络、页面或文件系统。
 * 前置阶段未通过时，不把后续缺失误报成表单不一致。
 */
export function classifyActivityChain(observation = {}, stage = 'all') {
  const expected = [
    'POST /api/activity/queryActivityPage 成功',
    '存在 status=1 或 status=4 的活动记录',
    '页面真实编辑入口可用',
    'URL 动态 ID 与列表记录一致',
    'GET /api/activity/queryActivityDetail/{id} 成功',
    '编辑表单关键字段与详情数据一致'
  ]

  const list = observation.list || {}
  const selection = observation.selection || {}
  const recordCount = Number.isInteger(selection.recordCount)
    ? selection.recordCount
    : (Number(list.recordCount) || 0)
  const permission = observation.permission || {}
  const navigation = observation.navigation || {}
  const detail = observation.detail || {}
  const form = observation.form || {}
  const safety = observation.safety || {}

  if (list.blocked) {
    return blocked('policy-blocked', ['活动列表查询被只读请求策略拦截'], expected)
  }
  if (!list.observed) {
    return failed('list-api-not-observed', ['未观察到 /api/activity/queryActivityPage 响应'], expected)
  }
  if (list.httpStatus !== 200) {
    return failed('list-api-failed', [`活动列表接口 HTTP ${list.httpStatus}`], expected)
  }
  if (list.code !== 0) {
    return failed('list-api-failed', [`活动列表接口业务码 ${list.code}（期望 0）`], expected)
  }

  if (recordCount === 0) {
    return blocked('no-record', ['活动列表当前查询条件下没有记录'], expected)
  }
  if (selection.eligibleCount === 0) {
    return blocked(
      'no-eligible-status',
      [`有 ${recordCount} 条记录，但没有 status=1（草稿）或 status=4（已驳回）的可编辑记录`],
      expected
    )
  }

  if (observation.menu && observation.menu.observed === false) {
    return blocked(
      'menu-unavailable',
      [`真实菜单权限接口未成功：HTTP ${observation.menu.httpStatus ?? '-'} / code ${observation.menu.code ?? '-'}${observation.menu.error ? ` / ${observation.menu.error}` : ''}`],
      expected
    )
  }

  if (stage === 'list') {
    return { status: 'PASS', reasonCode: 'list-ready', reasons: [], expected }
  }

  if (permission.state !== 'allowed') {
    const detailReason = permission.state === 'disabled'
      ? '合格记录的编辑按钮为禁用状态'
      : permission.state === 'absent'
        ? '页面未渲染编辑按钮，当前身份缺少 editActivity 权限或菜单权限码'
        : '编辑入口状态无法确认'
    return blocked('no-permission', [detailReason], expected)
  }

  if (navigation.idMatch === false) {
    return failed('id-mismatch', [
      `列表记录 ID 为 ${navigation.expectedId || '(空)'}，实际编辑 URL ID 为 ${navigation.actualId || '(空)'}`
    ], expected)
  }

  if (detail.blocked) {
    return blocked('policy-blocked', ['活动详情接口被只读请求策略拦截：queryActivityDetail'], expected)
  }
  if (!detail.observed) {
    return failed('detail-api-not-observed', ['未观察到 /api/activity/queryActivityDetail/{id} 响应'], expected)
  }
  if (detail.httpStatus !== 200) {
    return failed('detail-api-failed', [`活动详情接口 HTTP ${detail.httpStatus}`], expected)
  }
  if (detail.code !== 0) {
    return failed('detail-api-failed', [`活动详情接口业务码 ${detail.code}（期望 0）`], expected)
  }

  if (Array.isArray(form.mismatches) && form.mismatches.length > 0) {
    const names = form.mismatches.map((item) => item.label).join('、')
    return failed('form-backfill-mismatch', [`表单回填与详情接口不一致字段：${names}`], expected)
  }

  if (safety.unexpectedMutationCount > 0) {
    return failed('unexpected-write-request', [
      `链路中出现 ${safety.unexpectedMutationCount} 个非预期业务写请求`
    ], expected)
  }

  return passed(expected)
}

export function renderActivityChainMarkdown(result) {
  const lines = []
  lines.push('# ActivityList → ActivityListEdit 自动化链路报告')
  lines.push('')
  lines.push(`- 运行时间：${result.startedAt} ~ ${result.finishedAt}`)
  lines.push(`- 角色：${result.role}`)
  lines.push(`- 最终状态：**${result.status}**`)
  lines.push(`- 原因码：\`${result.reasonCode}\``)
  lines.push(`- 耗时：${result.durationMs} ms`)
  lines.push(`- 最终 URL：${result.navigation?.finalUrl || ''}`)
  lines.push('')

  if (result.reasons?.length) {
    lines.push('## 结论原因')
    for (const reason of result.reasons) lines.push(`- ${reason}`)
    lines.push('')
  }

  lines.push('## 实际观测')
  lines.push('')
  lines.push('| 环节 | 观测值 |')
  lines.push('|---|---|')
  lines.push(`| 列表接口 | observed=${result.list?.observed}，HTTP=${result.list?.httpStatus ?? '-'}，code=${result.list?.code ?? '-'}，total=${result.list?.total ?? '-'}，当前页记录=${result.list?.recordCount ?? '-'} |`)
  lines.push(`| 状态分布 | ${JSON.stringify(result.selection?.statusCounts || {})} |`)
  lines.push(`| 合格记录 | ${result.selection?.eligibleCount ?? 0} 条；选中 index=${result.selected?.index ?? '-'}，id=${result.selected?.id ?? '-'}，status=${result.selected?.status ?? '-'}，title=${result.selected?.title ?? '-'} |`)
  lines.push(`| 编辑入口 | ${result.permission?.state || '-'}（按钮数量=${result.permission?.buttonCount ?? '-'}，disabled=${result.permission?.disabled ?? '-'}） |`)
  lines.push(`| URL ID | expected=${result.navigation?.expectedId ?? '-'}，actual=${result.navigation?.actualId ?? '-'}，match=${result.navigation?.idMatch ?? '-'} |`)
  lines.push(`| 详情接口 | observed=${result.detail?.observed}，HTTP=${result.detail?.httpStatus ?? '-'}，code=${result.detail?.code ?? '-'}，blocked=${result.detail?.blocked} |`)
  lines.push(`| 业务写请求 | 非预期变更接口=${result.safety?.unexpectedMutationCount ?? 0}；非 GET 请求=${result.safety?.nonGetRequestCount ?? 0} |`)
  lines.push('')

  if (result.form?.fields?.length) {
    lines.push('## 表单字段对比')
    lines.push('')
    lines.push('| 字段 | 详情接口值 | 页面实际值 | 结果 |')
    lines.push('|---|---|---|---|')
    for (const field of result.form.fields) {
      const escapeCell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
      lines.push(`| ${field.label} | ${escapeCell(field.expected)} | ${escapeCell(field.actual)} | ${field.match ? '一致' : '不一致'} |`)
    }
    lines.push('')
  }

  if (result.screenshots?.list || result.screenshots?.edit) {
    lines.push('## 截图证据')
    if (result.screenshots.list) lines.push(`- 列表页：${result.screenshots.list}`)
    if (result.screenshots.edit) lines.push(`- 编辑页：${result.screenshots.edit}`)
    lines.push('')
  }

  if (result.blockedRequests?.length) {
    lines.push('## 被策略拦截请求')
    for (const item of result.blockedRequests.slice(0, 20)) {
      lines.push(`- ${item.method} ${item.url}（${item.reason}）`)
    }
    lines.push('')
  }

  return `${lines.join('\n')}\n`
}
