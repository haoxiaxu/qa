/**
 * 共享断言包里与「能力返回块」无关的那部分：HTTP 契约、集合包含、区间。
 *
 *   - assertions.ts（本文件）：不依赖任何业务结构，任何 spec 都能直接用；
 *   - block-assertions.ts：「读能力返回块 + 判内容」，需要 CapabilityBlock 上下文。
 *
 */
import { expect } from '@playwright/test'
import { describe } from './block'

type Block = any

const ctxOf = (block: Block | undefined, hint?: string) => {
  if (!hint) return block ? describe(block) : ''
  return block ? `${hint}；${describe(block)}` : hint
}

/**
 * 业务码必须是 0，同时把 HTTP 状态码与 msg 一起带进失败信息。
 * 为什么合成一个函数：本项目所有接口都遵循「HTTP 200 + body.code」的双层错误约定，
 */
export function expectApiOk(resp: { status?: number; body?: any }, hint?: string) {
  const status = resp?.status
  const body = resp?.body ?? {}
  if (status !== undefined) expect.soft(status, `${hint ?? '接口'} HTTP 状态码`).toBe(200)
  expect.soft(body.code, `${hint ?? '接口'} 业务码（msg=${body.msg ?? body.message ?? ''}）`).toBe(0)
}

/** 响应体必须是数组，返回该数组（非数组时返回空数组，调用方可继续遍历而不抛错） */
export function expectArray(value: unknown, hint: string): any[] {
  expect.soft(Array.isArray(value), `${hint}应为数组，实际 ${typeof value}`).toBe(true)
  return Array.isArray(value) ? value : []
}

/** 对象必须含某些字段（存在即可，值可为 null/0）；缺失项一次列全 */
export function expectFieldsDefined(obj: any, keys: string[], hint?: string) {
  const missing = keys.filter((k) => obj === null || obj === undefined || !(k in obj))
  expect.soft(missing, `${hint ?? '对象'}缺字段：${missing.join(',') || '(无)'}`).toEqual([])
}

/** 集合必须包含某个值 */
export function expectHas<T>(haystack: readonly T[], needle: T, hint?: string) {
  expect.soft(haystack, `${hint ?? '集合'}应包含 ${String(needle)}`).toContain(needle)
}

/** 集合必须包含全部期望值；缺失项一次列全（比逐个 expectHas 少一半噪声） */
export function expectHasAll<T>(haystack: readonly T[], needles: readonly T[], hint?: string) {
  const missing = needles.filter((n) => !haystack.includes(n))
  expect.soft(missing, `${hint ?? '集合'}缺少：${missing.join(',') || '(无)'}`).toEqual([])
}

/** 数值必须为正（用于条数、长度、计数） */
export function expectPositive(actual: number | undefined, hint = '数值') {
  expect.soft(actual, `${hint}应为正数，实际 ${actual}`).toBeGreaterThan(0)
}

/** 字符串必须非空（trim 后） */
export function expectNonEmpty(actual: unknown, hint = '字符串') {
  expect.soft(String(actual ?? '').trim().length, `${hint}不应为空`).toBeGreaterThan(0)
}

/** 值必须为真，并原样带出上下文 */
export function expectTruthy(actual: unknown, hint: string, block?: Block) {
  expect.soft(actual, ctxOf(block, hint)).toBeTruthy()
}

/**
 * 两次查询／两个数据源必须相等（数据一致性场景的唯一写法）。
 *
 * 为什么单独抽：`expect(页面值).toBe(接口值)` 这种断言在本项目出现十几次，
 * 失败时只显示两个数，看不出是哪个数据源的问题。这里强制带来源标签。
 */
export function expectSameValue(actual: unknown, expected: unknown, sourceA: string, sourceB: string) {
  expect.soft(actual, `${sourceA} 与 ${sourceB} 不一致（${String(actual)} ≠ ${String(expected)}）`).toBe(expected)
}

/** 数组内不许有重复（用于「编号唯一」「event_id 不重复」这类断言） */
export function expectNoDuplicate(values: readonly unknown[], hint = '集合') {
  const dup = values.filter((v, i) => values.indexOf(v) !== i)
  expect.soft([...new Set(dup)], `${hint}存在重复项`).toEqual([])
}

/** 集合必须为空（用于「取消后不应发请求」「不应有控制台错误」这类否定式判定） */
export function expectEmpty(values: readonly unknown[], hint = '集合') {
  expect.soft(values, `${hint}应为空，实际 ${values.length} 项`).toHaveLength(0)
}

/** 数值不得小于下限（用于「至少 20 个指标」「事件种类 > 3」这类下限要求） */
export function expectAtLeast(actual: number | undefined, min: number, hint = '数值') {
  expect.soft(actual, `${hint} ${actual} 应 ≥ ${min}`).toBeGreaterThanOrEqual(min)
}

/** 数值不得大于上限（用于「卡片数不得超过 cardLimit」这类上限要求） */
export function expectAtMost(actual: number | undefined, max: number, hint = '数值') {
  expect.soft(actual, `${hint} ${actual} 应 ≤ ${max}`).toBeLessThanOrEqual(max)
}

/** 文本必须匹配正则；同时覆盖 undefined/null（转成空串后匹配失败，信息里看得到实际值） */
export function expectMatch(actual: unknown, pattern: RegExp, hint = '文本') {
  expect.soft(String(actual ?? ''), `${hint}应匹配 ${pattern}，实际 ${String(actual ?? '')}`).toMatch(pattern)
}

/** 编号类字段必须是纯数字串（埋点 bizId / outcome_id / activity_id 的统一口径） */
export function expectIdLike(actual: unknown, hint = '编号') {
  expectMatch(actual, /^\d+$/, hint)
}

/** 值必须存在且非空（undefined / null / 空串 / 纯空白都算缺失） */
export function expectPresent(actual: unknown, hint = '值') {
  expect.soft(String(actual ?? '').trim().length, `${hint}不应为空，实际 ${JSON.stringify(actual)}`).toBeGreaterThan(0)
}

/** 值必须是枚举之一（用于 action / download_type / selected_level 这类有限取值） */
export function expectOneOf<T>(actual: unknown, allowed: readonly T[], hint = '取值') {
  const ok = allowed.includes(actual as T)
  expect.soft(ok, `${hint}应为 ${allowed.join('/')} 之一，实际 ${String(actual)}`).toBe(true)
}

/** URL 必须包含某段路径（用于「取消后仍在详情页」这类导航断言） */
export function expectUrlContains(url: string, fragment: string, hint = 'URL') {
  expect.soft(url, `${hint}应包含 ${fragment}，实际 ${url}`).toContain(fragment)
}

/** 值的类型必须符合预期（用于「pending 可以是数组或整数」这类弱类型契约） */
export function expectTypeOf(actual: unknown, type: 'string' | 'number' | 'boolean' | 'object', hint = '值') {
  expect.soft(typeof actual, `${hint}应为 ${type}，实际 ${typeof actual}`).toBe(type)
}

/**
 * 页面健康度：本页不应出现失败请求与控制台错误。
 *
 * 为什么合成一个：pages.spec 的三条导航用例 + smoke 的页面巡检都各写了两条
 * `expect(bad/errs).toHaveLength(0)`，失败信息的拼法还不一致（一处带冒号一处不带）。
 * 现在失败时统一把完整清单带出来，避免只看到「1 项」还要回去翻日志。
 */
export function expectNoPageErrors(
  failedRequests: readonly string[],
  consoleErrors: readonly string[],
  scope = '页面'
) {
  expect.soft(failedRequests, `${scope}存在失败接口:\n${failedRequests.join('\n')}`).toHaveLength(0)
  expect.soft(consoleErrors, `${scope}存在控制台错误:\n${consoleErrors.join('\n')}`).toHaveLength(0)
}
