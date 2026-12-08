import { expect } from '@playwright/test'
import { shouldAtLeast, shouldEqual, shouldMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.bubbleSwitch —— 点能力气泡后的能力切换。
 *
 * 对应用例：AI-004 / AI-005 / AI-006（P0）
 * 三条用例结构一致，差异只是**数据**（气泡名、是否带预置词、是否要求回复标签/图像参数），
 * 因此用一个解释器 + spec 字段表达，而不是像旧实现那样新增一个 `home.*` 分支。
 *
 * 旧实现的缺陷（本次修正）：
 *   - `home.analysis` 只断言「输入框非空」，没有断言用例点名的「当前能力切换为智能数据分析」；
 *   - `home.image` 直接 `startNewChat()` 绕开气泡，等于没有验证「点气泡」这个动作；
 *   - 选中态互斥从未断言。
 */
export async function bubbleSwitch(
  pages: UiOraclePages,
  spec: {
    bubble: string
    expectPreset?: boolean
    assertExclusive?: boolean
    expectReplyLabel?: string
    expectImageParams?: boolean
  },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  await assistant.openMode(spec.bubble as '成果查重' | '智能数据分析' | '图像生成')

  if (spec.expectPreset) {
    await expect
      .poll(() => assistant.composerInputValue(), {
        message: `${meta.id} 点「${spec.bubble}」后 10s 内未带入预置提示词`,
        timeout: 10_000
      })
      .not.toBe('')
  }

  const label = await assistant.currentCapabilityLabel()
  shouldMatch(
    label.replace(/\s/g, ''),
    new RegExp(spec.bubble.replace(/\s/g, '')),
    `${meta.id}【当前能力】未切换为「${spec.bubble}」`
  )

  if (spec.assertExclusive) {
    shouldEqual(await assistant.selectedBubbles.count(), 1, `${meta.id} 气泡选中态未互斥（应恰好 1 个）`)
  }

  if (spec.expectImageParams) {
    const labels = await assistant.imageParamLabelTexts()
    shouldAtLeast(labels.length, 3, `${meta.id} 图像生成参数项不足（实际：${labels.join('/') || '无'}）`)
  }

  if (spec.expectReplyLabel) {
    // 「回复顶栏的能力标签」必须先有回复；用已带入的预置词直接发送，避免再填一遍。
    await assistant.send()
    await assistant.waitFirstReply()
    const source = (await assistant.sourceLabel('last').innerText().catch(() => '')).replace(/\s+/g, '')
    shouldMatch(source, new RegExp(spec.expectReplyLabel.replace(/\s/g, '')), `${meta.id} 回复顶栏能力标签不一致`)
  }
}
