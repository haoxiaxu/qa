import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'
import { favoriteFlow } from './favorite-flow'

/**
 * ui.favoriteToggle —— 收藏状态同步。
 *
 * 对应用例：AI-023（P1）
 * 用例预期：「点击收藏图标变为已收藏」/「收藏数 +1」/「刷新后状态保持」。
 * 旧实现（`home.favorite`）在 case-oracle 的 switch 里没有分支 → 直接 throw，用例不可执行。
 */
export async function favoriteToggle(
  pages: UiOraclePages,
  spec: { prompt: string; expectPersistAfterReload?: boolean },
  meta: OracleMeta
): Promise<void> {
  await favoriteFlow(pages, spec, meta, true, { expectPersistAfterReload: spec.expectPersistAfterReload })
}
