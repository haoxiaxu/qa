import { expect } from '@playwright/test'
import { shouldExactCount } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.cardCount —— 首屏卡片数量精确等于 N。
 *
 * 对应用例：AI-020（P1）
 * 用例预期：「首屏卡片数=4」/「第 5 条及以后不渲染在首屏」/「卡片序号连续，无重复」。
 *
 * 旧实现把 4 写死在代码里（`expect(count).toBe(4)`），与用例表里的数字是两份事实；
 * 现在数字来自清单 assert.exactCards，改口径只改一处。
 */
export async function cardCount(
  pages: UiOraclePages,
  spec: { prompt: string; exactCards: number; forbidDuplicates?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()

  // 用例前置「检索结果总数>4」：结果不足一屏时「首屏=4」这条预期天然不成立，
  // 硬判只会得到一条与产品无关的红。这里按前置不满足处理，并说明原因。
  const total = await assistant.resultTotal(spec.prompt)
  expect(
    total,
    `${meta.id} 前置不成立：检索「${spec.prompt}」结果总数 ${total} ≤ ${spec.exactCards}，无法验证「首屏默认 ${spec.exactCards} 条」。` +
      '修法：调大语料关键词的命中量（config/case-catalog.mjs 的 prompt），或按用例表前置改用结果更充分的检索词。'
  ).toBeGreaterThan(spec.exactCards)

  const shape = await assistant.askAndWaitAny(spec.prompt)
  expect(shape, `${meta.id} 推荐提问未返回卡片流（实际形态：${shape}）`).toBe('cards')

  shouldExactCount(await assistant.outcomeCards.count(), spec.exactCards, `${meta.id} 首屏卡片数`)

  if (spec.forbidDuplicates) {
    const titles = (await assistant.cardTitles()).filter(Boolean)
    const dup = titles.filter((t, i) => titles.indexOf(t) !== i)
    // 用例表：「卡片序号连续，无重复」。同名成果在库里本就可能是多条不同记录，
    // 因此这里按「标题 + 封面」判重，单看标题会把真实数据差异误报成缺陷。
    const keys = await assistant.cardKeys()
    const dupKeys = keys.filter((k, i) => keys.indexOf(k) !== i)
    expect.soft(dupKeys, `${meta.id} 首屏卡片存在重复项（同名 ${dup.join('/') || '无'}）`).toStrictEqual([])
  }
}
