import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'
import { favoriteFlow } from './favorite-flow'

/**
 * ui.favoriteRealtime —— 收藏数实时更新。
 *
 * 对应用例：AI-028（P1）
 * 用例预期：「其他入口产生的收藏变化在不刷新页面的情况下反映到计数」/
 *           「计数变化期间页面不整体刷新、不重新拉取整页数据」。
 *
 * 可观测口径：切换收藏后计数与图标必须变化，且整个过程中**没有整页导航**。
 * 旧实现（`home.favoriteRealtime`）同样缺少分支直接 throw。
 */
export async function favoriteRealtime(
  pages: UiOraclePages,
  spec: { prompt: string; expectNoFullReload?: boolean },
  meta: OracleMeta
): Promise<void> {
  await favoriteFlow(pages, spec, meta, true, {
    expectNoFullReload: spec.expectNoFullReload,
    // 实时性成立的前提是「刷新后仍然对」，因此顺带核对持久化
    expectPersistAfterReload: true
  })
}
