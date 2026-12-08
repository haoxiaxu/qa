import { expect } from '@playwright/test'
import { shouldMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.cardClick —— 点击卡片非按钮区域跳转成果详情。
 *
 * 对应用例：AI-015（P0）
 * 用例预期：「URL 命中 /achievementfair/detail」/「详情页成果名称与卡片名称一致」/「返回后仍停留在原对话结果位置」。
 *
 * 旧实现只判了 URL 里有 detail|outcome：卡片点错（点了别的卡片）也会通过。
 * 现在把「卡片名」与「详情页名」做一致性核对；返回后结果是否还在，用「返回后卡片数 > 0」验证。
 */
export async function cardClick(
  pages: UiOraclePages,
  spec: { prompt: string; detailPath: string; expectNameMatch?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  const shape = await assistant.askAndWaitAny(spec.prompt)
  expect(shape, `${meta.id} 推荐提问未返回卡片流（实际形态：${shape}）`).toBe('cards')

  const names = await assistant.cardTitles()
  const firstName = (names[0] || '').trim()
  expect(firstName.length, `${meta.id} 首张卡片名称为空，无法核对跳转目标`).toBeGreaterThan(0)

  await assistant.clickCard(0)
  await expect
    .poll(() => assistant.currentUrl(), { message: `${meta.id} 点击卡片后 10s 内未跳转`, timeout: 10_000 })
    .toMatch(new RegExp(escapeRegExp(spec.detailPath)))

  if (spec.expectNameMatch) {
    const detailText = await assistant.pageText()
    shouldMatch(detailText, new RegExp(escapeRegExp(firstName.slice(0, 20))), `${meta.id} 详情页名称与卡片名称不一致`)
  }

  await assistant.goBack()
  await expect
    .poll(() => assistant.currentUrl(), { message: `${meta.id} 返回后未回到对话页`, timeout: 10_000 })
    .not.toMatch(new RegExp(escapeRegExp(spec.detailPath)))
  expect(await assistant.outcomeCards.count(), `${meta.id} 返回后原对话结果丢失`).toBeGreaterThan(0)
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
