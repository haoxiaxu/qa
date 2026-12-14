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
  parseJsonLossless,
  parseJsonLosslessOrNull,
  blocked,
  failed,
  passed
} from './chain-kit.mjs'

export {
  statusKey,
  normalizeFieldValue,
  extractRecordPage,
  selectByStatuses,
  compareDetailFields,
  parseJsonLossless,
  parseJsonLosslessOrNull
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

/**
 * 校验详情请求体中的 id，三态返回：
 * - true：请求体存在 id 且与目标记录一致；
 * - false：请求体缺少 id 或 id 不一致（明确 FAIL / detail-request-id-mismatch）；
 * - null：请求体未知（无请求体、JSON 无法解析），不能判一致，只能 BLOCKED
 *         / detail-request-id-unverified。
 *
 * 注意：id 一律走 statusKey 字符串比较，禁止 Number() 转换，避免 19 位 ID 丢精度。
 */
export function detailBodyIdMatch(postData, expectedId) {
  if (!postData || typeof postData !== 'object') return null
  if (!('id' in postData) || postData.id === null || postData.id === undefined || postData.id === '') {
    return false
  }
  return statusKey(postData.id) === statusKey(expectedId)
}

/**
 * 归一化单个 draft/rejected 状态探测结果。
 *
 * 新结构（执行器写入）：{ observed, success, httpStatus, code, total, error }。
 * 旧结构直接给数字（测试/历史报告）时按“探测成功且总数为该数字”兼容；
 * 但 catch 异常绝不能再写成 0——失败必须显式 success:false + error。
 */
export function normalizeStatusProbe(status, raw) {
  if (typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw)))) {
    return {
      status,
      attempted: true,
      observed: true,
      success: true,
      httpStatus: 200,
      code: 0,
      total: Number(raw),
      error: null
    }
  }

  if (!raw || typeof raw !== 'object') {
    return {
      status,
      attempted: false,
      observed: false,
      success: false,
      httpStatus: null,
      code: null,
      total: null,
      error: null
    }
  }

  const httpStatus = Number.isInteger(raw.httpStatus) ? raw.httpStatus : null
  const code = raw.code === null || raw.code === undefined ? null : raw.code
  const networkError = raw.error ? String(raw.error) : null
  const success = raw.success === true
    || (raw.observed === true && httpStatus === 200 && code === 0 && !networkError)

  let error = networkError
  if (!error && !success) {
    if (httpStatus !== null && httpStatus !== 200) error = `HTTP ${httpStatus}`
    else if (code !== null && code !== 0) error = `业务码 ${code}`
    else if (httpStatus === 200) error = '响应体无法解析或缺少业务码'
  }

  return {
    status,
    attempted: raw.attempted !== false,
    observed: raw.observed === true || httpStatus !== null,
    success,
    httpStatus,
    code,
    total: Number.isFinite(Number(raw.total)) ? Number(raw.total) : null,
    error
  }
}

/** 汇总 draft/rejected 两次探测：失败项、是否全部成功、已知可编辑总数。 */
export function evaluateStatusProbes(probe) {
  const draft = normalizeStatusProbe('draft', probe?.draft)
  const rejected = normalizeStatusProbe('rejected', probe?.rejected)
  const all = [draft, rejected]
  const attempted = all.filter((item) => item.attempted)
  const failures = attempted.filter((item) => !item.success)
  const allSucceeded = attempted.length === 2 && failures.length === 0
  const knownEligible = allSucceeded ? (draft.total || 0) + (rejected.total || 0) : null
  return { draft, rejected, attempted, failures, allSucceeded, knownEligible }
}

/**
 * 菜单初始化失败裁决。
 *
 * 菜单接口失败时按钮缺失/禁用不能直接归因于 no-permission：
 * 只有菜单真实初始化成功后，入口 absent/disabled 才是权限问题。
 * 未传入 menu（旧单元测试/未尝试）时返回 null，不改变原裁决。
 */
export function menuBootstrapFailure(menu, expected = []) {
  if (!menu || menu.observed === true || menu.attempted === false) return null
  const detail = menu.error
    || (menu.httpStatus !== null && menu.httpStatus !== undefined && menu.httpStatus !== 200
      ? `HTTP ${menu.httpStatus}`
      : null)
    || (menu.code !== null && menu.code !== undefined && menu.code !== 0
      ? `业务码 ${menu.code}`
      : null)
    || '菜单接口未成功返回'
  return blocked(
    'menu-bootstrap-failed',
    [`真实菜单初始化失败（${detail}）；入口缺失/禁用不能直接判定为无权限`],
    expected
  )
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
  if (request.bodyIdMatch === null || request.bodyIdMatch === undefined) {
    return blocked('detail-request-id-unverified', [
      `${labels.surface}详情请求体 id 无法解析或未观察到可校验请求体，不能判定请求 ID 与目标记录一致`
    ], expected)
  }
  if (Array.isArray(comparison.missingFields) && comparison.missingFields.length > 0) {
    const names = comparison.missingFields.map((item) => item.label).join('、')
    return failed(labels.missingCode || labels.mismatchCode, [
      `${labels.surface}缺少必需控件/字段：${names}（页面未渲染对应控件，不能按空值参与比对）`
    ], expected)
  }
  if (Array.isArray(comparison.mismatches) && comparison.mismatches.length > 0) {
    const names = comparison.mismatches
      .filter((item) => !item.missing)
      .map((item) => item.label)
      .join('、')
    if (names) {
      return failed(labels.mismatchCode, [`${labels.surface}字段与详情接口不一致：${names}`], expected)
    }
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
  const expected = DETAIL_EXPECTED
  const menuFailure = menuBootstrapFailure(observation.menu, expected)
  const entryVerdict = permissionVerdict(observation.entry, expected, '详情')
  if (entryVerdict) {
    // 菜单初始化失败导致入口未渲染时，不得误报为 no-permission。
    if (menuFailure && entryVerdict.status === 'BLOCKED') return menuFailure
    return entryVerdict
  }

  const downstream = responseVerdict('detail', observation, expected, {
    page: '详情页',
    surface: '详情页',
    mismatchCode: 'detail-field-mismatch',
    missingCode: 'detail-field-missing'
  })
  if (downstream) return downstream

  return passed('detail-verified', expected)
}

/**
 * 编辑链裁决。
 *
 * edit.eligibility：浏览器真实列表中的合格数 + 只读状态探测结果。
 * edit.reach：当合格记录只能通过名称搜索定位时，是否成功在真实 UI 中浮出目标行。
 */
function describeProbeItem(item) {
  if (!item) return '未探测'
  if (!item.attempted) return '未探测'
  if (item.success) return `成功(total=${item.total ?? 0})`
  const reason = item.error
    || (item.httpStatus !== null ? `HTTP ${item.httpStatus}` : null)
    || (item.code !== null ? `业务码 ${item.code}` : null)
    || '未知失败'
  return `失败(${reason})`
}

function describeProbes(probeEval) {
  if (!probeEval) return 'draft=-，rejected=-'
  return `draft=${describeProbeItem(probeEval.draft)}，rejected=${describeProbeItem(probeEval.rejected)}`
}

export function classifyPatentEdit(edit = {}) {
  const expected = EDIT_EXPECTED
  const eligibility = edit.eligibility || {}
  const reach = edit.reach || {}
  const probeEval = eligibility.probe ? evaluateStatusProbes(eligibility.probe) : null

  if (eligibility.browserEligibleCount === 0) {
    if (reach.attempted && reach.reached === false) {
      return blocked('eligible-not-reachable', [
        `存在 draft/rejected 专利（只读探测 ${describeProbes(probeEval)}），` +
        `但通过真实名称搜索未能在列表中定位目标行：${reach.reason || '搜索结果未包含目标 ID'}`
      ], expected)
    }

    // 探测请求本身失败（HTTP/业务码/网络异常）时，不能把异常吞成数量 0，
    // 更不能据此判定“无合格状态”。
    if (probeEval && probeEval.failures.length > 0) {
      const names = probeEval.failures.map((item) => item.status).join('、')
      return blocked('status-probe-failed', [
        `draft/rejected 状态探测未全部成功（${describeProbes(probeEval)}），失败状态：${names}；` +
        '无法确认是否存在可编辑数据，不能判定为无合格状态'
      ], expected)
    }

    if (probeEval?.allSucceeded && (probeEval.knownEligible || 0) > 0) {
      return blocked('eligible-not-reachable', [
        `当前浏览器列表页没有可编辑记录；只读状态探测显示 draft=${probeEval.draft.total}、` +
        `rejected=${probeEval.rejected.total}，但未通过真实搜索浮出可点击行`
      ], expected)
    }

    const statusCounts = JSON.stringify(eligibility.statusCounts || {})
    if (probeEval?.allSucceeded) {
      return blocked('no-eligible-status', [
        `draft/rejected 探测均成功且总数为 0；当前真实列表也没有可编辑记录（状态分布 ${statusCounts}）`
      ], expected)
    }
    return blocked('no-eligible-status', [
      `当前真实列表没有 status=draft 或 status=rejected 的记录（状态分布 ${statusCounts}；状态探测未完整执行，未将失败按 0 处理）`
    ], expected)
  }

  if (reach.attempted && reach.reached === false) {
    return blocked('eligible-not-reachable', [reach.reason || '未能在搜索结果中定位目标记录'], expected)
  }

  const menuFailure = menuBootstrapFailure(edit.menu, expected)
  const entryVerdict = permissionVerdict(edit.entry, expected, '编辑')
  if (entryVerdict) {
    if (menuFailure && entryVerdict.status === 'BLOCKED') return menuFailure
    return entryVerdict
  }

  const downstream = responseVerdict('edit', edit, expected, {
    page: '编辑页',
    surface: '编辑表单',
    mismatchCode: 'form-backfill-mismatch',
    missingCode: 'form-control-missing'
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
export function aggregatePatentVerdict({ listVerdict, detailVerdict, editVerdict, executionError } = {}) {
  // 执行异常一票否决：无论列表/详情/编辑已裁决成什么，最终必须 FAIL，
  // 且 reasonCode 统一为 execution-error；不得被汇总成 PASS/BLOCKED/skip。
  if (executionError) {
    const message = typeof executionError === 'string'
      ? executionError
      : String(executionError?.message || executionError)
    return {
      status: 'FAIL',
      reasonCode: 'execution-error',
      reasons: [message],
      expected: detailVerdict?.expected || listVerdict?.expected || EDIT_EXPECTED,
      listVerdict: listVerdict || null,
      detailVerdict: detailVerdict || null,
      editVerdict: editVerdict || null
    }
  }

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

/**
 * Playwright 层是否允许把本次结果作为有效 BLOCKED 跳过。
 *
 * 真正的 BLOCKED（无记录、无权限、策略拦截、菜单初始化失败、无合格数据等）
 * 且详情链未 PASS 时可以 skip；但执行异常（FAIL/execution-error）永远不允许
 * 被包装成 test.skip，必须让用例失败。
 */
export function isSkippablePatentResult(result = {}) {
  if (result.executionError || result.reasonCode === 'execution-error') return false
  return result.status === 'BLOCKED' && result.detailVerdict?.status !== 'PASS'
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
    const resultText = field.missing
      ? '控件缺失'
      : (field.match ? '一致' : '不一致')
    lines.push(`| ${escapeCell(field.label)} | ${escapeCell(field.expected)} | ${escapeCell(field.actual)} | ${resultText} |`)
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
    const bodyMatchText = stage.request.bodyIdMatch === undefined
      ? '-'
      : (stage.request.bodyIdMatch === null ? 'unverified' : String(stage.request.bodyIdMatch))
    lines.push(`- 详情请求：${stage.request.method || 'POST'} ${escapeCell(stage.request.url || PATENT_API.detail)}；请求体 id=${stage.request.bodyId ?? '-'}，bodyIdMatch=${bodyMatchText}，blocked=${stage.request.blocked ?? false}`)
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
  if (result.menuBootstrap) {
    const menu = result.menuBootstrap
    lines.push(`- 菜单初始化：observed=${menu.observed}，HTTP=${menu.httpStatus ?? '-'}，code=${menu.code ?? '-'}，menuCount=${menu.menuCount ?? '-'}${menu.error ? `，错误=${escapeCell(menu.error)}` : ''}`)
  }
  if (result.selection?.statusCounts) {
    lines.push(`- 当前页状态分布：${escapeCell(JSON.stringify(result.selection.statusCounts))}`)
  }
  if (result.edit?.eligibility?.probe) {
    lines.push(`- 只读状态探测：${escapeCell(describeProbes(evaluateStatusProbes(result.edit.eligibility.probe)))}`)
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

  // 独立 API 请求（context.request：菜单初始化、状态探测）不经浏览器路由守卫，
  // 与 guard.decisions 分开审计；只记录方法/URL/状态/业务码/结果，不含 token。
  if (Array.isArray(result.apiAudit) && result.apiAudit.length) {
    lines.push('## 独立 API 请求审计（不经浏览器守卫）')
    lines.push('')
    lines.push('| 时间 | 类型 | 方法 | URL | HTTP | 业务码 | 结果 | 说明 |')
    lines.push('|---|---|---|---|---|---|---|---|')
    for (const item of result.apiAudit.slice(0, 50)) {
      lines.push([
        escapeCell(item.at || '-'),
        escapeCell(item.kind || '-'),
        escapeCell(item.method || '-'),
        escapeCell(item.url || '-'),
        escapeCell(item.httpStatus ?? '-'),
        escapeCell(item.code ?? '-'),
        escapeCell(item.outcome || '-'),
        escapeCell(item.error || '')
      ].join(' | ').replace(/^/, '| ').replace(/$/, ' |'))
    }
    lines.push('')
  }

  return `${lines.join('\n')}\n`
}
