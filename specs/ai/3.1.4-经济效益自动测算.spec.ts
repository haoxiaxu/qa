import { test } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.4 经济效益自动测算
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.4 经济效益自动测算 @181', () => {
  test('AI-043 ROI 与投资回收期 @P0 @api', async ({ api }) => {
    // @req REQ-314-01
    // 目的：基于累计投入与累计收益计算 ROI 与投资回收期
    await probeAiApi(api, 'ROI 与投资回收期。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-044 ROI 公式复算 @P0 @api', async ({ api }) => {
    // @req REQ-314-01
    // 目的：ROI 公式可复算，结果与台账口径一致
    await probeAiApi(api, 'ROI 公式复算。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-045 成本与人工节约明细 @P1 @api', async ({ api }) => {
    // @req REQ-314-02 REQ-314-03
    // 目的：成本节约分项列明口径与来源，人工节约给出折算公式
    await probeAiApi(api, '成本与人工节约明细。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-046 多成果对比与趋势 @P1 @api', async ({ api }) => {
    // @req REQ-314-04 REQ-314-05
    // 目的：支持 2–N 个成果并排对比，并按季/年切换趋势
    await probeAiApi(api, '多成果对比与趋势。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-047 无台账数据不足 @P1 @api', async ({ api }) => {
    // @req REQ-314-01
    // 目的：无台账成果提示数据不足，不编造 ROI
    await probeAiApi(api, '无台账数据不足。请按需求给出结论、数据或可核对的依据。')
  })

})
