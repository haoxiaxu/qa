/**
 * 能力返回块的内容级共享断言。
 *
 * 为什么抽出来：content.spec.ts 里「文本必须命中某语义」「分值落在 0-100」「等级是 A-D/优秀/良好」
 * 这几类断言在 30 条用例里反复手写，同一条件的修正要改十几处；且无法单独验证。
 *
 * 约定：
 *   1) 全部用 expect.soft —— 沿用 content.spec.ts 既有策略：内容要素失败不中断，
 *      一次跑完拿完整缺口清单（首条硬断言仍留在用例里判断「能力是否被命中」）。
 *   2) 函数名统一以 expect 开头，scripts/audit-maintainability.mjs 的 M4 按本目录导出名
 *      自动识别共享调用，新增断言函数无需再改体检脚本。
 *   3) 错误信息统一拼上 describe(block)，失败时能直接看到实际渲染结构。
 *
 * 历史：原文件为 src/assertions/content.ts，但其中一半函数的签名不依赖 block（HTTP 契约、
 * 集合包含、区间判断），接口层用例拿去用会被迫传一个假 block。现已拆为
 * src/capabilities/assertions.ts（通用）与本文件（需要 block 上下文）。
 */
import { expect } from '@playwright/test'
import { describe } from './block'

type Block = any

const ctxOf = (block: Block, hint?: string) => (hint ? `${hint}；${describe(block)}` : describe(block))

/** 文本必须命中某个语义特征（正则），失败信息带渲染结构 */
export function expectText(actual: string | undefined, pattern: RegExp, block: Block, hint?: string) {
  expect.soft(actual, ctxOf(block, hint)).toMatch(pattern)
}

/** 文本必须包含某个字面串 */
export function expectContains(actual: string | undefined, needle: string, block: Block, hint?: string) {
  expect.soft(actual, ctxOf(block, hint)).toContain(needle)
}

/** 文本必须不出现占位符/空值（undefined / null / NaN / 待补充） */
export function expectNoPlaceholder(actual: string | undefined, block: Block, hint?: string) {
  expect.soft(actual, ctxOf(block, hint)).not.toMatch(/undefined|null|NaN|待补充/)
}

/** 值必须可解析（非空），用于分数、ROI、评级等「解析不到就是缺口」的场景 */
export function expectDefined<T>(actual: T | undefined, block: Block, hint: string) {
  expect.soft(actual, `${hint}；${describe(block)}`).toBeDefined()
}

/** 布尔条件必须为真，用于「来源/时间是否标注」这类存在性判定 */
export function expectFlag(actual: boolean, block: Block, hint: string) {
  expect.soft(actual, `${hint}；${describe(block)}`).toBeTruthy()
}

/** 分值必须可解析且落在 0-100，并给出一致的越界信息 */
export function expectScoreInRange(score: number | undefined, block: Block, hint = '分值') {
  expect.soft(score, `未解析到${hint}；${describe(block)}`).toBeDefined()
  if (score === undefined) return
  expect.soft(score, `${hint} ${score} 应落在 0-100`).toBeGreaterThanOrEqual(0)
  expect.soft(score, `${hint} ${score} 应落在 0-100`).toBeLessThanOrEqual(100)
}

/** 画像等级枚举：A/B/C/D 或 优秀/良好/成长/培育/成熟 */
export function expectLevel(actual: string | undefined, block: Block, hint?: string) {
  expect.soft(actual, ctxOf(block, hint ?? '应给出等级（A/B/C/D 或 优秀/良好/培育）')).toMatch(
    /[A-D]·|优秀|良好|成长|培育|成熟/
  )
}

/** 条目数量下限（场景清单、分项列表等「至少 N 条」的硬性要求） */
export function expectItemsAtLeast(actual: number, min: number, block: Block, hint = '条目') {
  expect.soft(actual, `${hint}数不足，实际 ${actual}；${describe(block)}`).toBeGreaterThanOrEqual(min)
}

/** 文本必须**不**命中某正则（用于 PC-04「无数据维度不得给分」这类否定式判定） */
export function expectNotText(actual: string | undefined, pattern: RegExp, block: Block, hint?: string) {
  expect.soft(actual, ctxOf(block, hint)).not.toMatch(pattern)
}

/**
 * 多端一致性：能力输出里的数值必须与数据库真值一致。
 *
 * 为什么不用 expectSameValue：这里失败时需要看到 block 的渲染结构（否则只知道「数字不同」，
 * 不知道输出长什么样，无法判断是取数错还是解析错）。
 */
export function expectMatchesTruth(actual: unknown, expected: unknown, block: Block, hint: string) {
  expect.soft(actual, `${hint}与真值不一致（输出 ${String(actual)}，真值 ${String(expected)}）；${describe(block)}`).toBe(
    expected
  )
}
