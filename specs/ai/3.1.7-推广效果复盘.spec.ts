import { test } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.7 推广效果复盘
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.7 推广效果复盘 @181', () => {
  test('AI-059 推广复盘五阶段漏斗 @P1 @api', async ({ api }) => {
    // @req REQ-317-01
    // 目的：汇总曝光、点击、咨询、对接、成交五阶段漏斗
    await probeAiApi(api, '推广复盘五阶段漏斗。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-060 分渠道效果对比 @P1 @api', async ({ api }) => {
    // @req REQ-317-02
    // 目的：分渠道对比曝光、点击、对接、成本与 ROI
    await probeAiApi(api, '分渠道效果对比。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-061 单活动成效与预算建议 @P1 @api', async ({ api }) => {
    // @req REQ-317-03 REQ-317-04
    // 目的：单活动统计触达与转化成果数，并给出预算建议
    await probeAiApi(api, '单活动成效与预算建议。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-062 缺失渠道与非复盘问法 @P2 @api', async ({ api }) => {
    // @req REQ-317-02
    // 目的：缺失渠道/非复盘问法不返回错误排名
    await probeAiApi(api, '缺失渠道与非复盘问法。请按需求给出结论、数据或可核对的依据。')
  })

})
