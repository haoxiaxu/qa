/**
 * 断言类型注册表 —— `assert.type` 取值域的**唯一事实源**。

 *     - **取值域**：就是本文件的键（scripts/check-oracle.mjs 比对清单 assert.type）；
 *     - **实现**：src/capabilities/oracles/<端层>/<名字>.ts 一一对应导出函数；
 *     - **选择器**：只允许出现在 src/pages（check:oracle 机检）。
 *
 * 端层前缀即约束：`api.*` 只能出现在 tier=api 的用例，`ui.*` 只能出现在 tier=ui。
 * 这样「用例表说接口、脚本走浏览器」
 *
 * 新增一种断言的规范流程（不要跳过任何一步）：
 *   1) 在本表加一行 { tier, name, summary, required, optional }；
 *   2) 在 src/capabilities/oracles/<tier>/<name>.ts 写 `export async function <name>(ctx, spec)`；
 *   3) 在 src/capabilities/oracles/index.ts 注册；
 *   4) 在 config/case-catalog.mjs 里给用例写 assert: { type: '<tier>.<name>', ... }；
 *   5) `npm run check:oracle` 必须通过（它会检查 1~4 是否齐全），再跑一次真实用例。
 */

/** @typedef {'api'|'ui'} OracleTier */

/** 每个断言类型：必填字段与可选字段（只做结构校验，语义校验在解释器里） */
export const ORACLE_TYPES = {
  // ── 界面层 ────────────────────────────────────────────────────────────
  'ui.bubbles': {
    tier: 'ui',
    summary: '首页主视觉与能力气泡：形象存在 + 指定气泡齐全',
    required: ['names'],
    optional: ['requireMascot']
  },
  'ui.copy': {
    tier: 'ui',
    summary: '引导文案：指定范围内必须出现全部关键词，且未被截断',
    required: ['scope', 'contains'],
    optional: ['allowTruncate']
  },
  'ui.composer': {
    tier: 'ui',
    summary: '输入区控件完整性：能力下拉/占位词/附件/发送',
    required: [],
    optional: ['requireModeSelect', 'requirePlaceholder', 'requireUpload', 'requireSend', 'capabilityOptions']
  },
  'ui.bubbleSwitch': {
    tier: 'ui',
    summary: '点能力气泡：能力切换 + 带入预置词 + 选中态互斥（+ 可选回复标签/图像参数）',
    required: ['bubble'],
    optional: ['expectPreset', 'assertExclusive', 'expectReplyLabel', 'expectImageParams']
  },
  'ui.sendPreset': {
    tier: 'ui',
    summary: '预置词直接发送：真实调起能力并出现回复',
    required: ['bubble'],
    optional: ['expectReply']
  },
  'ui.cancelPreset': {
    tier: 'ui',
    summary: '取消预置词：输入框清空、不产生新消息、可重新带入',
    required: ['bubble'],
    optional: ['expectNoNewMessage', 'expectReentrant']
  },
  'ui.editPreset': {
    tier: 'ui',
    summary: '编辑预置词后发送：输入值等于修改后文本，回复内容体现修改',
    required: ['bubble', 'append'],
    optional: ['expectReplyText']
  },
  'ui.historyMenu': {
    tier: 'ui',
    summary: '近期对话分组与更多菜单项齐全',
    required: ['requireGroups', 'requireMenuItems'],
    optional: []
  },
  'ui.entry': {
    tier: 'ui',
    summary: '首页入口可见且可点击（资讯 + 指定入口）',
    required: ['entries'],
    optional: ['requireNews']
  },
  'ui.cardStream': {
    tier: 'ui',
    summary: '推荐型提问返回成果卡片流（而非表格/纯文本）',
    required: ['prompt'],
    optional: ['minCards', 'forbidTable', 'forbidPlainTextOnly']
  },
  'ui.cardFields': {
    tier: 'ui',
    summary: '推荐卡片字段完整性：逐字段非空/可见',
    required: ['prompt', 'fields'],
    optional: []
  },
  'ui.cardTruncate': {
    tier: 'ui',
    summary: '卡片简介截断与布局：行数上限 + 无横向滚动条',
    required: ['prompt'],
    optional: ['maxLines', 'forbidHorizontalScroll']
  },
  'ui.cardClick': {
    tier: 'ui',
    summary: '点击卡片跳转详情：URL 命中详情路由且标题与卡片名一致',
    required: ['prompt', 'detailPath'],
    optional: ['expectNameMatch']
  },
  'ui.cardCount': {
    tier: 'ui',
    summary: '首屏卡片数量精确等于 N',
    required: ['prompt', 'exactCards'],
    optional: ['forbidDuplicates']
  },
  'ui.loadMore': {
    tier: 'ui',
    summary: '查看更多：增量追加且原卡片不丢、不重复',
    required: ['prompt'],
    optional: ['expectAppendOnly']
  },
  'ui.emptyState': {
    tier: 'ui',
    summary: '零结果空态：展示空态、无 500、可恢复',
    required: ['prompt'],
    optional: ['forbidServerError', 'expectRecover']
  },
  'ui.favoriteToggle': {
    tier: 'ui',
    summary: '收藏状态：图标切换 + 计数 +N + 刷新后保持',
    required: ['prompt'],
    optional: ['expectPersistAfterReload']
  },
  'ui.unfavorite': {
    tier: 'ui',
    summary: '取消收藏：图标恢复 + 计数 -N + 刷新后保持',
    required: ['prompt'],
    optional: ['expectPersistAfterReload']
  },
  'ui.favoriteRealtime': {
    tier: 'ui',
    summary: '收藏数实时更新：不整体刷新即反映 N+1 / N',
    required: ['prompt'],
    optional: ['expectNoFullReload']
  },
  'ui.intent': {
    tier: 'ui',
    summary: '非推荐问法不触发卡片流，走结构化结果',
    required: ['ask'],
    optional: ['forbidCardStream', 'expectStructured']
  },
  'ui.intentDialog': {
    tier: 'ui',
    summary: '意向确认弹窗：标题/正文/按钮/单选组契约',
    required: ['outcome', 'action'],
    optional: ['expectTitle', 'expectMessage', 'expectButtons', 'expectRadioGroup', 'optionTexts', 'forbidCrossCityChoice', 'confirmEnabled', 'expectCrossCityHint', 'forbidQuoteSheet']
  },
  'ui.intentGuard': {
    tier: 'ui',
    summary: '必填校验拦截：提示文案 + 弹窗不关闭',
    required: ['outcome', 'action'],
    optional: ['expectPrompt', 'expectStayOpen']
  },
  'ui.intentCancel': {
    tier: 'ui',
    summary: '弹窗取消/关闭：关闭且停留详情页（可选可重开）',
    required: ['outcome', 'action'],
    optional: ['choice', 'expectStayOnDetail', 'expectReopen']
  },
  'ui.intentRoute': {
    tier: 'ui',
    summary: '选择是/否后的模块分流：路径 + opportunityType 命中目标模块 + 路径确已变化 + 目标页标题结构（写操作，需 ALLOW_WRITE + 审批）',
    // 必填只保留「选了什么」；targetModule 在解释器里强制，历史 expectModule 仍可解析，
    // 这样已审核的历史用例表不会因为注册表收紧而整表失效。
    required: ['outcome', 'choice'],
    optional: ['targetModule', 'expectModule', 'expectRecordId', 'action', 'forbidModule', 'requiresWrite']
  },
  'ui.permissionGuard': {
    tier: 'ui',
    summary: '越权拦截：提示/403/跳转，且不暴露内部字段',
    required: ['outcome', 'action'],
    optional: ['expectDenied', 'forbidInternalFields']
  },
  // ── 1.6 需求回归新增（组织排名 / 指标看板 / 入口 / 弹窗 / AI 辅助 / 列表契约）──
  'ui.rankBoard': {
    tier: 'ui',
    summary: '组织排名：指标列/行数/数值可读 + 序号连续 + 降序 + 组织唯一 + 可切换组织属性',
    required: ['page', 'metrics'],
    optional: ['minRows', 'requireOrgSwitch', 'allowZero', 'expectSequential', 'expectDescending', 'expectUniqueOrg']
  },
  'ui.textContract': {
    tier: 'ui',
    summary: '页面（可经多级进入）必须展示指定字段文案；用于详情页字段类需求',
    required: ['page', 'contains'],
    optional: ['forbid', 'via', 'minLength', 'path']
  },
  'ui.idempotent': {
    tier: 'ui',
    summary: '重复提交：连点两次后提交请求数不超上限 + 记录数不重复 + 无崩溃提示 + 有防重提示',
    required: ['page', 'entry', 'submitText'],
    optional: ['pick', 'observe', 'apiPattern', 'table', 'maxDelta', 'expectMessage', 'requiresWrite', 'via']
  },
  'ui.valueAgree': {
    tier: 'ui',
    summary: '跨源数值一致：页面指标 = 表格某列之和 / 文本标记次数 / 另一页面同名指标',
    required: ['page', 'metric', 'against'],
    optional: ['sumPage', 'table', 'column', 'otherPage', 'otherMetric', 'tolerance', 'marker', 'countPage']
  },
  'ui.permissionEntry': {
    tier: 'ui',
    summary: '入口权限隔离：超管可见且普通用户不可见（越权暴露即失败）',
    required: ['page', 'entry'],
    optional: ['role']
  },
  'ui.dialogGuard': {
    tier: 'ui',
    summary: '弹窗必填拦截：漏填点提交时弹窗不关闭且给出提示',
    required: ['page', 'entry', 'submitText', 'expectMessage'],
    optional: []
  },
  'ui.metricBoard': {
    tier: 'ui',
    summary: '指标看板：需求要求的每个指标都有数值',
    required: ['page', 'metrics'],
    optional: ['requireNumeric']
  },
  'ui.entryButton': {
    tier: 'ui',
    summary: '指定入口按钮存在且可点',
    required: ['page', 'entry'],
    optional: ['requireVisible', 'via', 'path']
  },
  'ui.dialogFlow': {
    tier: 'ui',
    summary: '入口→弹窗：指定文案/按钮/单选组齐全，且可取消关闭',
    required: ['page', 'entry', 'expectMessage'],
    optional: ['expectButtons', 'expectRadioGroup', 'cancelText', 'thenClick', 'via', 'path']
  },
  'ui.aiAssist': {
    tier: 'ui',
    summary: 'AI 辅助：入口进入→提示语→2~4 种可选答案→替换/弃用',
    required: ['page', 'entry'],
    optional: ['expectMessage', 'minOptions', 'maxOptions', 'expectButtons']
  },
  'ui.listContract': {
    tier: 'ui',
    summary: '表格列契约：指定列齐全 + 有数据行（可选导出入口）',
    required: ['page', 'columns'],
    optional: ['requireRows', 'requireExport', 'via', 'path']
  },
  'ui.promotionStats': {
    tier: 'ui',
    summary: '成果推广页可达：页面标识 + 统计区指标 + 列表接口 200 且无报错',
    required: ['metrics'],
    optional: ['requireList']
  },
  'ui.promotionList': {
    tier: 'ui',
    summary: '活动列表字段完整性：标题/封面/状态/时间/浏览回复/进入入口逐项非空可点',
    required: ['fields'],
    optional: []
  },
  'ui.promotionSearch': {
    tier: 'ui',
    summary: '活动标题关键词检索：结果均含关键词（或 expectEmpty 时为空态可恢复）',
    required: [],
    optional: ['expectHit', 'expectEmpty']
  },
  'ui.promotionDetail': {
    tier: 'ui',
    summary: '活动详情跳转：URL 带正确 recordId 且详情标题与列表一致',
    required: [],
    optional: ['expectTitleMatch']
  },
  // 声明式长尾：语义 ref + 谓词，口径在 config/expects.mjs，实现在 oracles/ui/expect.ts。
  // AI 生成的简单场景走这条，不再为每个场景新增具名解释器（具名解释器留给页面状态机）。
  'ui.expect': {
    tier: 'ui',
    summary: '声明式界面断言：setup 语义动作 + checks 谓词，ref 取自 src/pages/elements.ts',
    required: ['checks'],
    optional: ['setup']
  },

  // ── 接口层 ────────────────────────────────────────────────────────────
  'api.searchHit': {
    tier: 'api',
    summary: '检索命中：精确/模糊检索均返回且字段包含检索词',
    required: [],
    optional: ['exact', 'fuzzy', 'matchField', 'forbidUnrelated']
  },
  'api.searchSafe': {
    tier: 'api',
    summary: '注入/XSS 串按普通文本处理：不 500、不泄露全量',
    required: ['payloads'],
    optional: ['maxLeaked']
  },
  'api.searchSort': {
    tier: 'api',
    summary: '排序档位正确性与稳定性：各档位按对应字段单调 + 重复调用结果一致 + 非法档位被拒绝',
    required: ['keyword', 'rules'],
    optional: ['field', 'descending', 'stable', 'rejectInvalid']
  },
  'api.searchRankRule': {
    tier: 'api',
    summary: '排序档位到字段的映射：rules 里声明的每个字段都必须按该档位单调（覆盖「相关度」这类无同名字段的档位）',
    required: ['keyword', 'rules'],
    optional: ['descending']
  },
  'api.searchRange': {
    tier: 'api',
    summary: '范围检索：结果字段均落在区间内；非法区间返回参数错误',
    // from/to 故意不是必填：区间是「会过期的数据」，不是断言口径。
    // 清单只写 field，起止由 config/params.mjs 的 SEARCH_RANGE 在执行时补齐。
    required: ['field'],
    optional: ['from', 'to', 'rejectInvalid']
  },
  'api.mailLink': {
    tier: 'api',
    summary: '商机确认邮件链接路由与 recordId 一致性（recordId 应来自本次执行创建的记录）',
    required: ['route'],
    optional: ['recordId', 'expectRecordIdMatch', 'forbidRoute', 'timeoutMs']
  },

  // ── 结构化集合能力（U7） ───────────────────────────────────────────────
  'ui.countAtLeast': {
    tier: 'ui',
    summary: '集合数量达到最低要求（表格行数 ≥ minCount）',
    required: ['page', 'table', 'minCount'],
    optional: []
  },
  'ui.collectionEqualsApi': {
    tier: 'ui',
    summary: '页面表格集合与受控 API 来源集合按集合键、比较字段逐项核对并输出差异',
    required: ['page', 'table', 'key', 'source'],
    optional: ['params', 'fields', 'exact']
  },
  'ui.sumEquals': {
    tier: 'ui',
    summary: '表格某数值列求和与预期值比较（空值跳过、非数值报错、支持 tolerance）',
    required: ['page', 'table', 'column', 'expected'],
    optional: ['tolerance']
  },
  'ui.fieldEqualsEach': {
    tier: 'ui',
    summary: '表格每条记录的指定字段等于预期值/落在 oneOf 内，失败输出行号与差异',
    required: ['page', 'table', 'field'],
    optional: ['expected', 'oneOf']
  }
}

/** 合法断言类型名列表（顺序稳定，便于文档与报错） */
export const ORACLE_NAMES = Object.freeze(Object.keys(ORACLE_TYPES))

/** 端层 → 该端层允许的断言类型 */
export const ORACLE_BY_TIER = Object.freeze(
  ['api', 'ui'].reduce((acc, tier) => {
    acc[tier] = ORACLE_NAMES.filter((n) => ORACLE_TYPES[n].tier === tier)
    return acc
  }, {})
)

/** 取断言类型定义；未注册返回 null（调用方负责给出可执行的错误） */
export function oracleTypeOf(name) {
  return ORACLE_TYPES[String(name || '')] || null
}

/**
 * 结构校验：必填字段齐全、无未知字段。
 * 只做「长得对不对」，语义（如 exactCards 得是正整数）由解释器判断。
 * @returns {string[]} 问题列表，空数组表示通过
 */
export function validateOracleSpec(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return ['assert 必须是对象']
  const def = oracleTypeOf(spec.type)
  if (!def) return [`assert.type="${spec.type}" 未在 config/oracles.mjs 注册`]
  const problems = []
  for (const key of def.required) {
    if (!(key in spec)) problems.push(`${spec.type} 缺少必填字段 ${key}`)
  }
  const allowed = new Set(['type', ...def.required, ...def.optional])
  for (const key of Object.keys(spec)) {
    if (!allowed.has(key)) problems.push(`${spec.type} 出现未声明字段 ${key}（合法字段：${[...allowed].join('/')}）`)
  }
  return problems
}
