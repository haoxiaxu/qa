import { test } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'

/**
 * AI 助手｜3.1.7 推广效果复盘
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.7 推广效果复盘 @181', () => {
  test('AI-041 复盘输出曝光→点击→咨询→对接→成交转化漏斗 @P1 @api', async ({ api }) => {
    // @req REQ-317-01
    blocked.notImplemented("推广复盘返回自由文本 + query_table，无曝光→点击→咨询→对接→成交五级转化与渠道 ROI 字段", 'REQ-317-01')
  })

  test('AI-042 分渠道对比曝光/点击/对接及转化成本与 ROI @P1 @api', async ({ api }) => {
    // @req REQ-317-02
    blocked.notImplemented("推广复盘返回自由文本 + query_table，无曝光→点击→咨询→对接→成交五级转化与渠道 ROI 字段", 'REQ-317-02')
  })

  test('AI-043 统计单个活动触达与转化的成果数量 @P1 @api', async ({ api }) => {
    // @req REQ-317-03
    blocked.notImplemented("推广复盘返回自由文本 + query_table，无曝光→点击→咨询→对接→成交五级转化与渠道 ROI 字段", 'REQ-317-03')
  })

  test('AI-044 基于渠道 ROI 给出预算分配建议 @P1 @api', async ({ api }) => {
    // @req REQ-317-04
    blocked.notImplemented("推广复盘返回自由文本 + query_table，无曝光→点击→咨询→对接→成交五级转化与渠道 ROI 字段", 'REQ-317-04')
  })

})
