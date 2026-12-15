/**
 * WP4-C：32 个表单页只读验证的纯判定层。
 *
 * 只消费执行器采集到的事实（入口、URL、表单结构、字段标签、必填标识、控件、
 * 下拉选项、详情接口、回填比对、JS 异常、请求守卫），不访问网络/页面/文件系统。
 * 状态仍为 PASS / FAIL / BLOCKED / NOT_APPLICABLE，reasonCode 只细分原因。
 */

import { normalizeFieldValue, blocked, failed, passed } from './chain-kit.mjs'

export function normalizeLabel(value) {
  return String(value ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\s*:：]/g, '')
    .trim()
}

export function normalizeFormText(value) {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.map((item) => normalizeFormText(item)).filter(Boolean).join('、')
  if (typeof value === 'object') return normalizeFieldValue(value)
  return String(value)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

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

/**
 * 表单回填比对：只比对配置里点名的稳定字段。
 * mode=equals 适合编号/名称，contains 适合长文本，body 表示“接口值应出现在页面正文”。
 */
export function compareFormBackfill(data, values, compareFields = [], bodyText = '') {
  const actualValues = values && typeof values === 'object' ? values : {}
  const body = normalizeFormText(bodyText).toLowerCase()
  const results = (compareFields || []).map((field) => {
    const expected = normalizeFormText(getByPath(data, field.detailKey || field.label))
    const actual = field.mode === 'body'
      ? (expected && body.includes(expected.toLowerCase()) ? expected : '')
      : normalizeFormText(actualValues[field.label])
    const mode = field.mode || 'equals'
    let match = true
    if (expected) {
      if (!actual) match = false
      else if (mode === 'contains' || mode === 'body') match = normalizeFormText(actual).includes(expected) || expected.includes(normalizeFormText(actual))
      else match = normalizeFormText(actual).toLowerCase() === expected.toLowerCase()
    }
    return { label: field.label, detailKey: field.detailKey || field.label, expected, actual, mode, match }
  })
  return {
    fields: results,
    compared: results.filter((item) => item.expected !== '').length,
    mismatches: results.filter((item) => item.expected !== '' && !item.match)
  }
}

/** 逐项核对配置里声明的字段标签是否真实渲染。 */
export function matchFieldLabels(configuredFields = [], actualLabels = []) {
  const actual = new Map()
  for (const item of actualLabels) {
    const key = normalizeLabel(item.label ?? item.text)
    if (key) actual.set(key, item)
  }
  const fields = (configuredFields || []).map((field) => {
    const key = normalizeLabel(field.label)
    const hit = actual.get(key) || null
    return {
      label: field.label,
      required: Boolean(field.required),
      present: Boolean(hit),
      requiredMarker: Boolean(hit && hit.required),
      match: Boolean(hit) && (!field.required || Boolean(hit.required))
    }
  })
  return {
    fields,
    missing: fields.filter((item) => !item.present).map((item) => item.label),
    requiredMissing: fields.filter((item) => item.present && item.required && !item.requiredMarker).map((item) => item.label),
    extra: [...actual.keys()].filter((key) => !(configuredFields || []).some((field) => normalizeLabel(field.label) === key))
  }
}

/** 控件数量是否达到配置下限；只判缺失，不把多出来的控件当问题。 */
export function checkControls(expected = {}, actual = {}) {
  const keys = ['inputs', 'selects', 'dates', 'uploads', 'textareas']
  const items = keys.map((key) => ({
    key,
    expected: Number(expected?.[key] || 0),
    actual: Number(actual?.[key] || 0),
    ok: Number(actual?.[key] || 0) >= Number(expected?.[key] || 0)
  }))
  return { items, failures: items.filter((item) => !item.ok) }
}

export function checkPageContent(cfg, facts = {}) {
  const text = normalizeFormText(facts.bodyText)
  const missingTexts = (cfg.expectedTexts || []).filter((item) => !text.includes(item))
  const tableFailures = cfg.tables ? (Number(facts.tables || 0) >= Number(cfg.tables) ? [] : [`页面表格 ${facts.tables || 0} 个，低于预期 ${cfg.tables} 个`]) : []
  const buttonText = (facts.buttons || []).map((item) => normalizeLabel(item))
  const missingButtons = (cfg.buttons || []).filter((label) => !buttonText.some((item) => item === normalizeLabel(label) || item.includes(normalizeLabel(label))))
  const tooShort = Number(facts.textLength || 0) < Number(cfg.minTextLength || 0)
  return {
    ok: missingTexts.length === 0 && tableFailures.length === 0 && missingButtons.length === 0 && !tooShort,
    missingTexts,
    tableFailures,
    missingButtons,
    textLength: Number(facts.textLength || 0),
    minTextLength: Number(cfg.minTextLength || 0),
    tooShort
  }
}

const STATUS_KEYS = ['PASS', 'FAIL', 'BLOCKED', 'NOT_APPLICABLE']

/**
 * @param {object} cfg 页面配置
 * @param {object} obs 执行器观测
 */
export function classifyFormPage(cfg, obs = {}) {
  const expected = [
    '页面正常打开且未被重定向到登录页',
    '表单容器与字段正常渲染',
    '字段 Label 与必填标识符合页面配置',
    '输入框/下拉/日期/附件控件可用',
    '下拉选项可正常加载',
    '没有影响页面功能的 JavaScript 异常',
    '编辑页从真实入口进入并使用真实 ID',
    '详情接口成功且回填值与接口一致',
    '没有出现业务写请求'
  ]

  const menu = obs.menuBootstrap || {}
  if (menu.outcome && menu.outcome !== 'success') {
    return blocked('menu-bootstrap-failed', [`菜单初始化未成功：${menu.outcome}${menu.error ? `（${menu.error}）` : ''}`], expected)
  }

  if (obs.blocked) {
    return blocked(obs.blocked.reasonCode || 'blocked', obs.blocked.reasons || ['页面验证被阻塞'], expected)
  }

  const open = obs.open || {}
  if (open.loginRedirect) {
    return failed('login-redirect', [`页面被重定向到登录页：${open.finalUrl || ''}`], expected)
  }
  if (!open.ok) {
    return failed('page-not-opened', open.reasons || [`页面未正常打开：${open.finalUrl || ''}`], expected)
  }

  if ((obs.safety?.writeCount || 0) > 0) {
    return failed('unexpected-write-request', [`出现 ${obs.safety.writeCount} 个业务写请求`], expected)
  }

  const formMode = cfg.formMode || 'el-form'
  if (formMode === 'el-form' || formMode === 'dynamic-form') {
    if (formMode === 'el-form' && !open.formPresent) {
      return failed('form-missing', ['页面没有渲染 el-form 表单容器'], expected)
    }
    const labelCheck = obs.labels || {}
    if ((labelCheck.missing || []).length) {
      return failed('field-label-missing', [`页面缺少字段：${labelCheck.missing.join('、')}`], expected)
    }
    if ((labelCheck.requiredMissing || []).length) {
      return failed('required-marker-missing', [`必填标识缺失：${labelCheck.requiredMissing.join('、')}`], expected)
    }
    const controlCheck = obs.controls || {}
    if ((controlCheck.failures || []).length) {
      return failed('control-missing', controlCheck.failures.map((item) => `${item.key} 实际 ${item.actual}，低于预期 ${item.expected}`), expected)
    }
    const options = obs.selectOptions || {}
    if (options.required && options.attempted && !options.loaded) {
      if (options.blocked) return blocked('select-option-blocked', [`下拉选项查询被只读策略拦截：${(options.blockedUrls || []).join('、')}`], expected)
      return failed('select-options-empty', [`${options.checked} 个下拉框均未加载出选项`], expected)
    }
    if ((obs.jsErrors || []).length) {
      return failed('page-js-error', obs.jsErrors.slice(0, 3), expected)
    }
  } else {
    const content = obs.content || {}
    if (!content.ok) {
      const reasons = []
      if (content.missingTexts?.length) reasons.push(`页面缺少核心内容：${content.missingTexts.join('、')}`)
      if (content.tableFailures?.length) reasons.push(...content.tableFailures)
      if (content.missingButtons?.length) reasons.push(`页面缺少操作按钮：${content.missingButtons.join('、')}`)
      if (content.tooShort) reasons.push(`页面正文仅 ${content.textLength} 字，低于 ${content.minTextLength} 字`)
      return failed('page-content-missing', reasons, expected)
    }
    if ((obs.jsErrors || []).length) {
      return failed('page-js-error', obs.jsErrors.slice(0, 3), expected)
    }
  }

  if (cfg.detailApi) {
    const api = obs.detail || {}
    if (!api.observed) {
      if (api.blocked) return blocked('detail-api-blocked', [`详情接口被只读策略拦截：${api.blockedUrl || ''}`], expected)
      return failed('detail-api-not-observed', [`未捕获详情接口 ${cfg.detailApi.method} ${cfg.detailApi.path}`], expected)
    }
    if (api.httpStatus !== 200) return failed('detail-api-http', [`详情接口 HTTP ${api.httpStatus}`], expected)
    if (api.code !== 0) return failed('detail-api-biz', [`详情接口业务码 ${api.code}${api.msg ? `（${api.msg}）` : ''}`], expected)
    if (api.idMatch === false) return failed('detail-id-mismatch', api.idReasons || ['详情请求 ID 与 URL ID 不一致'], expected)
    const backfill = obs.backfill || {}
    if ((backfill.mismatches || []).length) {
      return failed('form-backfill-mismatch', [
        `${backfill.mismatches.length}/${backfill.compared} 个回填字段与接口不一致`,
        ...backfill.mismatches.slice(0, 5).map((item) => `${item.label}：接口“${item.expected}” / 表单“${item.actual}”`)
      ], expected)
    }
  }

  return passed('form-verified', expected)
}

export function aggregateFormVerdict(results = []) {
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_APPLICABLE: 0 }
  for (const item of results) if (counts[item.status] !== undefined) counts[item.status] += 1
  const failedPages = results.filter((item) => item.status === 'FAIL').map((item) => item.routeId)
  const blockedPages = results.filter((item) => item.status === 'BLOCKED').map((item) => item.routeId)
  const status = counts.FAIL > 0 ? 'FAIL' : (counts.BLOCKED > 0 ? 'BLOCKED' : (counts.PASS > 0 ? 'PASS' : 'NOT_APPLICABLE'))
  return {
    status,
    reasonCode: status === 'PASS' ? 'all-forms-verified' : `${status.toLowerCase()}-present`,
    total: results.length,
    counts,
    failedPages,
    blockedPages
  }
}

export function renderFormMarkdown(result) {
  const lines = [
    `# ${result.name}（${result.routeId}）表单页验证`,
    '',
    `- 结论：**${result.status}** / ${result.reasonCode}`,
    `- 配置路径：\`${result.path}\``,
    `- 最终 URL：\`${result.open?.finalUrl || '-'}\``,
    `- 入口：${result.entry?.mode || '-'}${result.entry?.parentPath ? `，父级 \`${result.entry.parentPath}\`` : ''}`,
    `- 表单模式：${result.formMode}`,
    `- 字段：${result.labels?.fields?.length || 0} 个，必填 ${(result.labels?.fields || []).filter((item) => item.required).length} 个`,
    `- 控件：输入 ${result.controls?.actual?.inputs ?? '-'} / 下拉 ${result.controls?.actual?.selects ?? '-'} / 日期 ${result.controls?.actual?.dates ?? '-'} / 附件 ${result.controls?.actual?.uploads ?? '-'}`,
    `- 详情接口：${result.detail?.method || '-'} ${result.detail?.url || '-'}（HTTP ${result.detail?.httpStatus ?? '-'} / code ${result.detail?.code ?? '-'}）`,
    `- 业务写请求：${result.safety?.writeCount ?? 0}`,
    `- 耗时：${result.durationMs} ms`,
    ''
  ]
  if (result.reasons?.length) lines.push('## 原因', '', ...result.reasons.map((item) => `- ${item}`), '')
  if (result.labels?.fields?.length) {
    lines.push('## 字段检查', '', '| 字段 | 必填 | 存在 | 必填标识 | 结果 |', '| --- | --- | --- | --- | --- |')
    for (const field of result.labels.fields) {
      lines.push(`| ${field.label} | ${field.required ? '是' : '否'} | ${field.present ? '是' : '否'} | ${field.requiredMarker ? '有' : '无'} | ${field.match ? '通过' : '不通过'} |`)
    }
    lines.push('')
  }
  if (result.backfill?.fields?.length) {
    lines.push('## 回填比对', '', '| 字段 | 接口值 | 表单值 | 结果 |', '| --- | --- | --- | --- |')
    for (const field of result.backfill.fields) {
      lines.push(`| ${field.label} | ${String(field.expected).replace(/\|/g, '\\|')} | ${String(field.actual).replace(/\|/g, '\\|')} | ${field.match ? '一致' : '不一致'} |`)
    }
    lines.push('')
  }
  if (result.selectOptions?.attempted) {
    lines.push('## 下拉选项', '')
    lines.push(`- 检查 ${result.selectOptions.checked} 个下拉框，选项加载：${result.selectOptions.loaded ? '是' : '否'}（首个加载 ${result.selectOptions.optionCount} 项）`)
    lines.push('')
  }
  if (result.jsErrors?.length) lines.push('## JavaScript 异常', '', ...result.jsErrors.map((item) => `- ${item}`), '')
  if (result.screenshots?.length) lines.push('## 截图', '', ...result.screenshots.map((shot) => `- \`${shot}\``), '')
  return `${lines.join('\n')}\n`
}