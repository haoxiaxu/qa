import { expect } from '@playwright/test'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta, OracleTestInfo } from '../index'
import { evaluateSumEquals } from '../../../../config/collection-compare.mjs'
import { attachActuals } from '../actuals'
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
  meta: OracleMeta,
  testInfo?: OracleTestInfo
): Promise<void> {
  const expected = Number(spec.expected)
  if (!Number.isFinite(expected)) throw new Error(`${meta.id} 的 expected 必须是有限数值，实际 ${String(spec.expected)}`)
  const tolerance = spec.tolerance === undefined ? 0 : Number(spec.tolerance)
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error(`${meta.id} 的 tolerance 必须是非负数值`)

  const table = await readTable(pages, spec, meta)
  const index = columnOf(table.headers, spec.column, meta)
  const result = evaluateSumEquals(table.rows, index, expected, tolerance)
  // 两个独立可观测量：每个单元格都被归入数值/空值/非法值，且求和结果确实是有限数。
  expect(result.numbers + result.nulls + result.invalid.length,
    `${meta.id} 的列覆盖数必须等于表格行数，不能漏算或重复计数`).toBe(table.rows.length)
  expect(Number.isFinite(result.sum), `${meta.id} 的求和结果必须是有限数值，实际 ${String(result.sum)}`).toBe(true)
  expect(result.diff, `${meta.id} 的差值与「|求和−预期|」不一致`).toBeCloseTo(Math.abs(result.sum - expected), 9)
  // 不管通过与否都先落实际值：求和、有效数值个数、空值、非数值单元格，Excel 里能看到算的是什么。
  const passed = result.ok && result.invalid.length === 0 && result.numbers > 0
  await attachActuals(testInfo, meta, expected, { sum: result.sum, numbers: result.numbers, nulls: result.nulls,
    invalid: result.invalid.slice(0, 8) }, passed, { oracle: 'ui.sumEquals', column: spec.column })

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
