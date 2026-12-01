import { expect } from '@playwright/test'
import type { KecApiClient, MessageBlock, RunResult } from '../clients/api-client'

// 归属说明：本文件原在 src/fixtures/ 下，与「测试夹具」混放，导致看起来只服务 r180-trimary.spec.ts。
// 它其实是**领域协议层**（指标码、周期规则、结构契约、导出语义），与夹具生命周期无关，
// 现已归到 src/capabilities/。要新增固定指标相关用例，直接从这里导入即可，不必复制。

/**
 * 1.8.0 固定指标（fixed_metric）口径封装。
 *
 * 为什么单独一层：fixed_metric 的请求体、周期规则、错误语义和 AI 自由提问完全不同，
 * 且 16 个指标要参数化跑（RG-13/14/16/17），断言必须只写一处——改口径改这里，不改 spec。
 * 移植参考：fronted/src/views/aiassitant/hooks/useFixedMetricQuery.ts（buildFixedMetricParameters）
 */

export const METRIC_CODES = [
  'INDEX01', 'INDEX02', 'INDEX03', 'INDEX04',
  'INDEX05', 'INDEX06', 'INDEX07', 'INDEX08',
  'INDEX09', 'INDEX10', 'INDEX11', 'INDEX12',
  'INDEX13', 'INDEX14', 'INDEX15', 'INDEX16'
] as const

/** 接口接受但不在 metrics[] 清单里的码（前端下拉隐藏，见 baseline.gaps / GAP-180-13） */
export const HIDDEN_METRIC_CODES = ['INDEX17'] as const

/** INDEX12 只支持全量；其余四个周期都支持 */
export const FULL_ONLY_METRIC = 'INDEX12'

export type MetricPeriod = {
  type: 'all' | 'year' | 'quarter' | 'month'
  year?: number
  quarter?: number
  month?: number
  organization?: 'provincial' | 'municipal'
}

export type FixedMetricParameters = {
  metricCode: string
  param: MetricPeriod
}

/**
 * 构造参数：周期参数放进 param，organization 也在 param 内。
 * 放到 parameters 外层会得到 INVALID_RUN_REQUEST，这是实测过的坑（baseline.request.organizationPlacement）。
 */
export function fixedMetricParameters(metricCode: string, period: MetricPeriod): FixedMetricParameters {
  const type = metricCode === FULL_ONLY_METRIC ? 'all' : period.type
  const param: MetricPeriod = { type }
  if (type !== 'all') {
    param.year = period.year
    if (type === 'month') param.month = period.month
    if (type === 'quarter') param.quarter = period.quarter
  }
  if (period.organization) param.organization = period.organization
  return { metricCode, param }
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
  if (expected.year !== undefined && expected.type !== 'all') {
    expect(Number(actual.year), 'effectiveParameters.year 与入参不一致').toBe(expected.year)
  }
  if (expected.type === 'month') {
    expect(Number(actual.month), 'effectiveParameters.month 与入参不一致').toBe(expected.month)
  }
  if (expected.type === 'quarter') {
    expect(Number(actual.quarter), 'effectiveParameters.quarter 与入参不一致').toBe(expected.quarter)
  }
  if (expected.organization) {
    expect(actual.organization, 'effectiveParameters.organization 与入参不一致').toBe(expected.organization)
  }
}

/** 从 rows 汇总数值列（rows 为 [名称, 数值] 二元数组） */
export function sumMetricRows(block: MessageBlock): number {
  const rows: any[] = Array.isArray(block.data?.rows) ? block.data.rows : []
  return rows.reduce((acc, row) => acc + (Number(Array.isArray(row) ? row[1] : 0) || 0), 0)
}

/** summary.status 取值校验（RG-17 空数据降级） */
export function expectSummaryStatus(block: MessageBlock, allowed: string[]) {
  const status = block.data?.summary?.status
  expect(status, `summary.status 不在允许集合 ${allowed.join('/')}，实际 ${status}`).toBeTruthy()
  expect(allowed).toContain(String(status))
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
