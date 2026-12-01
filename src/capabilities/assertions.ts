/**
 * 共享断言包里与「能力返回块」无关的那部分：HTTP 契约、集合包含、区间。
 *
 * 为什么拆成两个文件（2026-12-01 重构）：
 *   原实现把全部共享断言放在 src/assertions/content.ts，且每个函数的签名都强制要求
 *   一个「能力 block」（用于错误信息里拼渲染结构）。于是接口契约类用例——endpoints-delta、
 *   r181-delta、smoke——根本用不上：它们手里只有 `{ status, body }`，没有 block。
 *   结果就是 90 次共享调用之外还散着 300 多处手写 expect，而其中大量是同一句式
 *   （`expect(r.status).toBe(200)` + `expect(r.body.code).toBe(0)`）。
 *
 * 现在的分工：
 *   - assertions.ts（本文件）：不依赖任何业务结构，任何 spec 都能直接用；
 *   - block-assertions.ts：「读能力返回块 + 判内容」，需要 CapabilityBlock 上下文。
 *
 * 约定（与本文件的历史保持一致的只有一条，其余是新增）：
 *   1) 默认 expect.soft：内容级/契约级失败不该中断同一用例的后续检查，一次跑完拿完整缺口清单。
 *      **首条「链路是否通」的硬断言仍留在用例里**（如 api.expectCapability），不要用本文件代替它。
 *   2) 函数名统一以 expect 开头：scripts/audit-maintainability.mjs 的 M4 按 src/assertions
 *      与 src/capabilities 的导出名自动识别共享调用，新增函数无需改体检脚本。
 *   3) 第三个参数是「失败时看得到什么」的上下文串/块，不传则用通用描述——**不要**为了凑
 *      参数去猜一个 block。
 */
import { expect, type APIResponse } from '@playwright/test'
import { describe } from './block'

type Block = any

const ctxOf = (block: Block | undefined, hint?: string) => {
  if (!hint) return block ? describe(block) : ''
  return block ? `${hint}；${describe(block)}` : hint
}

/** HTTP 状态码必须是 200 */
export function expectHttpOk(status: number, hint?: string) {
  expect.soft(status, `${hint ?? '接口'} HTTP 状态码`).toBe(200)
}

/**
 * 业务码必须是 0，同时把 HTTP 状态码与 msg 一起带进失败信息。
 *
 * 为什么合成一个函数：本项目所有接口都遵循「HTTP 200 + body.code」的双层错误约定，
 * 只看哪一层都会漏——HTTP 500 时 body 不是 JSON，code=0 时 HTTP 可能是 200 的错误体。
 */
export function expectApiOk(resp: { status?: number; body?: any }, hint?: string) {
  const status = resp?.status
  const body = resp?.body ?? {}
  if (status !== undefined) expect.soft(status, `${hint ?? '接口'} HTTP 状态码`).toBe(200)
  expect.soft(body.code, `${hint ?? '接口'} 业务码（msg=${body.msg ?? body.message ?? ''}）`).toBe(0)
}

/** Playwright APIResponse 版本：自动 await json()，失败时给出原始文本 */
export async function expectApiResponseOk(resp: APIResponse, hint?: string): Promise<any> {
  expect.soft(resp.status(), `${hint ?? '接口'} HTTP 状态码`).toBe(200)
  const text = await resp.text()
  let body: any
  try {
    body = JSON.parse(text)
  } catch {
    expect.soft(text.slice(0, 160), `${hint ?? '接口'} 响应不是 JSON`).toBe('')
    return undefined
  }
  expect.soft(body.code, `${hint ?? '接口'} 业务码（msg=${body.msg ?? body.message ?? ''}）`).toBe(0)
  return body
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

/** 数值必须落在 [min, max] 闭区间 */
export function expectNumberInRange(actual: number | undefined, min: number, max: number, hint = '数值') {
  expect.soft(actual, `未解析到${hint}`).toBeDefined()
  if (actual === undefined || Number.isNaN(actual)) return
  expect.soft(actual, `${hint} ${actual} 应 ≥ ${min}`).toBeGreaterThanOrEqual(min)
  expect.soft(actual, `${hint} ${actual} 应 ≤ ${max}`).toBeLessThanOrEqual(max)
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

/** 值必须为假 */
export function expectFalsy(actual: unknown, hint: string, block?: Block) {
  expect.soft(actual, ctxOf(block, hint)).toBeFalsy()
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
