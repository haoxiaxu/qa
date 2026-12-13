import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'
import { evaluateCountAtLeast } from '../../../../config/collection-compare.mjs'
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
  meta: OracleMeta
): Promise<void> {
  const min = Number(spec.minCount)
  if (!Number.isInteger(min) || min < 0) throw new Error(`${meta.id} 的 minCount 必须是非负整数，实际 ${String(spec.minCount)}`)
  const table = await readTable(pages, spec, meta)
  const result = evaluateCountAtLeast(table.rows, min)
  if (!result.ok) {
    throw new Error(`${meta.id} 页面「${spec.page}」集合数量不足：至少 ${min} 条，实际 ${result.actual} 条`)
  }
}
