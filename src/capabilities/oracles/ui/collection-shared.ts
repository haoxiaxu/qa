import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * 集合类断言的公共取数口径（U7）。
 *
 * 页面知识停留在 Page Object：这里只调用 `goto()` / `tableByHeader()`，
 * 不出现任何选择器。表格 = 集合，表头 = 字段名，单元格 = 字段值。
 * 纯比较逻辑见 config/collection-compare.mjs。
 */
export type CollectionSpec = { page: string; table: string[] }

type CollectionPage = {
  goto(): Promise<void>
  tableByHeader(required: string[]): Promise<{ headers: string[]; rows: string[][] } | null>
}

export function pageOf(pages: UiOraclePages, key: string): CollectionPage {
  const target = (pages as Record<string, any>)[String(key)]
  if (!target || typeof target.goto !== 'function' || typeof target.tableByHeader !== 'function') {
    throw new Error(`集合断言不支持页面 "${key}"（可用：market/promotion/detail/activity/assistant）`)
  }
  return target as CollectionPage
}

export async function readTable(
  pages: UiOraclePages,
  spec: CollectionSpec,
  meta: OracleMeta
): Promise<{ headers: string[]; rows: string[][] }> {
  if (!Array.isArray(spec.table)) throw new Error(`${meta.id} 的 table 必须是表头关键字数组`)
  const target = pageOf(pages, spec.page)
  await target.goto()
  const table = await target.tableByHeader(spec.table)
  if (!table) {
    throw new Error(
      `${meta.id} 页面「${spec.page}」未找到表头含 ${spec.table.join('/') || '(未指定)'} 的表格；` +
        '请确认页面已渲染该列表，或调整 table 里的表头关键字'
    )
  }
  return table
}

/** 按表头取列号：先精确，再包含；找不到直接报错，不让 undefined 变成静默通过 */
export function columnOf(headers: string[], name: string, meta: OracleMeta): number {
  const exact = headers.findIndex((header) => header === name)
  if (exact >= 0) return exact
  const partial = headers.findIndex((header) => header.includes(name))
  if (partial >= 0) return partial
  throw new Error(`${meta.id} 表格没有「${name}」列（表头：${headers.join('/')}）`)
}
