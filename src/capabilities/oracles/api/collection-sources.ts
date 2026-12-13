import type { ApiOracleClient } from '../../oracle-context'
import { API_COLLECTION_SOURCES, validateCollectionSource } from '../../../../config/collection-sources.mjs'
import { rowsOf } from './shared'

/**
 * 受控 API 集合取数（U7）。
 *
 * 只允许 `config/collection-sources.mjs` 登记的来源；这里的 switch 是唯一的 HTTP 出口，
 * 以后加来源必须同时加一个分支，避免「配置里登记了、运行时没人实现」。
 */
export async function readApiCollection(
  api: ApiOracleClient,
  source: string,
  params: Record<string, any> = {}
): Promise<any[]> {
  const problems = validateCollectionSource(source, params)
  if (problems.length) throw new Error(problems.join('；'))
  const def = (API_COLLECTION_SOURCES as Record<string, { defaultParams: Record<string, any> }>)[source]
  const merged = { ...def.defaultParams, ...params }

  if (source === 'market.search') {
    assertArrayOfStrings(merged.keywords, 'keywords')
    assertArrayOfStrings(merged.tagIds, 'tagIds')
    if (merged.sortRule !== undefined && !Number.isInteger(Number(merged.sortRule))) {
      throw new Error(`api.collectionEqualsApi 的 sortRule 必须是整数，实际 ${String(merged.sortRule)}`)
    }
    if (merged.sortType !== undefined && !['asc', 'desc'].includes(String(merged.sortType))) {
      throw new Error(`api.collectionEqualsApi 的 sortType 只能是 asc/desc，实际 ${String(merged.sortType)}`)
    }
    for (const key of ['pageNumber', 'pageSize']) {
      const n = Number(merged[key])
      if (!Number.isInteger(n) || n <= 0) throw new Error(`api.collectionEqualsApi 的 ${key} 必须是正整数，实际 ${String(merged[key])}`)
      merged[key] = n
    }
    const res = await api.market.search(merged)
    if (res?.status !== 200 || res?.body?.code !== 0) {
      throw new Error(
        `API 数据来源 market.search 调用失败：HTTP ${res?.status}，业务码 ${res?.body?.code}（${res?.body?.msg || res?.body?.message || '无消息'}）`
      )
    }
    return rowsOf(res)
  }

  throw new Error(`API 数据来源 "${source}" 没有取数实现（config 与 collection-sources.ts 不一致）`)
}

function assertArrayOfStrings(value: any, name: string): void {
  if (value === undefined) return
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`api.collectionEqualsApi 的 ${name} 必须是字符串数组`)
  }
}
