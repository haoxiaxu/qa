import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.10 行业市场简报
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.10 行业市场简报 @181', () => {
  apiTest('AI-072 行业简报四部分完整性 @P2 @api', async ({ api }) => {
    // @req REQ-3110-01 REQ-3110-02 REQ-3110-03 REQ-3110-04
    // 目的：行业简报含技术趋势、需求热点、竞品对比、政策影响四部分
    await probeAiApi(api, '行业简报四部分完整性。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-073 简报来源、时间与预测标注 @P2 @api', async ({ api }) => {
    // @req REQ-3110-01
    // 目的：外部信息标注来源与抓取时间，趋势预测标注参考建议
    await probeAiApi(api, '简报来源、时间与预测标注。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-074 非简报问法不触发 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-3110-04
    // 目的：非简报问法不返回四段行业简报
    await probeAiUi(ui, page)
  })

})
