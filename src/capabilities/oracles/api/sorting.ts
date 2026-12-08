/**
 * 排序字段的取值与单调性判定。
 *
 * 旧实现每个排序规则各写一段「取值 + 比较」代码，取不到值就直接跳过，
 * 于是「排序是否真的生效」从未被验证。这里取不到值返回 undefined，
 * 由调用方**判定失败**（缺字段是缺陷，不是可忽略的情况）。
 */
const DATE_FIELDS = new Set(['onlineTime', 'storageTime', 'createTime', 'updateTime', 'publishTime'])

export function isDateField(field: string): boolean {
  return DATE_FIELDS.has(field)
}

/** 取排序键：日期字段转时间戳，其余转数值；取不到返回 undefined */
export function sortValueOf(row: any, field: string): number | undefined {
  const raw = row?.[field]
  if (raw === undefined || raw === null || raw === '') return undefined
  if (isDateField(field) || (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw))) {
    const t = Date.parse(String(raw).replace(' ', 'T'))
    return Number.isFinite(t) ? t : undefined
  }
  const num = Number(raw)
  return Number.isFinite(num) ? num : undefined
}

/** 违反单调的位置下标（空数组 = 序列有序） */
export function monotonicViolations(values: Array<number | undefined>, descending: boolean): number[] {
  const bad: number[] = []
  for (let i = 1; i < values.length; i++) {
    const prev = values[i - 1]
    const cur = values[i]
    if (prev === undefined || cur === undefined || (descending ? cur > prev : cur < prev)) bad.push(i)
  }
  return bad
}
