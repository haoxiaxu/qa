/**
 * 接口层断言的公共工具。
 *
 * 为什么独立：检索类断言（命中/安全/排序/范围）都要处理「data 是数组还是分页对象」
 * 「字段名在不同版本之间改过」这两件事。写在一处，口径才只有一份。
 */
import { expect } from '@playwright/test'
import type { OracleMeta } from '../index'

/** 检索类接口的翻页参数 */
export const SEARCH_PAGE = { pageNumber: 1, pageSize: 16 } as const

/** 结果行数组（兼容 data 为数组或分页对象两种返回形态） */
export function rowsOf(res: { body: any }): any[] {
  const data = res?.body?.data
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.records)) return data.records
  return []
}

/** 结果行的展示名 */
export function namesOf(row: any): string {
  return String(row?.outcomeName ?? row?.name ?? row?.title ?? '')
}

/**
 * 结果行的可检索文本。
 *
 * matchField 给定时优先取该字段；取不到则退化为全部文本字段拼接（并在断言里体现），
 * 这样字段改名不会让断言静默通过，而是变成「命中率不足」的可见失败。
 *
 * 字段名以 1.8.1 接口实测为准（`/api/sys/market/outcome/search` 的行结构）：
 *   outcomeName / introduction / belongCompanyNames / marketTags / averageScore / collectionCount / createTime
 * 早期这里写的是 intro / name / title / capability / scenario —— 除 name 外线上都不存在，
 * 于是「按简介/能力/场景检索」三条用例恒红，而失败信息看起来像产品没实现检索。
 */
const TEXT_FIELDS = ['outcomeName', 'introduction', 'belongCompanyNames', 'marketTags', 'outcomeCode']

export function textOf(row: any, matchField?: string): string {
  if (matchField && row?.[matchField] !== undefined) {
    const v = row[matchField]
    return Array.isArray(v) ? v.map(String).join('\n') : String(v)
  }
  return TEXT_FIELDS.map((f) => row?.[f])
    .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
    .map((v) => (Array.isArray(v) ? v.join(' ') : String(v)))
    .join('\n')
}

/** 结果总数：1.8.1 返回 `totalRecords`，老版本可能是 `total` */
export function totalOf(res: { body: any }): number {
  const b = res?.body || {}
  const n = b.totalRecords ?? b.total ?? b.data?.total
  return Number.isFinite(Number(n)) ? Number(n) : rowsOf(res).length
}

/** HTTP 200 + 业务码 0（链路层硬断言：接口没通，后面的业务判定都是噪声） */
export function assertSearchOk(res: { status: number; body: any }, meta: OracleMeta, hint: string): void {
  expect(res.status, `${meta.id} ${hint} HTTP 状态码`).toBe(200)
  expect(res.body?.code, `${meta.id} ${hint} 业务码（msg=${res.body?.msg ?? res.body?.message ?? ''}）`).toBe(0)
}
