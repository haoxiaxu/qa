import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'
import { evaluateSumEquals } from '../../../../config/collection-compare.mjs'
import { columnOf, readTable } from './collection-shared'

/**
 * ui.sumEquals —— 集合字段求和与预期值比较（U7-C）。
 *
 * 口径：
 *   - 空占位（--/暂无/空串）跳过，不当作 0；
 *   - 有文字但不是纯数值的单元格直接报错，避免「1.2万」被静默忽略后求和偏小；
 *   - tolerance 默认 0，另加 1e-9 吸收浮点误差。
 */
export async function sumEquals(
  pages: UiOraclePages,
  spec: { page: string; table: string[]; column: string; expected: number; tolerance?: number },
  meta: OracleMeta
): Promise<void> {
  const expected = Number(spec.expected)
  if (!Number.isFinite(expected)) throw new Error(`${meta.id} 的 expected 必须是有限数值，实际 ${String(spec.expected)}`)
  const tolerance = spec.tolerance === undefined ? 0 : Number(spec.tolerance)
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error(`${meta.id} 的 tolerance 必须是非负数值`)

  const table = await readTable(pages, spec, meta)
  const index = columnOf(table.headers, spec.column, meta)
  const result = evaluateSumEquals(table.rows, index, expected, tolerance)

  if (result.invalid.length) {
    const detail = result.invalid.slice(0, 8).map((item) => `第 ${item.row} 行「${item.raw}」`)
    throw new Error(
      `${meta.id} 表格「${spec.column}」列存在非数值单元格：${detail.join('、')}` +
        (result.invalid.length > 8 ? ` 等 ${result.invalid.length} 个` : '')
    )
  }
  if (!result.numbers) {
    throw new Error(`${meta.id} 表格「${spec.column}」列没有可求和的数值（${table.rows.length} 行，空值 ${result.nulls} 个）`)
  }
  if (!result.ok) {
    throw new Error(
      `${meta.id} 表格「${spec.column}」列求和 ${result.sum} ≠ 预期 ${expected}（差 ${result.diff}，允许 ${tolerance}；` +
        `${result.numbers} 个数值，空值 ${result.nulls} 个）`
    )
  }
}
