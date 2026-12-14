import { expect } from '@playwright/test'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta, OracleTestInfo } from '../index'
import { compareCollections, describeDiffs } from '../../../../config/collection-compare.mjs'
import { attachActuals } from '../actuals'
import { readApiCollection } from '../api/collection-sources'
import { columnOf, readTable } from './collection-shared'

/**
 * ui.collectionEqualsApi —— 页面集合与受控 API 集合逐键、逐字段对比（U7-B）。
 *
 * 约束：
 *   - API 来源必须是 config/collection-sources.mjs 登记的 id，参数只能落在白名单内；
 *   - 集合键与比较字段都显式写出，不做「猜字段名」；
 *   - 页面行按 API 行做左连接：页面有 API 无 → MISSING_IN_API；字段不等 → FIELD_MISMATCH；
 *     exact=true 时 API 多出来的行也报 MISSING_IN_PAGE（默认允许页面是 API 的子集，兼容分页）；
 *   - 差异项挂在 testInfo 的 collection-diff 附件里，失败信息只列前 12 项。
 */
export async function collectionEqualsApi(
  pages: UiOraclePages,
  spec: {
    page: string
    table: string[]
    key: { page: string; api: string }
    source: string
    params?: Record<string, any>
    fields?: Array<{ page: string; api: string }>
    exact?: boolean
  },
  meta: OracleMeta,
  testInfo?: OracleTestInfo
): Promise<void> {
  if (!pages.api) throw new Error(`${meta.id} 需要 API 客户端，但当前 UI 夹具未提供（依赖 api fixture）`)
  if (!spec.key || typeof spec.key !== 'object' || !spec.key.page || !spec.key.api) {
    throw new Error(`${meta.id} 的 key 必须是 { page, api } 两个非空字段名`)
  }
  const fields = Array.isArray(spec.fields) && spec.fields.length
    ? spec.fields
    : [{ page: spec.key.page, api: spec.key.api }]
  for (const field of fields) {
    if (!field || !field.page || !field.api) throw new Error(`${meta.id} 的 fields 每项都必须有 page/api`)
  }

  const table = await readTable(pages, spec, meta)
  const pageKeyIndex = columnOf(table.headers, spec.key.page, meta)
  const pageFields = fields.map((field) => ({ ...field, index: columnOf(table.headers, field.page, meta) }))
  const apiRows = await readApiCollection(pages.api, spec.source, spec.params || {})
  // 两个独立可观测量：API 返回的是集合，且页面字段映射与声明一一对应，避免少比字段却报一致。
  expect(Array.isArray(apiRows), `${meta.id} 的 API 来源「${spec.source}」必须返回数组`).toBe(true)
  expect(pageFields.length, `${meta.id} 的页面字段数必须与声明一致`).toBe(fields.length)
  expect(pageKeyIndex, `${meta.id} 的页面主键列必须能定位`).toBeGreaterThanOrEqual(0)
  const { diffs } = compareCollections({
    pageRows: table.rows,
    pageKeyIndex,
    pageFields,
    apiRows,
    apiKey: spec.key.api,
    exact: spec.exact === true
  })

  if (diffs.length) {
    await attachDiffs(testInfo, diffs)
    await attachActuals(testInfo, meta, { source: spec.source, key: spec.key, fields },
      { pageRows: table.rows.length, apiRows: apiRows.length, diffCount: diffs.length, diffs: diffs.slice(0, 12) },
      false, { oracle: 'ui.collectionEqualsApi' })
    throw new Error(
      `${meta.id} 页面「${spec.page}」与 API 来源「${spec.source}」集合不一致：${describeDiffs(diffs)}`
    )
  }
  // 一致时也要落实际值：否则 Excel 只能看到「通过」，看不出比对了多少行。
  await attachActuals(testInfo, meta, { source: spec.source, key: spec.key, fields },
    { pageRows: table.rows.length, apiRows: apiRows.length, diffCount: 0 }, true, { oracle: 'ui.collectionEqualsApi' })
}

async function attachDiffs(testInfo: OracleTestInfo | undefined, diffs: any[]): Promise<void> {
  if (!testInfo?.attach) return
  try {
    await testInfo.attach('collection-diff', { body: JSON.stringify(diffs), contentType: 'application/json' })
  } catch {
    // 附件失败不能改变断言结论；差异项在失败信息里已经给出。
  }
}
