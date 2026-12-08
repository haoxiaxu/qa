import { shouldBeOneOf, shouldAtLeast, shouldMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.sendPreset —— 预置提示词直接发送。
 *
 * 对应用例：AI-007（P1）
 * 用例预期：「直接点发送可调起对应能力」/「出现生成中或结果」/「不重复带入预置词」。
 *
 * 旧实现 `pause(8_000)` + 「页面文本长度 > 20」：
 *   - 固定等待既慢又不稳；页面文本长度与「AI 是否被调起」没有因果关系，
 *     首页本来就有引导文案和气泡，这条断言几乎恒真 —— 等于没验。
 * 现在的判定口径：点发送 → 出现结果（卡片流或结果区）→ 能力标签命中气泡名。
 */
export async function sendPreset(
  pages: UiOraclePages,
  spec: { bubble: string; expectReply?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  await assistant.openMode(spec.bubble as '成果查重' | '智能数据分析' | '图像生成')

  const preset = await assistant.composerInputValue()
  shouldAtLeast(preset.trim().length, 1, `${meta.id} 点「${spec.bubble}」后未带入预置提示词`)

  await assistant.send()
  if (spec.expectReply === false) return

  const shape = await assistant.waitFirstReply()
  shouldBeOneOf(shape, ['cards', 'analysis'] as const, `${meta.id} 点发送后未出现任何结果形态`)

  // 「调起对应能力」的可观测证据：回复顶栏的能力标签与所选气泡一致
  const source = (await assistant.sourceLabel('last').innerText().catch(() => '')).replace(/\s+/g, '')
  shouldMatch(source, new RegExp(spec.bubble.replace(/\s/g, '')), `${meta.id} 发送后能力标签与「${spec.bubble}」不一致`)
}
