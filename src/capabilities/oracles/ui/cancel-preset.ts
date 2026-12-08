import { expect } from '@playwright/test'
import { shouldAtLeast, shouldEqual } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.cancelPreset —— 取消预置提示词。
 *
 * 对应用例：AI-008（P1）
 * 用例预期：「预置词被清空」/「不发起对话、不产生 AI 生成」/「再次点气泡可重新带入」。
 *
 * 旧实现 `composer.fill('')`：直接改 DOM 而不是点界面上的取消按钮，
 * 于是「取消按钮是否存在、点击是否生效」从未被验证；「不产生新消息」也没有断言。
 * 现在：优先点取消按钮（不存在时回退为清空，并把「缺取消按钮」记为缺口），
 * 再用助手消息数证明没有发起生成，最后验证可重新带入。
 */
export async function cancelPreset(
  pages: UiOraclePages,
  spec: { bubble: string; expectNoNewMessage?: boolean; expectReentrant?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  await assistant.openMode(spec.bubble as '成果查重' | '智能数据分析' | '图像生成')

  await expect
    .poll(() => assistant.composerInputValue(), {
      message: `${meta.id} 点「${spec.bubble}」后未带入预置提示词（前置条件不成立）`,
      timeout: 10_000
    })
    .not.toBe('')

  const messagesBefore = await assistant.assistantMessageCount()

  // 取消按钮是这轮用例真正要验的控件；缺失时记一条缺口，再回退清空以便继续验证后续断言
  if (await assistant.cancelPresetButton.count()) {
    await assistant.cancelPresetButton.click()
  } else {
    expect
      .soft(false, `${meta.id} 输入区缺「取消预置词」控件，已回退为清空输入框，取消按钮交互未覆盖`)
      .toBe(true)
    await assistant.clearComposer()
  }

  shouldEqual((await assistant.composerInputValue()).trim(), '', `${meta.id} 取消后输入框仍有内容`)

  if (spec.expectNoNewMessage) {
    // 给一次渲染机会再判定，避免「消息还在途」被误判成已经产生
    await assistant.waitNothingHappens(3_000)
    shouldEqual(await assistant.assistantMessageCount(), messagesBefore, `${meta.id} 取消后仍产生了 AI 回复`)
    shouldEqual(await assistant.replyShape(), 'none', `${meta.id} 取消后仍出现结果区/卡片流`)
  }

  if (spec.expectReentrant) {
    await assistant.openMode(spec.bubble as '成果查重' | '智能数据分析' | '图像生成')
    await expect
      .poll(() => assistant.composerInputValue(), {
        message: `${meta.id} 取消后再次点气泡未重新带入预置词`,
        timeout: 10_000
      })
      .not.toBe('')
    shouldAtLeast((await assistant.composerInputValue()).trim().length, 1, `${meta.id} 重新带入的预置词为空`)
  }
}
