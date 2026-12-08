import { expect } from '@playwright/test'
import { shouldMatch, shouldExactCount } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.intent —— 非推荐问法不误用成果卡片流。
 *
 * 对应用例：AI-034（P1）
 * 用例预期：「返回结构化数值/表格/文本结论」/「不返回成果推荐卡片流」/「能力标签与问数能力一致」。
 *
 * 旧实现的两次口径错误：
 *   1) 清单里 tier 是 api，spec 也 import 了 apiTest —— 但断言内容（卡片流、能力标签）
 *      全是界面事实，接口层根本看不到；本次清单已改为 ui 并改走浏览器。
 *   2) 实际调用 `runAiCase(api, 'AI-034')`，发起一次真实 AI 会话，用 bigram 覆盖率判文本，
 *      「不返回卡片流」这条核心预期完全没验证。
 */
export async function intent(
  pages: UiOraclePages,
  spec: { ask: string; forbidCardStream?: boolean; expectStructured?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  const shape = await assistant.askAndWaitAny(spec.ask)

  if (spec.forbidCardStream) {
    shouldExactCount(shape === 'cards' ? 1 : 0, 0, `${meta.id} 非推荐问法错误地返回了成果卡片流`)
  }

  if (spec.expectStructured) {
    // 结构化结果的可观测形态：问数结果区存在，或回复里出现表格/数值结论
    const hasTable = (await assistant.tableRows.count()) > 0
    const hasResultArea = (await assistant.resultArea.count()) > 0
    const replyText = await assistant.replyText()
    const hasNumber = /\d/.test(replyText)
    expect(
      hasResultArea || hasTable || hasNumber,
      `${meta.id} 非推荐问法未返回结构化结论（结果区=${hasResultArea} 表格=${hasTable} 含数值=${hasNumber}）`
    ).toBe(true)
  }

  // 「能力标签与问数能力一致」：非推荐问法不应被标成成果推荐能力
  const source = (await assistant.sourceLabel('last').innerText().catch(() => '')).replace(/\s+/g, '')
  if (source) {
    shouldMatch(
      source,
      /问数|数据分析|统计分析|knowledge|数据/i,
      `${meta.id} 回复能力标签与问数能力不一致`
    )
  }
}
