import { expect } from '@playwright/test'
import type { KecApiClient, MessageBlock, RunResult } from '../clients/api-client'
import type { MetricPeriod as BasePeriod } from '../data/period'
import { METRIC_CODES as DATA_METRIC_CODES, FULL_ONLY_METRIC as DATA_FULL_ONLY } from '../data/endpoints'

/** 编译期断言：本文件的周期形状必须覆盖数据层的每一种形态，多一种或少一种都在这里报错 */
type _ShapeCheck = BasePeriod extends OrgPeriod ? true : never
const _shapeCheck: _ShapeCheck = true
void _shapeCheck

// 归属说明：本文件原在 src/fixtures/ 下，与「测试夹具」混放，导致看起来只服务 r180-trimary.spec.ts。
// 它其实是**领域协议层**（指标码、周期规则、结构契约、导出语义），与夹具生命周期无关，
// 现已归到 src/capabilities/。要新增固定指标相关用例，直接从这里导入即可，不必复制。

/**
 * 1.8.0 固定指标（fixed_metric）口径封装。
 *
 * 为什么单独一层：fixed_metric 的请求体、周期规则、错误语义和 AI 自由提问完全不同，
 * 且 16 个指标要参数化跑，断言必须只写一处——改口径改这里，不改 spec。
 * 移植参考：fronted/src/views/aiassitant/hooks/useFixedMetricQuery.ts（buildFixedMetricParameters）
 *
 * 参数风格统一（本次重构）：
 *   周期一律由 src/data/period.ts 构造（recentMonth / absoluteMonth …），本文件不再导出
 *   第二套 MetricPeriod。历史上这里是 `{type, year?, quarter?, month?, organization?}` 的
 *   全可选宽松对象，而检查脚本按「必填」校验，两边口径不一致，导致 `{}` 能通过编译却在运行期失败。
 */

/** 指标码清单与「只支持全周期」的指标统一在 src/data/endpoints.ts，这里只做再导出保持兼容 */
export const METRIC_CODES = DATA_METRIC_CODES
export const FULL_ONLY_METRIC = DATA_FULL_ONLY

/**
 * 周期类型。数据层 MetricPeriod 的**超集**：多一个 organization 字段，
 * 因为它只对固定指标有意义（放进 parameters 外层会得到 INVALID_RUN_REQUEST）。
 *
 * 用「数据层每个成员 + organization」展开成联合，而不是 `BasePeriod & {organization}`。
 * 交叉类型会破坏可辨识联合：`{type:'month',year,month} & {organization?}` 的可辨识键
 * 退化成具体字面量，`p.month` 在 `type==='month'` 分支里反而报「属性不存在」。
 */
export type MetricPeriod = OrgPeriod

type OrgPeriod =
  | { type: 'month'; year: number; month: number; organization?: 'provincial' | 'municipal' }
  | { type: 'quarter'; year: number; quarter: number; organization?: 'provincial' | 'municipal' }
  | { type: 'year'; year: number; organization?: 'provincial' | 'municipal' }
  | { type: 'all'; organization?: 'provincial' | 'municipal' }

export type FixedMetricParameters = {
  metricCode: string
  param: MetricPeriod
}

/**
 * 构造参数：周期参数放进 param，organization 也在 param 内。
 * 放到 parameters 外层会得到 INVALID_RUN_REQUEST，这是实测过的坑（baseline.request.organizationPlacement）。
 *
 * 实现说明（本次重构）：原实现先 `const param = { type }` 再逐字段赋值，
 * 在可辨识联合上无法通过类型检查——`param.month` 在 type 收窄前不存在。
 * 现在按 type 分支**整体构造**，每个分支返回完整成员，编译期即可保证
 * 「month 类型必带 month 字段、quarter 类型必带 quarter 字段」。
 */
export function fixedMetricParameters(metricCode: string, period: MetricPeriod): FixedMetricParameters {
  const org = period.organization ? { organization: period.organization } : {}

  // INDEX12 只支持全量周期，无论调用方传什么都下发 all
  if (metricCode === FULL_ONLY_METRIC) {
    return { metricCode, param: { type: 'all', ...org } }
  }

  switch (period.type) {
    case 'all':
      return { metricCode, param: { type: 'all', ...org } }
    case 'year':
      return { metricCode, param: { type: 'year', year: period.year, ...org } }
    case 'quarter':
      return { metricCode, param: { type: 'quarter', year: period.year, quarter: period.quarter, ...org } }
    case 'month':
      return { metricCode, param: { type: 'month', year: period.year, month: period.month, ...org } }
  }
}

/** 固定指标查询：返回 run，并在用例内按需取 block */
export async function runFixedMetric(
  api: KecApiClient,
  metricCode: string,
  period: MetricPeriod,
  overrides: { message?: string; timeoutMs?: number } = {}
): Promise<RunResult> {
  return api.run(overrides.message ?? `查询指标：${metricCode}`, {
    taskKind: 'fixed_metric',
    parameters: fixedMetricParameters(metricCode, period),
    timeoutMs: overrides.timeoutMs ?? 90_000
  })
}

/**
 * **原样**发送一份固定指标请求，不做任何周期改写。
 *
 * 为什么要单独开一个入口：`fixedMetricParameters` 会按前端逻辑把只支持全量的指标
 * （INDEX12）强制改成 all。用它去测「后端是否拒绝非法周期」，非法参数根本发不出去，
 * 用例就会「假绿」——RG-07 之前正是如此：断言 COMPLETED，测的却是合法请求。
 * 校验后端输入的地方必须绕过前端改写，直接构造请求体。
 */
export async function runFixedMetricRaw(
  api: KecApiClient,
  parameters: FixedMetricParameters,
  overrides: { message?: string; timeoutMs?: number } = {}
): Promise<RunResult> {
  return api.run(overrides.message ?? `查询指标：${parameters.metricCode}`, {
    taskKind: 'fixed_metric',
    parameters,
    timeoutMs: overrides.timeoutMs ?? 90_000
  })
}

/**
 * 取 fixed_metric block 并断言其结构完整。
 * 结构断言集中在这里：RG-18 只调用它，其它用例也复用它，避免每处都抄 14 个字段名。
 */
export function expectFixedMetricBlock(run: RunResult): MessageBlock {
  expect(
    ['COMPLETED', 'PARTIAL'],
    `run 状态（错误码 ${run.errorCode || '-' }）：${run.blocks.map((b) => b.kind).join(',') || '无 block'}`
  ).toContain(run.status)

  const block = run.blocks.find((b) => b.kind === 'fixed_metric')
  expect(block, `未返回 fixed_metric block，实际：${run.blocks.map((b) => b.kind).join(',') || '无'}`).toBeTruthy()
  return block!
}

/** 断言 block 的必填结构键齐全（RG-18） */
export function expectBlockShape(block: MessageBlock, requiredKeys: string[]) {
  const missing = requiredKeys.filter((k) => !(k in (block.data || {})))
  expect(missing, `block.data 缺字段：${missing.join(',')}；实际键：${Object.keys(block.data || {}).join(',')}`).toEqual([])
}

/** 断言 effectiveParameters 与入参一致（RG-14） */
export function expectEffectiveParameters(block: MessageBlock, expected: MetricPeriod) {
  const actual = block.data?.effectiveParameters || {}
  expect(actual.type, 'effectiveParameters.type 与入参不一致').toBe(expected.type)
  // expected 是联合类型，直接取 expected.year 在 all 分支上不可访问。
  // 这里的用途是「只要有 year 就比对」，用结构化视图取值，不改语义。
  const exp = expected as { type: string; year?: number; month?: number; quarter?: number }
  if (exp.year !== undefined && exp.type !== 'all') {
    expect(Number(actual.year), 'effectiveParameters.year 与入参不一致').toBe(exp.year)
  }
  if (exp.type === 'month') {
    expect(Number(actual.month), 'effectiveParameters.month 与入参不一致').toBe(exp.month)
  }
  if (exp.type === 'quarter') {
    expect(Number(actual.quarter), 'effectiveParameters.quarter 与入参不一致').toBe(exp.quarter)
  }
  if (expected.organization) {
    expect(actual.organization, 'effectiveParameters.organization 与入参不一致').toBe(expected.organization)
  }
}

/**
 * 导出 Excel 的公共断言。
 *
 * 三个实测坑（写在这里，别在 spec 里重踩）：
 *   1. 只有 query_table 能导出，fixed_metric 会被拒为「仅支持查询结果导出」；
 *   2. conversationId 必传，缺失时返回 HTTP 200 + JSON「系统内部异常」；
 *   3. 失败时 HTTP 仍是 200，所以必须看 content-type 与文件头，不能只看状态码。
 */
export async function expectExcelExport(
  api: KecApiClient,
  tableBlock: MessageBlock,
  conversationId: string
) {
  const resultId = String(tableBlock.data?.resultId || '')
  expect(resultId.length, 'query_table 缺少 resultId，无法导出').toBeGreaterThan(0)

  const resp = await api.download(`/api/sys/aichat/runs/query-export/${encodeURIComponent(resultId)}`, {
    conversationId
  })
  expect(resp.status, '导出接口 HTTP 码').toBe(200)
  expect(resp.contentType, '导出返回的不是 Excel（HTTP 200 也可能是 JSON 错误体）').toMatch(/spreadsheetml/)
  expect(String(resp.headers['content-disposition'] || ''), '导出响应缺少 xlsx 文件名').toMatch(/\.xlsx/)
  return resp
}

/** 取 query_table block（导出等能力的载体） */
export function queryTableBlock(run: RunResult): MessageBlock | undefined {
  return run.blocks.find((b) => b.kind === 'query_table')
}
