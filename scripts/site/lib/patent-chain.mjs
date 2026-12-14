/**
 * PatentManage -> PatentDetail -> PatentEdit 只读业务链的纯判定逻辑（Day 4）。
 *
 * 与 activity-chain.mjs 的差别来自真实页面结构，而不是另起一套状态机：
 * - 专利列表 data 直接是数组，总数在顶层 totalRecords；
 * - 详情是独立的“描述列表”页，详情接口为 POST /patent/detail 且 id 在请求体；
 * - 详情链不要求可编辑状态，任意记录都应能查看；编辑链仅对 draft/rejected 开放；
 * - admin 同时有 viewPatent + delPatent 时，“详情”收在“更多”下拉里。
 *
 * 浏览器采集由 site/lib/patent-chain.ts 负责；本文件不依赖 Playwright。
 * 状态仍只有 PASS / FAIL / BLOCKED，reasonCode 仅细分原因。
 */

import {
  statusKey,
  normalizeFieldValue,
  extractRecordPage,
  selectByStatuses,
  compareDetailFields,
  blocked,
  failed,
  passed
} from './chain-kit.mjs'

export {
  statusKey,
  normalizeFieldValue,
  extractRecordPage,
  selectByStatuses,
  compareDetailFields
}

export const PATENT_API = Object.freeze({
  page: '/api/sys/outcomemanage/patent/page',
  detail: '/api/sys/outcomemanage/patent/detail'
})

/** 仅这些状态允许在真实页面上编辑（与 useTable.ts 的 cb 完全一致）。 */
export const PATENT_EDIT_STATUSES = Object.freeze(['draft', 'rejected'])

export const PATENT_STATUS_LABELS = Object.freeze({
  draft: '草稿',
  pending_review: '待审核',
  pendingReview: '待审核',
  rejected: '已退回',
  online: '已上架',
  offline: '已下架',
  completed: '审核完成',
  inReview: '审核中',
  duplicateCheckSuccess: '查重通过',
  submitted: '已提交'
})

/**
 * 详情描述列表可稳定比对的文本字段。
 *
 * 案件状态是枚举字典、授权公告日是日期控件、附件是上传组件，存在异步字典/格式
 * 转换，按 Day 3 同样的原则不做脆弱的全量 innerText 相等断言。
 * 详情页对空值统一渲染为 “-”（detail.vue: data[id] || '-'）。
 */
export const PATENT_DETAIL_FIELDS = Object.freeze([
  { key: 'proposalNumber', label: '提案编号', detailKey: 'proposalNumber', emptyAs: '-' },
  { key: 'patentNumber', label: '专利号', detailKey: 'patentNumber', emptyAs: '-' },
  { key: 'patentName', label: '专利名称', detailKey: 'patentName', emptyAs: '-' },
  { key: 'applicationType', label: '申请类型', detailKey: 'applicationType', emptyAs: '-' },
  { key: 'firstInventor', label: '第一发明人', detailKey: 'firstInventor', emptyAs: '-' },
  { key: 'allInventors', label: '所有发明人', detailKey: 'allInventors', emptyAs: '-' },
  { key: 'grantPublicationNumber', label: '授权公告号', detailKey: 'grantPublicationNumber', emptyAs: '-' },
  { key: 'applicationCountry', label: '申请国家/地区', detailKey: 'applicationCountry', emptyAs: '-' },
  { key: 'applicant', label: '申请人', detailKey: 'applicant', emptyAs: '-' }
])

/**
 * 编辑表单可稳定比对的文本输入框。
 *
 * 与详情页不同：addEdit.vue 用 `data.x || ''` 回填，申请国家/地区额外默认“中国”。
 */
export const PATENT_FORM_FIELDS = Object.freeze([
  { key: 'proposalNumber', label: '提案编号', detailKey: 'proposalNumber' },
  { key: 'patentNumber', label: '专利号', detailKey: 'patentNumber' },
  { key: 'patentName', label: '专利名称', detailKey: 'patentName' },
  { key: 'applicationType', label: '申请类型', detailKey: 'applicationType' },
  { key: 'firstInventor', label: '第一发明人', detailKey: 'firstInventor' },
  { key: 'allInventors', label: '所有发明人', detailKey: 'allInventors' },
  { key: 'grantPublicationNumber', label: '授权公告号', detailKey: 'grantPublicationNumber' },
  { key: 'applicationCountry', label: '申请国家/地区', detailKey: 'applicationCountry', fallback: '中国' },
  { key: 'applicant', label: '申请人', detailKey: 'applicant' }
])

const PATENT_WRITE_RE = /\/api\/sys\/outcomemanage\/patent\/(?:add|edit|delete|revoke)(?:\/|$)/i

/** 判断一个已裁决请求是否为专利业务写接口（add/edit/delete/revoke）。 */
export function isPatentWritePath(pathname) {
  return PATENT_WRITE_RE.test(String(pathname || ''))
}

/** 校验详情请求体中的 id；无法解析请求体时返回 null（未知），不臆造一致。 */
export function detailBodyIdMatch(postData, expectedId) {
  if (!postData || typeof postData !== 'object') return null
  if (!('id' in postData)) return false
  return statusKey(postData.id) === statusKey(expectedId)
}

export function selectPatentEditable(records) {
  return selectByStatuses(records, PATENT_EDIT_STATUSES, {
    labels: PATENT_STATUS_LABELS,
    titleKey: 'patentName'
  })
}

const LIST_EXPECTED = [
  'POST /api/sys/outcomemanage/patent/page 成功（HTTP 200 / code 0）',
  '当前查询条件下存在专利记录'
]

const DETAIL_EXPECTED = [
  '列表记录具备真实详情入口（直接按钮或“更多”下拉项）',
  '详情 URL 动态 ID 与列表记录一致',
  'POST /api/sys/outcomemanage/patent/detail 成功且请求体 id 正确',
  '详情描述列表关键字段与接口数据一致',
  '全程不出现专利业务写请求'
]

const EDIT_EXPECTED = [
  '存在 status=draft 或 status=rejected 的真实记录',
  '该记录的编辑按钮可用（updatePatent 权限且状态可编辑）',
  '编辑 URL 动态 ID 与列表记录一致',
  'POST /api/sys/outcomemanage/patent/detail 成功且请求体 id 正确',
  '编辑表单关键字段与详情数据一致',
  '不点击保存/确定，不产生专利业务写请求'
]

/** 列表阶段裁决：接口失败优先于无数据。 */
export function classifyPatentList(observation = {}) {
  const list = observation.list || {}
  const recordCount = Number.isInteger(observation.recordCount)
    ? observation.recordCount
    : (Number(list.recordCount) || 0)

  if (list.blocked) {
    return blocked('policy-blocked', ['专利分页查询被只读请求策略拦截：patent/page'], LIST_EXPECTED)
  }
  if (!list.observed) {
    return failed('list-api-not-observed', ['未观察到 POST /api/sys/outcomemanage/patent/page 响应'], LIST_EXPECTED)
  }
  if (list.httpStatus !== 200) {
    return failed('list-api-failed', [`专利分页接口 HTTP ${list.httpStatus}`], LIST_EXPECTED)
  }
  if (list.code !== 0) {
    return failed('list-api-failed', [`专利分页接口业务码 ${list.code}（期望 0）`], LIST_EXPECTED)
  }
  if (recordCount === 0) {
    return blocked('no-record', ['当前查询条件下专利列表没有记录'], LIST_EXPECTED)
  }
  return passed('list-ready', LIST_EXPECTED)
}

function permissionVerdict(entry, expected, target = '详情') {
  if (entry?.state === 'allowed') return null
  if (entry?.state === 'disabled') {
    return blocked('no-permission', [`合格记录的${target}入口为禁用状态`], expected)
  }
  if (entry?.state === 'absent') {
    return blocked(
      'no-permission',
      [`页面未渲染${target}入口：当前身份缺少对应权限码，或“更多”下拉结构未出现`],
      expected
    )
  }
  return blocked('no-permission', [`${target}入口状态无法确认`], expected)
}

function responseVerdict(stage, { request = {}, response = {}, navigation = {}, comparison = {}, safety = {} }, expected, labels) {
  if (navigation.idMatch === false) {
    return failed('id-mismatch', [
      `列表记录 ID 为 ${navigation.expectedId || '(空)'}，实际${labels.page} URL ID 为 ${navigation.actualId || '(空)'}`
    ], expected)
  }

  if (response.blocked || request.blocked) {
    return blocked('policy-blocked', [`专利详情接口被只读请求策略拦截：patent/detail（${labels.surface}）`], expected)
  }
  if (!response.observed) {
    return failed('detail-api-not-observed', [`未观察到${labels.surface} POST patent/detail 响应`], expected)
  }
  if (response.httpStatus !== 200) {
    return failed('detail-api-failed', [`${labels.surface}详情接口 HTTP ${response.httpStatus}`], expected)
  }
  if (response.code !== 0) {
    return failed('detail-api-failed', [`${labels.surface}详情接口业务码 ${response.code}（期望 0）`], expected)
  }
  if (request.bodyIdMatch === false) {
    return failed('detail-request-id-mismatch', [
      `${labels.surface}详情请求体 id=${request.bodyId ?? '(空)'} 与目标记录 ${navigation.expectedId || '(空)'} 不一致`
    ], expected)
  }
  if (Array.isArray(comparison.mismatches) && comparison.mismatches.length > 0) {
    const names = comparison.mismatches.map((item) => item.label).join('、')
    return failed(labels.mismatchCode, [`${labels.surface}字段与详情接口不一致：${names}`], expected)
  }
  if ((safety.unexpectedWriteCount || 0) > 0) {
    return failed('unexpected-write-request', [
      `链路中出现 ${safety.unexpectedWriteCount} 个专利业务写请求（add/edit/delete/revoke）`
    ], expected)
  }
  return null
}

/** 详情链裁决。 */
export function classifyPatentDetail(observation = {}) {
  const entryVerdict = permissionVerdict(observation.entry, DETAIL_EXPECTED, '详情')
  if (entryVerdict) return entryVerdict

  const downstream = responseVerdict('detail', observation, DETAIL_EXPECTED, {
    page: '详情页',
    surface: '详情页',
    mismatchCode: 'detail-field-mismatch'
  })
  if (downstream) return downstream

  return passed('detail-verified', DETAIL_EXPECTED)
}

/**
 * 编辑链裁决。
 *
 * edit.eligibility：浏览器真实列表中的合格数 + 只读状态探测结果。
 * edit.reach：当合格记录只能通过名称搜索定位时，是否成功在真实 UI 中浮出目标行。
 */
export function classifyPatentEdit(edit = {}) {
  const expected = EDIT_EXPECTED
  const eligibility = edit.eligibility || {}
  const reach = edit.reach || {}

  if (eligibility.browserEligibleCount === 0) {
    const probe = eligibility.probe
    const knownEligibleOutsidePage = probe &&
      ((Number(probe.draft) || 0) + (Number(probe.rejected) || 0) > 0)

    if (reach.attempted && reach.reached === false) {
      return blocked('eligible-not-reachable', [
        `存在 draft/rejected 专利（只读探测 draft=${probe?.draft ?? '-'}，rejected=${probe?.rejected ?? '-'}），` +
        `但通过真实名称搜索未能在列表中定位目标行：${reach.reason || '搜索结果未包含目标 ID'}`
      ], expected)
    }

    if (knownEligibleOutsidePage) {
      return blocked('eligible-not-reachable', [
        `当前浏览器列表页没有可编辑记录；只读状态探测显示 draft=${probe.draft}、rejected=${probe.rejected}，` +
        '但未通过真实搜索浮出可点击行'
      ], expected)
    }

    const statusCounts = JSON.stringify(eligibility.statusCounts || {})
    return blocked('no-eligible-status', [
      `当前真实列表没有 status=draft 或 status=rejected 的记录（状态分布 ${statusCounts}）`
    ], expected)
  }

  if (reach.attempted && reach.reached === false) {
    return blocked('eligible-not-reachable', [reach.reason || '未能在搜索结果中定位目标记录'], expected)
  }

  const entryVerdict = permissionVerdict(edit.entry, expected, '编辑')
  if (entryVerdict) return entryVerdict

  const downstream = responseVerdict('edit', edit, expected, {
    page: '编辑页',
    surface: '编辑表单',
    mismatchCode: 'form-backfill-mismatch'
  })
  if (downstream) return downstream

  return passed('edit-backfill-verified', expected)
}

/**
 * 汇总两阶段结论。
 *
 * 详情链是本次验收的必达项；编辑链是“有合格数据才执行”的附加项。
 * 因此详情 PASS、编辑仅 BLOCKED（如 no-eligible-status）时，总状态仍为 PASS，
 * 但 editVerdict 原样保留 BLOCKED 原因码，报告中不得粉饰为编辑链通过。
 */
export function aggregatePatentVerdict({ listVerdict, detailVerdict, editVerdict } = {}) {
  if (listVerdict && listVerdict.status !== 'PASS') {
    return {
      status: listVerdict.status,
      reasonCode: listVerdict.reasonCode,
      reasons: listVerdict.reasons,
      expected: listVerdict.expected,
      detailVerdict: null,
      editVerdict: editVerdict || null
    }
  }

  if (!detailVerdict || detailVerdict.status !== 'PASS') {
    const v = detailVerdict || blocked('detail-not-executed', ['详情链未执行'], DETAIL_EXPECTED)
    return {
      status: v.status,
      reasonCode: v.reasonCode,
      reasons: v.reasons,
      expected: v.expected,
      detailVerdict: v,
      editVerdict: editVerdict || null
    }
  }

  if (editVerdict?.status === 'FAIL') {
    return {
      status: 'FAIL',
      reasonCode: editVerdict.reasonCode,
      reasons: editVerdict.reasons,
      expected: editVerdict.expected,
      detailVerdict,
      editVerdict
    }
  }

  if (editVerdict?.status === 'PASS') {
    return {
      status: 'PASS',
      reasonCode: 'detail-and-edit-verified',
      reasons: [],
      expected: editVerdict.expected,
      detailVerdict,
      editVerdict
    }
  }

  return {
    status: 'PASS',
    reasonCode: 'detail-verified-edit-skipped',
    reasons: editVerdict?.reasons || [],
    expected: detailVerdict.expected,
    detailVerdict,
    editVerdict: editVerdict || null
  }
}

function escapeCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ').trim()
}

function renderFieldTable(fields) {
  if (!Array.isArray(fields) || fields.length === 0) return ''
  const lines = [
    '| 字段 | 详情接口值 | 页面实际值 | 结果 |',
    '|---|---|---|---|'
  ]
  for (const field of fields) {
    lines.push(`| ${escapeCell(field.label)} | ${escapeCell(field.expected)} | ${escapeCell(field.actual)} | ${field.match ? '一致' : '不一致'} |`)
  }
  return `${lines.join('\n')}\n`
}

function renderStage(title, stage, { idLabel = '记录 ID' } = {}) {
  if (!stage) return [`## ${title}`, '', '_未执行_', ''].join('\n')
  const verdict = stage.verdict || { status: stage.status, reasonCode: stage.reasonCode, reasons: stage.reasons }
  const lines = [
    `## ${title}`,
    '',
    `- 结论：**${verdict.status}** / \`${verdict.reasonCode}\``
  ]
  if (verdict.reasons?.length) {
    for (const reason of verdict.reasons) lines.push(`- 原因：${escapeCell(reason)}`)
  }
  if (stage.selected) {
    lines.push(`- ${idLabel}：index=${stage.selected.index ?? '-'}，id=${stage.selected.id ?? '-'}，status=${stage.selected.status ?? '-'}，名称=${escapeCell(stage.selected.title)}`)
  }
  if (stage.search) {
    lines.push(`- 定位方式：${escapeCell(stage.search.strategy || '-')}${stage.search.keyword ? `，搜索词=${escapeCell(stage.search.keyword)}` : ''}`)
  }
  if (stage.entry) {
    lines.push(`- 页面入口：${stage.entry.state || '-'}（方式=${stage.entry.mode || '-'}，按钮数=${stage.entry.buttonCount ?? '-'}，disabled=${stage.entry.disabled ?? '-'}）`)
  }
  if (stage.navigation) {
    lines.push(`- URL：expected=${stage.navigation.expectedId || '-'}，actual=${stage.navigation.actualId || '-'}，match=${stage.navigation.idMatch ?? '-'}，最终=${escapeCell(stage.navigation.finalUrl)}`)
  }
  if (stage.request) {
    lines.push(`- 详情请求：${stage.request.method || 'POST'} ${escapeCell(stage.request.url || PATENT_API.detail)}；请求体 id=${stage.request.bodyId ?? '-'}，bodyIdMatch=${stage.request.bodyIdMatch ?? '-'}，blocked=${stage.request.blocked ?? false}`)
  }
  if (stage.response) {
    lines.push(`- 详情响应：observed=${stage.response.observed}，HTTP=${stage.response.httpStatus ?? '-'}，code=${stage.response.code ?? '-'}，blocked=${stage.response.blocked ?? false}`)
  }
  if (stage.fields?.length) {
    lines.push('', '### 字段对比', '', renderFieldTable(stage.fields))
  }
  if (stage.screenshot) {
    lines.push(`- 截图：${stage.screenshot}`)
  }
  lines.push('')
  return lines.join('\n')
}

export function renderPatentChainMarkdown(result) {
  const lines = []
  lines.push('# PatentManage → PatentDetail → PatentEdit 自动化链路报告')
  lines.push('')
  lines.push(`- 运行时间：${result.startedAt} ~ ${result.finishedAt}`)
  lines.push(`- 角色：${result.role}`)
  lines.push(`- 总状态：**${result.status}** / \`${result.reasonCode}\``)
  lines.push(`- 耗时：${result.durationMs} ms`)
  lines.push(`- 最终 URL：${escapeCell(result.navigation?.finalUrl || '')}`)
  lines.push('')

  if (result.reasons?.length) {
    lines.push('## 结论原因')
    for (const reason of result.reasons) lines.push(`- ${escapeCell(reason)}`)
    lines.push('')
  }

  const list = result.list || {}
  lines.push('## 列表真实数据')
  lines.push('')
  lines.push(`- 接口：observed=${list.observed}，HTTP=${list.httpStatus ?? '-'}，code=${list.code ?? '-'}，total=${list.total ?? '-'}，当前页=${list.recordCount ?? '-'}，blocked=${list.blocked}`)
  if (result.selection?.statusCounts) {
    lines.push(`- 当前页状态分布：${escapeCell(JSON.stringify(result.selection.statusCounts))}`)
  }
  if (result.edit?.eligibility?.probe) {
    const probe = result.edit.eligibility.probe
    lines.push(`- 只读状态探测：draft=${probe.draft ?? '-'}，rejected=${probe.rejected ?? '-'}`)
  }
  if (Array.isArray(result.records) && result.records.length) {
    lines.push('')
    lines.push('| # | ID | status | 专利名称 | 提案编号 | 第一发明人 |')
    lines.push('|---|---|---|---|---|---|')
    result.records.slice(0, 10).forEach((row, index) => {
      lines.push(`| ${index} | ${escapeCell(row.id)} | ${escapeCell(row.status)} | ${escapeCell(row.patentName)} | ${escapeCell(row.proposalNumber)} | ${escapeCell(row.firstInventor)} |`)
    })
  }
  lines.push('')

  lines.push(renderStage('详情链', result.detail))
  lines.push(renderStage('编辑链', result.edit))

  const safety = result.safety || {}
  lines.push('## 安全与证据')
  lines.push('')
  lines.push(`- 专利业务写请求数：${safety.patentWriteCount ?? 0}（放行=${safety.allowedWriteCount ?? 0}，拦截=${safety.blockedWriteCount ?? 0}）`)
  lines.push(`- 非 GET 请求总数（含 page/detail 只读 POST）：${safety.nonGetRequestCount ?? 0}`)
  lines.push(`- 被守卫拦截请求：${(result.blockedRequests || []).length}`)
  if (result.screenshots?.list) lines.push(`- 列表截图：${result.screenshots.list}`)
  if (result.screenshots?.detail) lines.push(`- 详情截图：${result.screenshots.detail}`)
  if (result.screenshots?.edit) lines.push(`- 编辑截图：${result.screenshots.edit}`)
  lines.push('')

  if ((result.blockedRequests || []).length) {
    lines.push('### 被拦截请求')
    for (const item of result.blockedRequests.slice(0, 20)) {
      lines.push(`- ${item.method} ${escapeCell(item.url)}（${escapeCell(item.reason)}）`)
    }
    lines.push('')
  }

  if ((result.consoleErrors || []).length) {
    lines.push('### 控制台错误（前 10 条）')
    for (const item of result.consoleErrors.slice(0, 10)) lines.push(`- ${escapeCell(item)}`)
    lines.push('')
  }

  return `${lines.join('\n')}\n`
}
