import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'
import { favoriteFlow } from './favorite-flow'

/**
 * ui.unfavorite —— 取消收藏状态同步。
 *
 * 对应用例：AI-024（P2）
 * 用例预期：「再次点击收藏图标恢复未收藏」/「收藏数 -1」/「刷新后状态保持」。
 * 与 ui.favoriteToggle 共用同一套流程（favorite-flow），只是期望方向相反。
 */
export async function unfavorite(
  pages: UiOraclePages,
  spec: { prompt: string; expectPersistAfterReload?: boolean },
  meta: OracleMeta
): Promise<void> {
  await favoriteFlow(pages, spec, meta, false, { expectPersistAfterReload: spec.expectPersistAfterReload })
}
