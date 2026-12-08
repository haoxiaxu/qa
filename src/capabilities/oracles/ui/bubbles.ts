import { expect } from '@playwright/test'
import { shouldAtLeast } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.bubbles —— 首页主视觉与三能力气泡渲染。
 *
 * 对应用例：AI-001（P0）
 * 断言点来自用例预期：
 *   「科小创立体形象完整展示」 → 形象元素可见且尺寸非零（排除 0×0 的占位 div）
 *   「左右各展示 3 个气泡」     → 每个气泡可见
 *   「气泡图标、文案…与 Figma 一致」 → 结构类，视觉回归负责；这里只锁「存在 + 可见 + 文案命中」
 */
export async function bubbles(
  pages: UiOraclePages,
  spec: { names: string[]; requireMascot?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  // 首页类断言必须先回到「新对话」态：1.8.1 打开 /aiassitant 会恢复上次会话，
  // 不复位就会去上一条用例留下的聊天页里找科小创形象（AI-001 因此假红过）。
  await assistant.gotoHome()

  if (spec.requireMascot) {
    await expect(assistant.mascot, `${meta.id} 首页缺科小创形象`).toBeVisible()
    const box = await assistant.mascot.boundingBox()
    shouldAtLeast(box ? Math.round(box.width) : 0, 1, `${meta.id} 科小创形象渲染尺寸为 0`)
  }
  for (const name of spec.names) {
    await expect(assistant.capabilityCard(name), `${meta.id} 缺少能力气泡「${name}」`).toBeVisible()
  }
}
