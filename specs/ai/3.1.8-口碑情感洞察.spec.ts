import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { runAiCase, runAiUiCase, runMarketCase, runPromotionCase } from '../../src/capabilities'

/**
 * AI 助手｜3.1.8 口碑情感洞察
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 用例清单业务断言，
 * 实现时把 run*Case 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.8 口碑情感洞察 @181', () => {
  apiTest('AI-063 情感三档占比 @P1 @api', async ({ api }) => {
    // @req REQ-318-01
    // 目的：逐条与汇总判定好评/中评/差评，三档占比之和为 100%
    await runAiCase(api, 'AI-063')
  })

  apiTest('AI-064 情感关键词与趋势 @P1 @api', async ({ api }) => {
    // @req REQ-318-02 REQ-318-03
    // 目的：分别提取好评/差评关键词与频次，并按时间展示趋势
    await runAiCase(api, 'AI-064')
  })

  apiTest('AI-065 无评价空态 @P2 @api', async ({ api }) => {
    // @req REQ-318-01
    // 目的：无评价成果返回空态，不编造差评关键词
    await runAiCase(api, 'AI-065')
  })

  test('AI-066 情感判定参考性与人工修正 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-318-01
    // 目的：情感判定标注为辅助参考，支持人工修正
    await runAiUiCase(ui, 'AI-066')
  })

})
