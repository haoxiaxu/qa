/**
 * 接口路径与指标码的**唯一事实源**。
 *
 * 为什么要有这个文件：
 *   旧代码在 spec 里散着裸路径——`r181-delta.spec.ts:46/70/91/102` 四处
 *   `api.get('/api/sys/analytics/reports/definitions')`，`smoke.spec.ts:81` 和
 *   `pages.spec.ts:25` 各自写 `r.url().includes('/api/')`。
 *   后端一旦调整前缀（如加版本号 `/api/v2/`），要在整个仓库里 grep 替换，
 *   其中必然漏掉一两处，表现是「部分用例莫名其妙开始 404」。
 *
 * 约定：
 *   - 只放**路径常量**与**路径构造器**，不要在这里发请求；
 *   - 指标码这类「会随版本增删的枚举」优先从接口读（见 metricsFromApi），
 *     本文件的是**离线兜底清单**，用于断言「清单必须包含这些」以及参数化展开。
 */

/** 接口路径前缀。改版时只动这一处 */
export const API_PREFIX = '/api'
export const SYS = `${API_PREFIX}/sys`

export const PATHS = {
  /** 登录换 token */
  login: `${SYS}/login`,
  /** AI 对话：提交一次提问 */
  aiRun: `${SYS}/aichat/runs`,
  /** AI 对话：按 runId 轮询结果 */
  aiRunById: (runId: string) => `${SYS}/aichat/runs/${encodeURIComponent(runId)}`,
  /** AI 能力清单（含固定指标字典） */
  aiCapabilities: `${SYS}/aichat/capabilities`,
  /** 报表定义 */
  reportDefinitions: `${SYS}/analytics/reports/definitions`,
  /** 报表交付状态 */
  reportDelivery: `${SYS}/analytics/reports/delivery`,
  /** 报表覆盖率 */
  reportCoverage: `${SYS}/analytics/reports/coverage`,
  /** 成果集市热门 */
  marketTop: `${SYS}/market/top`,
  /** 成果集市列表 */
  marketList: `${SYS}/market/list`
} as const

/**
 * 固定指标兜底清单（需求 3.1.1 点名的六类 + 实现提供的其余指标）。
 *
 * 为什么要有兜底：断言「清单必须覆盖需求点名指标」时需要一个**独立于实现**的参照，
 * 若直接从接口读再断言同一个接口，就成了自证。这里的清单来自需求文档与 1.8.0 实测，
 * 由 scripts/check-data-coupling.mjs 提示与接口实际清单的差异（只提示、不阻断）。
 */
export const REQUIRED_METRIC_KEYWORDS = ['上架成果数', '推广', '商机', '创收', '节约成本', '节约人工'] as const

/** 只支持全周期查询的指标（传 month/quarter 会被实现拒绝或静默改写） */
export const FULL_ONLY_METRIC = 'INDEX12'

/**
 * 参数化展开用的指标码清单。
 * **注意**：这是「要覆盖哪些指标」的选择，不是「实现支持哪些」的事实——
 * 后者应从接口读。两者的差异由 check-data-coupling 提示。
 */
export const METRIC_CODES = [
  'INDEX01',
  'INDEX02',
  'INDEX03',
  'INDEX04',
  'INDEX05',
  'INDEX06',
  'INDEX07',
  'INDEX08',
  'INDEX09',
  'INDEX10',
  'INDEX11',
  'INDEX12',
  'INDEX13',
  'INDEX14',
  'INDEX15',
  'INDEX16'
] as const
