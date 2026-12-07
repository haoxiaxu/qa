import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.5 潜力挖掘与迭代建议
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.5 潜力挖掘与迭代建议 @181', () => {
  apiTest('AI-048 潜在应用场景与适配理由 @P1 @api', async ({ api }) => {
    // @req REQ-315-01
    // 目的：列出可拓展的新场景/新行业，并逐条说明适配理由
    await probeAiApi(api, '潜在应用场景与适配理由。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-049 潜力评级与参考性标注 @P1 @api', async ({ api }) => {
    // @req REQ-315-02
    // 目的：潜力评级仅取高/中/低，并标注参考性预测
    await probeAiApi(api, '潜力评级与参考性标注。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-050 迭代方向建议 @P1 @api', async ({ api }) => {
    // @req REQ-315-03
    // 目的：迭代建议结合短板与同类差距，每条可执行并附依据
    await probeAiApi(api, '迭代方向建议。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-051 无依据/非潜力问法拦截 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-315-02
    // 目的：无依据断言与非潜力问法不得返回潜力结论
    await probeAiUi(ui, page)
  })

})
