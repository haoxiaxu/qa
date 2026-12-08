import { expect } from '@playwright/test'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'
import { CORPUS } from '../../../data/corpus'

/**
 * ui.emptyState —— 零结果空态。
 *
 * 对应用例：AI-027（P1）
 * 用例预期：「结果区展示空态提示，不展示旧卡片」/「页面无 500/堆栈信息」/「清空关键词重查可恢复」。
 *
 * 旧实现走 `runAiUiCase` 的兜底分支（`askAndWaitAny`），而「绝对不存在的成果XYZ」既不产生卡片
 * 也不产生结果区 → 一路等到 120s 超时。空态用例必须有空态自己的等待口径。
 *
 * 「恢复」用的检索词来自语料文件（src/data/corpus.ts → docs/datasets/ai-keywords.json），
 * 不在断言里写死：换环境只改数据，`check:data-coupling` 机检这里没有业务字面量。
 */
export async function emptyState(
  pages: UiOraclePages,
  spec: { prompt: string; forbidServerError?: boolean; expectRecover?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages

  await assistant.gotoHome()

  // 用例前置「已完成一次有结果的检索」：不平白多花一次模型调用，
  // 但必须保证空态之前页面上真有旧卡片，否则「不展示旧卡片」是同义反复。
  await assistant.askAndWaitCards(CORPUS.marketKeyword)
  const stale = await assistant.outcomeCards.count()
  expect(stale, `${meta.id} 前置不成立：空态检索之前没有可参照的旧卡片`).toBeGreaterThan(0)

  const baseline = await assistant.replyBaseline()
  await assistant.ask(spec.prompt)

  await expect
    .poll(() => assistant.emptyStateVisible(), {
      message: `${meta.id} 提问「${spec.prompt}」后 90s 内未出现空态提示`,
      timeout: 90_000,
      intervals: [500, 1000, 2000]
    })
    .toBe(true)

  // 空态下不得残留上一次的结果：
  // 只核对**本次提问之后新增**的部分，页面上更早的历史卡片不算违规（1.8.1 会话是累加的）。
  const results = await assistant.resultArea.count()
  const freshCards = (await assistant.outcomeCards.count()) - baseline.cards
  expect(freshCards, `${meta.id} 空态下仍新增了成果卡片`).toBeLessThanOrEqual(0)
  expect(results, `${meta.id} 空态下未渲染结果区`).toBeGreaterThan(0)

  if (spec.forbidServerError) {
    expect(await assistant.hasServerErrorText(), `${meta.id} 页面出现 500/堆栈信息`).toBe(false)
  }

  if (spec.expectRecover) {
    // 「清空关键词重查可恢复」：在同一个会话里换关键词再查，应重新出卡片
    const beforeRecover = await assistant.outcomeCards.count()
    await assistant.ask(CORPUS.recoverKeyword)
    await expect
      .poll(() => assistant.outcomeCards.count(), {
        message: `${meta.id} 空态后重查「${CORPUS.recoverKeyword}」30s 内未恢复出卡片`,
        timeout: 60_000
      })
      .toBeGreaterThan(beforeRecover)
  }
}
