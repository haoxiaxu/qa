/**
 * 断言强度的**唯一分级入口**。
 * 
 * ══规则 ══
 *
 
 *   must*    链路层。失败即中断。只用于「后面所有断言都依赖这个前提」的判定，
 *            例如登录是否成功、接口是否 200、关键块是否存在。一个用例里**不超过 3 条**。
 *
 *   should*  内容层。失败继续，用例末汇总。所有业务断言都用它。
 *            这是绝大多数断言应该用的层。
 *
 *   sanity*  兜底层。不构成验收依据，只防「明显荒谬的值」，例如负数条数。
 *            失败会在报告里单独标注，**不计入验收结论**。
 *
 
 * ══ 注意事项 ══
 *   - spec 里**不要直接写** `expect(...)`，一律用本文件的 must、should、sanity 三族函数；
 *     例外只有 `await expect(locator).toBeVisible()` 这类**自动等待**断言，
 *     它们不属于「取值后比较」的模式，且自带重试，规则见 check-assertion-strength.mjs；
 *   - 禁用 `count() > 0`：数量断言一律用 shouldExactCount / shouldAtLeast，
 *     把「至少 1 个」和「恰好 N 个」在代码层面区分开。
 */
import { expect } from '@playwright/test'

/** 断言强度的三种语义，报告与体检脚本按此归类 */
export type AssertionTier = 'must' | 'should' | 'sanity'

/* ────────────────────────── must：链路层，失败即中断 ────────────────────────── */

/**
 * 值必须严格相等。链路层专用（如「登录后 token 必须存在」）。
 * hint 必填：链路失败时排查的人需要立刻知道停在了哪一步。
 */
export function mustEqual(actual: unknown, expected: unknown, hint: string) {
  expect(actual, `【链路】${hint}`).toStrictEqual(expected)
}

/**
 * 接口必须通：HTTP 200 且业务码 0。
 *
 * 这是**唯一的接口链路入口**。历史上 expectApiOk 用的是 soft，导致「接口 500」
 * 之后仍然继续读 body.data.xxx，报出一堆 `Cannot read properties of undefined`——
 * 那些二次错误淹没了真正的原因。链路层必须是硬的。
 */
export function mustApiOk(resp: { status?: number; body?: any }, hint = '接口') {
  const status = resp?.status
  const body = resp?.body ?? {}
  const msg = body.msg ?? body.message ?? ''
  expect(status, `【链路】${hint} HTTP 状态码（body.msg=${msg}）`).toBe(200)
  expect(body.code, `【链路】${hint} 业务码（msg=${msg}）`).toBe(0)
}

/** 值必须为真。链路层专用 */
export function mustBeTruthy(actual: unknown, hint: string) {
  expect(actual, `【链路】${hint}`).toBeTruthy()
}

/** 对象不能为空。链路层专用（如「能力清单必须返回 ≥1 条，否则后续断言无意义」） */
export function mustNotBeEmpty(value: unknown, hint: string) {
  const len = Array.isArray(value)
    ? value.length
    : value && typeof value === 'object'
      ? Object.keys(value as object).length
      : String(value ?? '').trim().length
  expect(len, `【链路】${hint}不应为空`).toBeGreaterThan(0)
}

/* ────────────────────────── should：内容层，失败继续 ────────────────────────── */

/** 严格相等。对象/数组用这个，不要用 toBe（引用比较会永远失败） */
export function shouldEqual(actual: unknown, expected: unknown, hint: string) {
  expect.soft(actual, hint).toStrictEqual(expected)
}

/** 集合包含某值 */
export function shouldContain(haystack: readonly unknown[], needle: unknown, hint: string) {
  expect.soft(haystack, hint).toContain(needle)
}

/** Text inclusion is distinct from collection membership. */
export function shouldContainText(actual: string, expected: string, hint: string) {
  expect.soft(actual, hint).toContain(expected)
}

/** 集合包含全部期望值；缺失项一次列全（比逐个断言少一半噪声） */
export function shouldContainAll<T>(haystack: readonly T[], needles: readonly T[], hint: string) {
  const missing = needles.filter((n) => !haystack.includes(n))
  expect.soft(missing, `${hint}（缺少：${missing.join('、') || '(无)'}）`).toStrictEqual([])
}

/** 集合不含某值（否定式断言，如「普通成果不应出现跨地市选项」） */
export function shouldNotContain(haystack: readonly unknown[], needle: unknown, hint: string) {
  expect.soft(haystack, hint).not.toContain(needle)
}

/** 文本匹配正则 */
export function shouldMatch(actual: unknown, pattern: RegExp, hint: string) {
  const text = String(actual ?? '')
  expect.soft(text, `${hint}（实际：${text}）`).toMatch(pattern)
}

/** 文本**不**匹配正则（如「不应出现占位符 暂无数据」） */
export function shouldNotMatch(actual: unknown, pattern: RegExp, hint: string) {
  const text = String(actual ?? '')
  expect.soft(text, `${hint}（实际：${text}）`).not.toMatch(pattern)
}

/**
 * 数量**恰好**等于 N。
 * 这是 `expect(count).toBe(N)` 与 `expect(count).toBeGreaterThan(0)` 的统一替代：
 * 前者散在各处没有统一信息，后者把「恰好 10 张」弱化成「有 1 张就算过」。
 */
export function shouldExactCount(actual: number | undefined, expected: number, hint: string) {
  expect.soft(actual, `${hint}应为 ${expected} 个，实际 ${actual}`).toBe(expected)
}

/** 数量**至少** N */
export function shouldAtLeast(actual: number | undefined, min: number, hint: string) {
  expect.soft(actual, `${hint}应 ≥ ${min}，实际 ${actual}`).toBeGreaterThanOrEqual(min)
}

/** 数量**至多** N */
export function shouldAtMost(actual: number | undefined, max: number, hint: string) {
  expect.soft(actual, `${hint}应 ≤ ${max}，实际 ${actual}`).toBeLessThanOrEqual(max)
}

/** 集合必须为空（否定式：不应有失败请求、不应有重复编号） */
export function shouldBeEmpty(values: readonly unknown[], hint: string) {
  expect.soft(values, `${hint}（实际 ${values.length} 项：${values.slice(0, 5).join('、')}）`).toHaveLength(0)
}

/** 数组无重复项 */
export function shouldBeUnique(values: readonly unknown[], hint: string) {
  const dup = [...new Set(values.filter((v, i) => values.indexOf(v) !== i))]
  expect.soft(dup, `${hint}存在重复：${dup.slice(0, 10).join('、')}`).toStrictEqual([])
}

/**
 * 两个数据源必须相等（数据一致性场景的唯一写法）。
 * 强制带来源标签：失败时能看出是「页面 vs 接口」还是「接口 vs 库」。
 */
export function shouldAgree(actual: unknown, expected: unknown, sourceA: string, sourceB: string) {
  expect.soft(actual, `${sourceA} 与 ${sourceB} 不一致（${String(actual)} ≠ ${String(expected)}）`).toStrictEqual(
    expected
  )
}

/** 值必须是枚举之一 */
export function shouldBeOneOf<T>(actual: unknown, allowed: readonly T[], hint: string) {
  expect.soft(allowed as readonly unknown[], `${hint}（实际：${String(actual)}）`).toContain(actual)
}

/** 对象必须含某些字段（存在即可，值可为 null/0） */
export function shouldHaveFields(obj: any, keys: string[], hint: string) {
  const missing = keys.filter((k) => obj === null || obj === undefined || !(k in obj))
  expect.soft(missing, `${hint}（缺失：${missing.join('、') || '(无)'}）`).toStrictEqual([])
}

/** 必须是数组，返回该数组（非数组时返回空数组，调用方可继续遍历而不抛错） */
export function shouldBeArray(value: unknown, hint: string): any[] {
  expect.soft(Array.isArray(value), `${hint}（实际类型：${typeof value}）`).toBe(true)
  return Array.isArray(value) ? value : []
}

/** 值必须在区间内（含端点） */
export function shouldBeInRange(actual: number | undefined, min: number, max: number, hint: string) {
  const ok = typeof actual === 'number' && actual >= min && actual <= max
  expect.soft(ok, `${hint}应在 [${min}, ${max}]，实际 ${actual}`).toBe(true)
}

/** 次数排名中的占比类断言：三项之和必须为 100（用于情感三档、漏斗各层等） */
export function shouldSumTo(values: readonly number[], expected: number, hint: string) {
  const sum = values.reduce((a, b) => a + b, 0)
  expect.soft(Math.round(sum * 100) / 100, `${hint}合计应为 ${expected}，实际 ${sum}`).toBe(expected)
}

/* ────────────────────────── sanity：兜底层，不计入验收 ────────────────────────── */

/** 数值不应荒谬（负数条数之类）。失败会在报告里标注为 sanity，不构成验收结论 */
export function sanityNonNegative(actual: number | undefined, hint: string) {
  expect.soft(actual, `【兜底】${hint}不应为负，实际 ${actual}`).toBeGreaterThanOrEqual(0)
}

/** 字符串不应包含明显的渲染占位符 */
export function sanityNoPlaceholder(text: string | undefined, hint: string) {
  expect
    .soft(String(text ?? ''), `【兜底】${hint}出现占位符（实际：${String(text ?? '').slice(0, 80)}）`)
    .not.toMatch(/undefined|NaN|\[object Object\]|暂无数据|加载中/)
}
