import { expect } from '@playwright/test'
import { shouldBeEmpty } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.cardTruncate —— 卡片简介截断与布局。
 *
 * 对应用例：AI-014（P1）
 * 用例预期：「简介仅显示前 1–2 行，超出部分省略」/「卡片高度一致，不因长简介被撑高」/「无横向滚动条」。
 *
 * 旧实现用 `boundingBox().height <= lineHeight * 2.5` 判两行：
 * 只要 lineHeight 取不到（返回 0）整段断言就被跳过，静默通过；
 * 且「无横向滚动条」这条用例明确写了的预期，一条都没断言。
 * 现在行数由 POM 计算（含 line-clamp 兜底），横向滚动由 POM 检测，两条都是硬性内容层断言。
 */
export async function cardTruncate(
  pages: UiOraclePages,
  spec: { prompt: string; maxLines?: number; forbidHorizontalScroll?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  const shape = await assistant.askAndWaitAny(spec.prompt)
  expect(shape, `${meta.id} 推荐提问未返回卡片流（实际形态：${shape}）`).toBe('cards')

  const cards = await assistant.outcomeCards.count()
  expect(cards, `${meta.id} 无可检查的卡片`).toBeGreaterThan(0)

  const maxLines = spec.maxLines ?? 2
  const over: string[] = []
  for (let i = 0; i < cards; i++) {
    const lines = await assistant.cardIntroLines(i)
    // 行数为 0 表示简介没渲染：这是缺失而不是「没超两行」，必须记为缺口
    if (lines === 0 || lines > maxLines) over.push(`第${i + 1}张=${lines || '未渲染'}行`)
  }
  shouldBeEmpty(over, `${meta.id} 简介超过 ${maxLines} 行或未渲染`)

  if (spec.forbidHorizontalScroll) {
    expect(await assistant.hasHorizontalScroll(), `${meta.id} 长简介撑出横向滚动条`).toBe(false)
  }
}
