/**
 * 测试数据契约（U4）。
 *
 * 用例只声明「需要什么数据」，不写查询语句、不写账号、不把 SQL 交给模型。
 * 校验必须拿到**实际数量**：引用键存在不等于数据足够，提供器存在也不等于能查到 5 条。
 *
 * dataRefs 形态：
 *   { id: "SAMPLE-001", kind: "collection", expect: { minCount: 5, fields: ["id","name","status"] } }
 * 字段全部可选；不配置 dataRefs 的旧用例完全跳过。
 */
export const SAMPLE_KINDS = Object.freeze(['collection', 'record', 'field'])
export const DEFAULT_MIN_COUNT = 1

export function isObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

/**
 * 规范化一条 dataRef。只做结构与类型校验，不做数据访问。
 * 非法配置直接抛错：这是用例声明错误，不能静默降级成「跳过检查」。
 */
export function normalizeDataRef(ref, index = 0) {
  if (!isObject(ref)) throw new Error(`dataRefs[${index}] 必须是对象`)
  const id = String(ref.id || '').trim()
  if (!id) throw new Error(`dataRefs[${index}] 缺少 id`)
  const kind = String(ref.kind || '').trim()
  if (!SAMPLE_KINDS.includes(kind)) {
    throw new Error(`dataRefs[${index}] 的 kind 不合法：${kind || '(空)'}；支持 ${SAMPLE_KINDS.join('、')}`)
  }
  const expect = ref.expect === undefined ? {} : ref.expect
  if (!isObject(expect)) throw new Error(`dataRefs[${index}].expect 必须是对象`)
  const minCount = expect.minCount === undefined ? DEFAULT_MIN_COUNT : Number(expect.minCount)
  if (!Number.isInteger(minCount) || minCount < 0) throw new Error(`dataRefs[${index}].expect.minCount 必须是非负整数`)
  const fields = expect.fields === undefined ? [] : expect.fields
  if (!Array.isArray(fields) || fields.some((field) => typeof field !== 'string' || !field.trim())) {
    throw new Error(`dataRefs[${index}].expect.fields 必须是字符串数组`)
  }
  return { id, kind, expect: { minCount, fields: fields.map((field) => field.trim()) } }
}

export function normalizeDataRefs(value) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('dataRefs 必须为数组')
  return value.map((ref, index) => normalizeDataRef(ref, index))
}
