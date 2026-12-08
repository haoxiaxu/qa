import { expect } from '@playwright/test'
import type { OracleMeta } from '../index'
import type { ApiOracleClient } from '../../oracle-context'
import { SEARCH_PAGE } from './shared'
import { sortValueOf } from './sorting'

/**
 * api.searchRange —— 范围检索（入库时间等）。
 *
 * 对应用例：AI-026（P1）
 * 用例预期：「按入库时间区间检索返回的成果均落在区间内」/「非法区间返回参数错误」。
 *
 * 旧实现里「时间」虽然被正则抽成检索词，实际却是把 `2026-06-01` 当关键词做全文检索：
 * 既没筛区间，也没核对结果时间 —— 断言与预期完全脱节。
 *
 * 区间从哪来：清单只声明**字段名**（field）与是否校验非法输入（rejectInvalid），
 * 具体起止日期由 index.ts 用 config/params.mjs 的 SEARCH_RANGE 补齐 ——
 * 日历会过期，`2026-06` 写进清单就等于给用例设了一个到期日。
 */
export async function searchRange(
  api: ApiOracleClient,
  spec: { field: string; from: string; to: string; rejectInvalid?: boolean; keyword?: string },
  meta: OracleMeta
): Promise<void> {
  const from = Date.parse(`${spec.from}T00:00:00`)
  const to = Date.parse(`${spec.to}T23:59:59`)
  expect(
    Number.isFinite(from) && Number.isFinite(to) && from <= to,
    `${meta.id} 清单里的区间非法：${spec.from} ~ ${spec.to}`
  ).toBe(true)

  const res = await api.market.search({ keywords: spec.keyword ? [spec.keyword] : [], tagIds: [], sortRule: 0, sortType: 'desc', ...SEARCH_PAGE })
  expect(res.body?.code, `${meta.id} 范围检索业务码（msg=${res.body?.msg ?? ''}）`).toBe(0)
  const rows: any[] = Array.isArray(res.body?.data) ? res.body.data : []
  expect(rows.length, `${meta.id} 范围检索未返回结果`).toBeGreaterThan(0)

  const missingField: string[] = []
  const outOfRange: string[] = []
  for (const row of rows) {
    const t = sortValueOf(row, spec.field)
    if (t === undefined) {
      missingField.push(String(row?.outcomeName ?? row?.name ?? row?.id ?? '?'))
      continue
    }
    if (t < from || t > to) outOfRange.push(`${row?.outcomeName ?? row?.name}@${String(row?.[spec.field])}`)
  }

  // 字段取不到 ≠ 通过：要么接口没返回该字段，要么口径与用例表不一致，两种都得有人看
  expect(missingField.length, `${meta.id} ${missingField.length} 条结果缺「${spec.field}」：${missingField.slice(0, 3).join('、')}`).toBe(0)
  expect(
    outOfRange.length,
    `${meta.id} ${outOfRange.length} 条结果落在 ${spec.from}~${spec.to} 之外：${outOfRange.slice(0, 3).join('、')}`
  ).toBe(0)

  if (spec.rejectInvalid) {
    const invalid = await api.market.search({
      keywords: [],
      tagIds: [],
      sortRule: 0,
      sortType: 'desc',
      ...SEARCH_PAGE,
      [spec.field]: `${spec.to} ~ ${spec.from}`
    })
    expect(
      invalid.status >= 400 || invalid.body?.code !== 0,
      `${meta.id} 非法区间（开始晚于结束）未被拒绝（HTTP ${invalid.status} / code ${invalid.body?.code}）`
    ).toBe(true)
  }
}
