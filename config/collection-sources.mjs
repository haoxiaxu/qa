/**
 * 受控 API 数据来源注册表（U7）。
 *
 * `ui.collectionEqualsApi` 只能引用这里登记过的来源，不能接受任意 URL —— 否则用例表就变成
 * 任意请求构造器，既绕过权限保护，也无法保证数据口径。
 *
 * 新增来源的步骤：
 *   1) 在本文件登记 id、可传参数与默认参数；
 *   2) 在 src/capabilities/oracles/api/collection-sources.ts 写取数实现（唯一 HTTP 出口）；
 *   3) 在用例里写 assert.source = '<id>'，参数只能落在 allowedParams 内。
 */
export const API_COLLECTION_SOURCES = Object.freeze({
  'market.search': {
    summary: '成果集市检索（/api/sys/market/outcome/search）',
    allowedParams: ['keywords', 'tagIds', 'sortRule', 'sortType', 'pageNumber', 'pageSize'],
    defaultParams: { pageNumber: 1, pageSize: 16 }
  }
})

export function collectionSourceOf(id) {
  return API_COLLECTION_SOURCES[String(id || '')] || null
}

/** 结构校验：来源未登记、参数不是对象、出现未声明参数，都返回可读问题 */
export function validateCollectionSource(id, params) {
  const def = collectionSourceOf(id)
  if (!def) {
    return [`API 数据来源 "${id}" 未登记（合法来源：${Object.keys(API_COLLECTION_SOURCES).join('、') || '(无)'}）`]
  }
  if (params === undefined) return []
  if (!params || typeof params !== 'object' || Array.isArray(params)) return ['collectionEqualsApi.params 必须是对象']
  const allowed = new Set(def.allowedParams)
  return Object.keys(params)
    .filter((key) => !allowed.has(key))
    .map((key) => `API 数据来源 "${id}" 不接受参数 ${key}（合法参数：${def.allowedParams.join('、')}）`)
}
