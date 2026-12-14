import { expect } from '@playwright/test'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta, OracleTestInfo } from '../index'
import { evaluateFieldEqualsEach } from '../../../../config/collection-compare.mjs'
import { attachActuals } from '../actuals'
import { columnOf, readTable } from './collection-shared'

type Expected = string | number | boolean | null

/**
 * ui.fieldEqualsEach —— 集合每条记录的指定字段都符合预期（U7-D）。
 *
 * 只支持「等于某个值」或「落在 oneOf 里」；不做正则/表达式求值，
 * 避免用例表变成一小段脚本。失败时输出不符合的行号与字段差异。
 */
export async function fieldEqualsEach(
  pages: UiOraclePages,
  spec: { page: string; table: string[]; field: string; expected?: Expected; oneOf?: Expected[] },
  meta: OracleMeta,
  testInfo?: OracleTestInfo
): Promise<void> {
  const hasExpected = Object.prototype.hasOwnProperty.call(spec, 'expected')
  const hasOneOf = Array.isArray(spec.oneOf)
  if (!hasExpected && !hasOneOf) throw new Error(`${meta.id} 必须提供 expected 或 oneOf（至少一个）`)
  if (hasOneOf && !spec.oneOf!.length) throw new Error(`${meta.id} 的 oneOf 不能为空数组`)

  const table = await readTable(pages, spec, meta)
  const index = columnOf(table.headers, spec.field, meta)
  if (!table.rows.length) throw new Error(`${meta.id} 页面「${spec.page}」集合为空，无法逐行校验「${spec.field}」`)

  const result = evaluateFieldEqualsEach(table.rows, index, { expected: spec.expected, hasExpected, oneOf: spec.oneOf })
  // 两个独立可观测量：允许值集合非空，且不符行数不可能超过表格总行数。
  expect(result.allowed.length, `${meta.id} 的允许值集合不能为空`).toBeGreaterThan(0)
  expect(result.mismatches.length, `${meta.id} 的不符行数不能超过集合总行数`).toBeLessThanOrEqual(table.rows.length)
  expect(result.allowed.every((value) => value === null || ['string', 'number', 'boolean'].includes(typeof value)),
    `${meta.id} 的允许值只能是字符串/数值/布尔/null`).toBe(true)
  await attachActuals(testInfo, meta, result.hasOneOf ? { oneOf: result.allowed } : result.allowed[0] ?? null,
    { rows: table.rows.length, mismatchCount: result.mismatches.length,
      mismatches: result.mismatches.slice(0, 12) }, result.mismatches.length === 0, { oracle: 'ui.fieldEqualsEach', field: spec.field })
  if (result.mismatches.length) {
    const expectedText = result.hasOneOf ? `[${result.allowed.map((v) => v ?? '(空)').join('/')}]` : result.allowed[0] ?? '(空)'
    const detail = result.mismatches.slice(0, 12).map((item) => `第 ${item.row} 行「${item.actual ?? '(空)'}」≠ ${expectedText}`)
    throw new Error(
      `${meta.id} 集合字段「${spec.field}」有 ${result.mismatches.length}/${table.rows.length} 条不符：` +
        detail.join('；') + (result.mismatches.length > 12 ? `；…共 ${result.mismatches.length} 条` : '')
    )
  }
}
