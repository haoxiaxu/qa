import { expect } from '@playwright/test'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta, OracleTestInfo } from '../index'
import { evaluateCountAtLeast } from '../../../../config/collection-compare.mjs'
import { attachActuals } from '../actuals'
import { readTable } from './collection-shared'

/**
 * ui.countAtLeast —— 集合数量达到最低要求（U7-A）。
 *
 * 与 `ui.cardCount` 的区别：后者断言「精确等于 N」，本断言只要求下限，
 * 适合「至少 5 条候选」「分页前至少一屏」这类预期；集合来源是页面表格，不是写死的卡片选择器。
 */
export async function countAtLeast(
  pages: UiOraclePages,
  spec: { page: string; table: string[]; minCount: number },
  meta: OracleMeta,
  testInfo?: OracleTestInfo
): Promise<void> {
  const min = Number(spec.minCount)
  if (!Number.isInteger(min) || min < 0) throw new Error(`${meta.id} 的 minCount 必须是非负整数，实际 ${String(spec.minCount)}`)
  const table = await readTable(pages, spec, meta)
  const result = evaluateCountAtLeast(table.rows, min)
  // 两个独立可观测量：计数覆盖整张表、下限结论与计数一致，避免解释器只数了首页或直接返回常量。
  expect(result.actual, `${meta.id} 的计数必须覆盖「${spec.page}」整张表`).toBe(table.rows.length)
  expect(result.ok, `${meta.id} 的下限结论必须由实际计数与 minCount 得出`).toBe(result.actual >= min)
  expect(table.headers.length, `${meta.id} 的表格必须能读出表头，否则计数没有语义`).toBeGreaterThan(0)
  await attachActuals(testInfo, meta, `至少 ${min} 条`, result.actual, result.ok, { oracle: 'ui.countAtLeast' })
  if (!result.ok) {
    throw new Error(`${meta.id} 页面「${spec.page}」集合数量不足：至少 ${min} 条，实际 ${result.actual} 条`)
  }
}
