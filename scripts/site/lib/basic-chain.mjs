/**
 * 基础资料模块（论文/标准/软著/获奖/三首/转化清单/研发项目）只读业务链的纯判定与模块差异表（Day 5 / WP2）。
 *
 * 差异来自真实源码，而不是按模块名猜：
 * - 8 个模块共用同一套列表 + 详情 + addEdit 结构；
 * - 列表接口统一 POST /api/sys/outcomemanage/{key}/page，data 直接是数组、总数在 totalRecords；
 * - 详情接口统一 POST /{key}/detail，id 在请求体；
 * - 仅 draft/rejected 允许编辑；
 * - admin 同时有 view/del 权限时，详情入口收在“更多”下拉；
 * - 各模块详情/表单字段不同，差异全部收在 BASIC_MODULES 配置里。
 *
 * 本文件不依赖 Playwright；浏览器采集由 site/lib/basic-chain.ts 负责。
 * 状态仍只有 PASS / FAIL / BLOCKED，reasonCode 只细分原因。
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

export const BASIC_STATUS_LABELS = Object.freeze({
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

const EDIT_STATUSES = Object.freeze(['draft', 'rejected'])

function api(apiKey) {
  return Object.freeze({
    page: `/api/sys/outcomemanage/${apiKey}/page`,
    detail: `/api/sys/outcomemanage/${apiKey}/detail`
  })
}

function field(key, label, extra = {}) {
  return Object.freeze({ key, label, detailKey: key, ...extra })
}

/**
 * 7 个新增模块的差异表。字段只选页面明确用 `res.data[id] || '-'` 直出、
 * 且 addEdit 用文本输入框回填的稳定字段；枚举/日期/附件不参与脆弱比对。
 */
export const BASIC_MODULES = Object.freeze([
  Object.freeze({
    key: 'paper',
    name: '论文',
    route: '/paperManage',
    apiKey: 'thesis',
    pages: { list: 'platform.PaperManage', detail: 'platform.PaperDetail', edit: 'platform.PaperEdit' },
    title: { label: '论文名称', field: 'thesisName', placeholder: '请输入论文名称' },
    statuses: EDIT_STATUSES,
    permissions: { update: 'updateThesis', delete: 'delThesis', view: 'viewThesis', revoke: 'PaperRevoke' },
    detailFields: [
      field('thesisNumber', '论文编号', { emptyAs: '-' }),
      field('thesisName', '论文名称', { emptyAs: '-' }),
      field('mainCompleter', '主要完成人', { emptyAs: '-' })
    ],
    formFields: [
      field('thesisNumber', '论文编号'),
      field('thesisName', '论文名称'),
      field('mainCompleter', '主要完成人')
    ],
    api: api('thesis')
  }),
  Object.freeze({
    key: 'standard',
    name: '标准',
    route: '/standardManage',
    apiKey: 'standard',
    pages: { list: 'platform.StandardManage', detail: 'platform.StandardDetail', edit: 'platform.StandardEdit' },
    title: { label: '标准名称', field: 'standardName', placeholder: '请输入标准名称' },
    statuses: EDIT_STATUSES,
    permissions: { update: 'updateStandard', delete: 'delStandard', view: 'viewStandard', revoke: 'StandardRevoke' },
    // 详情页“标准号”的 label 实际写成“标准”（页面缺陷），不把它纳入稳定字段比对。
    detailFields: [
      field('standardName', '标准名称', { emptyAs: '-' }),
      field('field', '所属领域', { emptyAs: '-' }),
      field('standardStatus', '标准状态', { emptyAs: '-' })
    ],
    formFields: [
      field('standardNumber', '标准号'),
      field('standardName', '标准名称'),
      field('field', '所属领域'),
      field('standardStatus', '标准状态')
    ],
    api: api('standard')
  }),
  Object.freeze({
    key: 'copyright',
    name: '软著',
    route: '/copyrightManage',
    apiKey: 'softwareright',
    pages: { list: 'platform.CopyrightManage', detail: 'platform.CopyrightDetail', edit: 'platform.CopyrightEdit' },
    title: { label: '软件名称', field: 'softwareName', placeholder: '请输入软件名称' },
    statuses: EDIT_STATUSES,
    permissions: { update: 'updateSoftwareRight', delete: 'delSoftwareRight', view: 'viewSoftwareRight', revoke: 'CopyRightRevoke' },
    detailFields: [
      field('registrationNumber', '登记号', { emptyAs: '-' }),
      field('certificateNumber', '证书号', { emptyAs: '-' }),
      field('softwareName', '软件名称', { emptyAs: '-' }),
      field('copyrightOwner', '著作权人', { emptyAs: '-' })
    ],
    formFields: [
      field('registrationNumber', '登记号'),
      field('certificateNumber', '证书号'),
      field('softwareName', '软件名称'),
      field('copyrightOwner', '著作权人')
    ],
    api: api('softwareright')
  }),
  Object.freeze({
    key: 'award',
    name: '获奖',
    route: '/awardManage',
    apiKey: 'award',
    pages: { list: 'platform.AwardManage', detail: 'platform.AwardDetail', edit: 'platform.AwardEdit' },
    title: { label: '成果名称', field: 'achievementName', placeholder: '请输入成果名称' },
    statuses: EDIT_STATUSES,
    permissions: { update: 'updateAward', delete: 'delAward', view: 'viewAward', revoke: 'AwardRevoke' },
    detailFields: [
      field('achievementName', '成果名称', { emptyAs: '-' }),
      field('awardName', '奖项名称', { emptyAs: '-' }),
      field('awardGrade', '奖项等级', { emptyAs: '-' }),
      field('completionUnitNames', '完成单位', { emptyAs: '-' })
    ],
    // 获奖年份/获奖级别/社会力量细分等级是日期或枚举，奖项名称是下拉，均不参与文本回填比对。
    formFields: [
      field('achievementName', '成果名称'),
      field('awardGrade', '奖项等级')
    ],
    api: api('award')
  }),
  Object.freeze({
    key: 'threeTop',
    name: '三首',
    route: '/threeTopManage',
    apiKey: 'threefirst',
    pages: { list: 'platform.ThreeTopManage', detail: 'platform.ThreeTopDetail', edit: 'platform.ThreeTopEdit' },
    title: { label: '产品名称', field: 'productName', placeholder: '请输入产品名称' },
    statuses: EDIT_STATUSES,
    permissions: { update: 'updateThreeFirst', delete: 'delThreeFirst', view: 'viewThreeFirst', revoke: 'ThreeTopRevoke' },
    // 认定类型是枚举、有效期由起止日期拼接、认定时间是日期，均不纳入稳定字段。
    detailFields: [
      field('recognitionDepartment', '认定部门', { emptyAs: '-' }),
      field('productName', '产品名称', { emptyAs: '-' })
    ],
    formFields: [
      field('recognitionDepartment', '认定部门'),
      field('productName', '产品名称')
    ],
    api: api('threefirst')
  }),
  Object.freeze({
    key: 'list',
    name: '转化清单',
    route: '/listManage',
    apiKey: 'achivementconversion',
    pages: { list: 'platform.ListManage', detail: 'platform.ListDetail', edit: 'platform.ListEdit' },
    title: { label: '成果名称', field: 'achievementName', placeholder: '请输入成果名称' },
    statuses: EDIT_STATUSES,
    permissions: { update: 'updateAchievement', delete: 'delAchievement', view: 'viewAchievement', revoke: 'ListRevoke' },
    // 成果类型/产品属性是枚举，产品总述过长，不纳入稳定字段。
    detailFields: [
      field('version', '所属版本', { emptyAs: '-' }),
      field('achievementId', '清单成果ID值', { emptyAs: '-' }),
      field('achievementName', '成果名称', { emptyAs: '-' }),
      field('salesUnitNames', '销售单位', { emptyAs: '-' }),
      field('researchUnitNames', '研发单位', { emptyAs: '-' }),
      field('achievementZone', '成果分区', { emptyAs: '-' }),
      field('starLevel', '星级', { emptyAs: '-' })
    ],
    formFields: [
      field('version', '所属版本'),
      field('achievementId', '清单成果ID值'),
      field('achievementName', '成果名称'),
      field('achievementZone', '成果分区'),
      field('starLevel', '星级')
    ],
    api: api('achivementconversion')
  }),
  Object.freeze({
    key: 'research',
    name: '研发项目',
    route: '/researchManage',
    apiKey: 'project',
    pages: { list: 'platform.ResearchManage', detail: 'platform.ResearchDetail', edit: 'platform.ResearchEdit' },
    title: { label: '项目名称', field: 'projectName', placeholder: '请输入项目名称' },
    statuses: EDIT_STATUSES,
    permissions: { update: 'updateProject', delete: 'delProject', view: 'viewProject', revoke: 'ResearchRevoke' },
    // 项目类型/项目级别是枚举、项目年份是日期，不纳入稳定字段。
    detailFields: [
      field('projectName', '项目名称', { emptyAs: '-' }),
      field('projectNumber', '项目编号', { emptyAs: '-' }),
      field('leadingUnitName', '牵头单位', { emptyAs: '-' }),
      field('projectAmount', '项目金额(万元)', { emptyAs: '-' })
    ],
    formFields: [
      field('projectName', '项目名称'),
      field('projectNumber', '项目编号'),
      field('projectAmount', '项目金额(万元)')
    ],
    api: api('project')
  })
])

export function getBasicModule(key) {
  return BASIC_MODULES.find((item) => item.key === key) || null
}

/**
 * 校验详情请求体中的 id，三态返回：
 * - true：请求体存在 id 且与目标记录一致；
 * - false：请求体缺少 id 或 id 不一致（明确 FAIL）；
 * - null：请求体未知，不能判一致，只能 BLOCKED。
 */
export function detailBodyIdMatch(postData, expectedId) {
  if (!postData || typeof postData !== 'object') return null
  if (!('id' in postData) || postData.id === null || postData.id === undefined || postData.id === '') {
    return false
  }
  return statusKey(postData.id) === statusKey(expectedId)
}

/** 判断一个已裁决请求是否为该模块的业务写接口（add/edit/delete/revoke）。 */
export function isBasicWritePath(profile, pathname) {
  const key = String(profile?.apiKey || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (!key) return false
  return new RegExp(`/api/sys/outcomemanage/${key}/(?:add|edit|delete|revoke)(?:/|$)`, 'i')
    .test(String(pathname || ''))
}

/**
 * 从真实分页记录中选编辑候选：只取 draft/rejected，且必须有可搜索标题。
 * 优先级：
 * 1. 标题长度不超过 60，避免 500 字长名称在查询框被截断后无法定位；
 * 2. 对比字段去重值更多，避免“名称/编号/完成人全是同一个词”的弱证据记录；
 * 3. 标题更短、列表位置更靠前。
 * 若没有短标题，则退回所有非空标题，仍按字段区分度优先。
 */
export function selectBasicEditable(records, statuses = EDIT_STATUSES, titleKey = 'title', compareFields = []) {
  const all = Array.isArray(records) ? records : []
  const allowed = new Set((statuses || []).map(statusKey))
  const fields = Array.isArray(compareFields) ? compareFields : []
  const eligible = []
  const statusCounts = {}

  all.forEach((record, index) => {
    const status = statusKey(record?.status)
    statusCounts[status || 'unknown'] = (statusCounts[status || 'unknown'] || 0) + 1
    if (!allowed.has(status)) return
    const title = normalizeFieldValue(record?.[titleKey])
    const values = new Set()
    for (const field of fields) {
      const value = normalizeFieldValue(record?.[field])
      if (value) values.add(value)
    }
    eligible.push({
      index,
      id: statusKey(record?.id),
      title,
      status,
      statusLabel: BASIC_STATUS_LABELS[status] || status,
      distinctFieldCount: values.size
    })
  })

  const withTitle = eligible.filter((item) => item.id && item.title)
  const shortTitle = withTitle.filter((item) => item.title.length <= 60)
  const pool = shortTitle.length ? shortTitle : withTitle
  const searchable = pool
    .sort((a, b) => b.distinctFieldCount - a.distinctFieldCount
      || a.title.length - b.title.length
      || a.index - b.index)

  return {
    eligible,
    eligibleCount: eligible.length,
    searchableCount: withTitle.length,
    selected: searchable[0] || null,
    statusCounts
  }
}

const LIST_EXPECTED = (profile) => [
  `POST ${profile.api.page} 成功（HTTP 200 / code 0）`,
  `当前查询条件下存在${profile.name}记录`
]

const DETAIL_EXPECTED = (profile) => [
  `列表记录具备真实详情入口（直接按钮或“更多”下拉项）`,
  `详情 URL 动态 ID 与列表记录一致`,
  `POST ${profile.api.detail} 成功且请求体 id 正确`,
  `${profile.name}详情描述列表关键字段与接口数据一致`,
  '全程不出现该模块业务写请求'
]

const EDIT_EXPECTED = (profile) => [
  `存在 status=draft 或 status=rejected 的真实${profile.name}记录`,
  '该记录的编辑按钮可用（update 权限且状态可编辑）',
  '编辑 URL 动态 ID 与列表记录一致',
  `POST ${profile.api.detail} 成功且请求体 id 正确`,
  `${profile.name}编辑表单关键字段与详情数据一致`,
  '不点击保存/确定，不产生该模块业务写请求'
]

/** 列表阶段裁决：接口失败优先于无数据。 */
export function classifyBasicList(profile, observation = {}) {
  const list = observation.list || {}
  const recordCount = Number.isInteger(observation.recordCount)
    ? observation.recordCount
    : (Number(list.recordCount) || 0)
  const expected = LIST_EXPECTED(profile)

  if (list.blocked) {
    return blocked('policy-blocked', [`${profile.name}分页查询被只读请求策略拦截：${profile.api.page}`], expected)
  }
  if (!list.observed) {
    return failed('list-api-not-observed', [`未观察到 POST ${profile.api.page} 响应`], expected)
  }
  if (list.httpStatus !== 200) {
    return failed('list-api-failed', [`${profile.name}分页接口 HTTP ${list.httpStatus}`], expected)
  }
  if (list.code !== 0) {
    return failed('list-api-failed', [`${profile.name}分页接口业务码 ${list.code}（期望 0）`], expected)
  }
  if (recordCount === 0) {
    return blocked('no-record', [`当前查询条件下${profile.name}列表没有记录`], expected)
  }
  return passed('list-ready', expected)
}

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
  return blocked('menu-bootstrap-failed', [
    `真实菜单初始化失败（${detail}）；入口缺失/禁用不能直接判定为无权限`
  ], expected)
}

function permissionVerdict(entry, expected, target) {
  if (entry?.state === 'allowed') return null
  if (entry?.state === 'disabled') {
    return blocked('no-permission', [`合格记录的${target}入口为禁用状态`], expected)
  }
  if (entry?.state === 'absent') {
    return blocked('no-permission', [
      `页面未渲染${target}入口：当前身份缺少对应权限码，或“更多”下拉结构未出现`
    ], expected)
  }
  return blocked('no-permission', [`${target}入口状态无法确认`], expected)
}

function responseVerdict(profile, stage, { request = {}, response = {}, navigation = {}, comparison = {}, safety = {} }, expected, labels) {
  if (navigation.idMatch === false) {
    return failed('id-mismatch', [
      `列表记录 ID 为 ${navigation.expectedId || '(空)'}，实际${labels.page} URL ID 为 ${navigation.actualId || '(空)'}`
    ], expected)
  }

  if (response.blocked || request.blocked) {
    return blocked('policy-blocked', [`${profile.name}详情接口被只读请求策略拦截：${profile.api.detail}（${labels.surface}）`], expected)
  }
  if (!response.observed) {
    return failed('detail-api-not-observed', [`未观察到${labels.surface} POST ${profile.api.detail} 响应`], expected)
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
    if (names) return failed(labels.mismatchCode, [`${labels.surface}字段与详情接口不一致：${names}`], expected)
  }
  if ((safety.unexpectedWriteCount || 0) > 0) {
    return failed('unexpected-write-request', [
      `链路中出现 ${safety.unexpectedWriteCount} 个${profile.name}业务写请求（add/edit/delete/revoke）`
    ], expected)
  }
  return null
}

/** 详情链裁决。 */
export function classifyBasicDetail(profile, observation = {}) {
  const expected = DETAIL_EXPECTED(profile)
  const menuFailure = menuBootstrapFailure(observation.menu, expected)
  const entryVerdict = permissionVerdict(observation.entry, expected, '详情')
  if (entryVerdict) {
    if (menuFailure && entryVerdict.status === 'BLOCKED') return menuFailure
    return entryVerdict
  }

  const downstream = responseVerdict(profile, 'detail', observation, expected, {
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
 * eligibility 来自只读 page 接口扫描（最多 3 页 × 100 条），不是猜 ID；
 * reach 表示候选 ID 是否能在真实 UI 的名称搜索结果中浮出。
 */
export function classifyBasicEdit(profile, edit = {}) {
  const expected = EDIT_EXPECTED(profile)
  const eligibility = edit.eligibility || {}
  const reach = edit.reach || {}

  if (eligibility.scanFailedCount > 0 && !eligibility.searchableCount) {
    return blocked('eligible-scan-failed', [
      `${profile.name}可编辑数据扫描未全部成功（失败 ${eligibility.scanFailedCount} 页），` +
      '且未找到可定位的 draft/rejected 数据；无法确认是否存在合格数据，不能判定为无合格状态'
    ], expected)
  }

  if (!eligibility.eligibleCount) {
    const statusCounts = JSON.stringify(eligibility.statusCounts || {})
    return blocked('no-eligible-status', [
      `扫描到的真实${profile.name}记录没有 status=draft 或 status=rejected（状态分布 ${statusCounts}）`
    ], expected)
  }

  if (eligibility.eligibleCount > 0 && !eligibility.searchableCount) {
    return blocked('eligible-without-title', [
      `存在 ${eligibility.eligibleCount} 条 draft/rejected 记录，但都缺少可用于真实搜索的名称，无法从 UI 定位`
    ], expected)
  }

  if (reach.attempted && reach.reached === false) {
    return blocked('eligible-not-reachable', [reach.reason || '未能在搜索结果中定位目标记录'], expected)
  }
  if (!reach.attempted) {
    return blocked('eligible-not-reachable', ['未尝试通过真实搜索定位可编辑记录'], expected)
  }

  const menuFailure = menuBootstrapFailure(edit.menu, expected)
  const entryVerdict = permissionVerdict(edit.entry, expected, '编辑')
  if (entryVerdict) {
    if (menuFailure && entryVerdict.status === 'BLOCKED') return menuFailure
    return entryVerdict
  }

  const downstream = responseVerdict(profile, 'edit', edit, expected, {
    page: '编辑页',
    surface: '编辑表单',
    mismatchCode: 'form-backfill-mismatch',
    missingCode: 'form-control-missing'
  })
  if (downstream) return downstream

  return passed('edit-backfill-verified', expected)
}

/**
 * 汇总两阶段结论：详情 PASS + 编辑 BLOCKED 时总状态 PASS，但保留编辑 BLOCKED 原因码；
 * 执行异常永远 FAIL/execution-error，不得被包装成跳过。
 */
export function aggregateBasicVerdict({ listVerdict, detailVerdict, editVerdict, executionError } = {}) {
  if (executionError) {
    const message = typeof executionError === 'string'
      ? executionError
      : String(executionError?.message || executionError)
    return {
      status: 'FAIL',
      reasonCode: 'execution-error',
      reasons: [message],
      expected: detailVerdict?.expected || listVerdict?.expected || [],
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
    const v = detailVerdict || blocked('detail-not-executed', ['详情链未执行'], [])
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

export function isSkippableBasicResult(result = {}) {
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
  for (const item of fields) {
    const resultText = item.missing ? '控件缺失' : (item.match ? '一致' : '不一致')
    lines.push(`| ${escapeCell(item.label)} | ${escapeCell(item.expected)} | ${escapeCell(item.actual)} | ${resultText} |`)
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
  for (const reason of verdict.reasons || []) lines.push(`- 原因：${escapeCell(reason)}`)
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
    lines.push(`- 详情请求：${stage.request.method || 'POST'} ${escapeCell(stage.request.url || '')}；请求体 id=${stage.request.bodyId ?? '-'}，bodyIdMatch=${bodyMatchText}，blocked=${stage.request.blocked ?? false}`)
  }
  if (stage.response) {
    lines.push(`- 详情响应：observed=${stage.response.observed}，HTTP=${stage.response.httpStatus ?? '-'}，code=${stage.response.code ?? '-'}，blocked=${stage.response.blocked ?? false}`)
  }
  if (stage.fields?.length) {
    lines.push('', '### 字段对比', '', renderFieldTable(stage.fields))
    if (stage.evidence?.weak) {
      lines.push('', `> 弱证据：${stage.fields.length} 个对比字段只有 ${stage.evidence.distinctCount} 个不同取值，无法排除标签与值错位；建议补一条各字段取值不同的 draft/rejected 数据。`)
    }
  }
  if (stage.skippedFields?.length) {
    lines.push(`- 跳过空值字段：${stage.skippedFields.map((item) => item.label).join('、')}`)
  }
  if (stage.screenshot) lines.push(`- 截图：${stage.screenshot}`)
  lines.push('')
  return lines.join('\n')
}

export function renderBasicChainMarkdown(result) {
  const profile = result.profile
  const lines = []
  lines.push(`# ${profile.name}管理 → 详情 → 编辑 自动化链路报告`)
  lines.push('')
  lines.push(`- 运行时间：${result.startedAt} ~ ${result.finishedAt}`)
  lines.push(`- 角色：${result.role}`)
  lines.push(`- 页面：${profile.pages.list} / ${profile.pages.detail} / ${profile.pages.edit}`)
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
  if (Array.isArray(result.records) && result.records.length) {
    lines.push('')
    lines.push('| # | ID | status | 名称 |')
    lines.push('|---|---|---|---|')
    result.records.slice(0, 10).forEach((row, index) => {
      lines.push(`| ${index} | ${escapeCell(row.id)} | ${escapeCell(row.status)} | ${escapeCell(row.title)} |`)
    })
  }
  lines.push('')

  lines.push(renderStage('详情链', result.detail))
  lines.push(renderStage('编辑链', result.edit))

  const safety = result.safety || {}
  lines.push('## 安全与证据')
  lines.push('')
  lines.push(`- 业务写请求数：${safety.writeCount ?? 0}（放行=${safety.allowedWriteCount ?? 0}，拦截=${safety.blockedWriteCount ?? 0}）`)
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