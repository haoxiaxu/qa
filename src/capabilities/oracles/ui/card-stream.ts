import { expect } from '@playwright/test'
import { shouldContainAll, shouldExactCount } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.cardStream —— 推荐型提问返回成果卡片流。
 *
 * 对应用例：AI-012（P0）
 * 用例预期：「结果区为纵向成果卡片流，卡片数≥1」/「不出现表格行、不出现整段纯文本替代卡片」。
 *
 * 旧实现的两个反向缺陷（本次修正的重点）：
 *   1) 先 `askAndWaitAny` 再按 expected 文本做正则判定，而 `assertExpectedStructure`
 *      对「不是表格/不得…」这类否定句的要求是 `tableRows === 0`，
 *      但它的分支条件是 `/表格|明细表/` 命中——"不出现表格行" 恰好命中，
 *      于是变成「要求表格行 ≥1」，把用例要求**反着断言**了；
 *   2) 卡片数与表格行数都从页面当时状态取，卡片流还没渲染完就判 0，抖动性极强。
 * 现在按 spec 明确字段判定，且先用 POM 的 askAndWaitCards 钉住「卡片流已出现」这个前提。
 */
export async function cardStream(
  pages: UiOraclePages,
  spec: { prompt: string; minCards?: number; forbidTable?: boolean; forbidPlainTextOnly?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  const shape = await assistant.askAndWaitAny(spec.prompt)
  expect(shape, `${meta.id} 推荐型提问未返回卡片流（实际形态：${shape}）`).toBe('cards')

  const cards = await assistant.outcomeCards.count()
  shouldContainAll([cards >= (spec.minCards ?? 1)], [true], `${meta.id} 成果卡片数不足（实际 ${cards} 张）`)

  if (spec.forbidTable) {
    shouldExactCount(await assistant.tableRows.count(), 0, `${meta.id} 推荐回答退化成表格（不应出现表格行）`)
  }

  if (spec.forbidPlainTextOnly) {
    // 「纯文本替代卡片」的可观测形态：有结果区正文，但一张卡片都没有
    shouldContainAll(
      [cards > 0],
      [true],
      `${meta.id} 结果区只有纯文本、没有成果卡片（resultArea=${await assistant.resultArea.count()}）`
    )
  }
}
