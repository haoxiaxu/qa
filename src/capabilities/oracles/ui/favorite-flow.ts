import { expect } from '@playwright/test'
import { shouldAtLeast, shouldEqual } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * 收藏类断言的公共流程（ui.favoriteToggle / ui.unfavorite / ui.favoriteRealtime 共用）。
 *
 * 三个类型共用同一段「拿到卡片 → 读收藏态 → 切换 → 核对目标态」的流程，
 * 差异只在**期望方向**与**是否刷新页面**，因此抽成一份实现，避免三份近似代码各自漂移
 * （这正是评审里「重复编写」的典型：旧代码把同一段收藏逻辑在两个分支里各写了一版）。
 */

/**
 * @param target 切换后的期望收藏态
 * @param opts.expectPersistAfterReload 切换后刷新页面，收藏态与计数必须保持
 * @param opts.expectNoFullReload 切换过程中不得发生整页刷新（实时更新）
 */
export async function favoriteFlow(
  pages: UiOraclePages,
  spec: { prompt: string },
  meta: OracleMeta,
  target: boolean,
  opts: { expectPersistAfterReload?: boolean; expectNoFullReload?: boolean } = {}
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  const shape = await assistant.askAndWaitAny(spec.prompt)
  expect(shape, `${meta.id} 推荐提问未返回卡片流（实际形态：${shape}）`).toBe('cards')
  shouldAtLeast(await assistant.outcomeCards.count(), 1, `${meta.id} 无收藏目标卡片`)

  // 前置态：目标态与当前态一致时先反向切一次，保证「点击 → 状态变化」真的发生
  const before = await assistant.isFavorited(0)
  if (before === target) {
    await assistant.toggleFavoriteUntil(0, (await assistant.favoriteCount(0)) + (before ? -1 : 1), !before)
  }

  const countBefore = await assistant.favoriteCount(0)
  expect(Number.isFinite(countBefore), `${meta.id} 收藏数不可识别（原值 ${countBefore}）`).toBe(true)

  if (opts.expectNoFullReload) assistant.watchNavigation()
  await assistant.toggleFavoriteUntil(0, target ? countBefore + 1 : countBefore - 1, target)

  shouldAtLeast(await assistant.favoriteCount(0), 0, `${meta.id} 收藏数出现负值`)
  shouldEqual(await assistant.isFavorited(0), target, `${meta.id} 收藏图标状态未切换为 ${target ? '已收藏' : '未收藏'}`)

  if (opts.expectNoFullReload) {
    expect(assistant.navigationHappened(), `${meta.id} 收藏态更新伴随整页刷新（实时性要求不成立）`).toBe(false)
  }

  if (opts.expectPersistAfterReload) {
    const expectedCount = await assistant.favoriteCount(0)
    await assistant.reload()
    await assistant.askAndWaitCards(spec.prompt)
    shouldEqual(await assistant.isFavorited(0), target, `${meta.id} 刷新后收藏状态丢失`)
    shouldEqual(await assistant.favoriteCount(0), expectedCount, `${meta.id} 刷新后收藏数不一致`)
  }
}
