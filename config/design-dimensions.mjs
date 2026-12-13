/**
 * 测试维度口径（设计维度矩阵的唯一取值域）。
 *
 * 与用例模型里的 `dimension` 分开：用例的 dimension 描述「这条用例属于哪一类」，
 * 设计维度描述「这条规则应该从哪些角度被测试」。两者不能互相替代：
 * 一条 positive 用例只能证明正常路径，不能证明权限、持久化或并发。
 *
 * 这里只放口径，不做判定。适用性推导在 scripts/workflow/design-matrix.mjs。
 */
export const DESIGN_DIMENSIONS = Object.freeze([
  { id: 'D1', key: 'normal', label: '正常' },
  { id: 'D2', key: 'boundary', label: '边界' },
  { id: 'D3', key: 'exception', label: '异常' },
  { id: 'D4', key: 'permission', label: '权限' },
  { id: 'D5', key: 'state', label: '状态流转' },
  { id: 'D6', key: 'persistence', label: '持久化' },
  { id: 'D7', key: 'idempotency', label: '幂等' },
  { id: 'D8', key: 'pagination', label: '分页' },
  { id: 'D9', key: 'consistency', label: '一致性' },
  { id: 'D10', key: 'concurrency', label: '并发' },
  { id: 'D11', key: 'compatibility', label: '兼容' }
])

export const DIMENSION_KEYS = Object.freeze(DESIGN_DIMENSIONS.map((item) => item.key))

const BY_KEY = new Map(DESIGN_DIMENSIONS.map((item) => [item.key, item]))

export function dimensionOf(key) {
  return BY_KEY.get(String(key || '')) || null
}

/** 历史用例的 dimension → 设计维度。tracking/visual 是横切关注点，没有一一对应。 */
export const LEGACY_DIMENSION_MAP = Object.freeze({
  positive: 'normal',
  boundary: 'boundary',
  exception: 'exception',
  permission: 'permission',
  idempotent: 'idempotency',
  consistency: 'consistency'
})

/** 场景声明的 dimensions：只保留合法键，去重且保持声明顺序。 */
export function normalizeDimensions(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  for (const item of list) {
    const key = String(item || '').trim()
    if (!BY_KEY.has(key) || out.includes(key)) continue
    out.push(key)
  }
  return out
}
