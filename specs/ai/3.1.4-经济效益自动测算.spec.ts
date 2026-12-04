import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'

/**
 * AI 助手｜3.1.4 经济效益自动测算
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.4 经济效益自动测算 @181', () => {
  apiTest('AI-025 测算 ROI 与投资回收期 @P0 @api', async ({ api }) => {
    // @req REQ-314-01
    blocked.notImplemented("ROI 测算以自由文本 + query_table 返回，无节约成本口径、计算公式、回收期结构化字段", 'REQ-314-01')
  })

  apiTest('AI-026 节约成本逐项列明口径与数据来源 @P1 @api', async ({ api }) => {
    // @req REQ-314-02
    blocked.notImplemented("ROI 测算以自由文本 + query_table 返回，无节约成本口径、计算公式、回收期结构化字段", 'REQ-314-02')
  })

  apiTest('AI-027 节约人工按替代工时×人力成本折算并给出公式 @P1 @api', async ({ api }) => {
    // @req REQ-314-03
    blocked.notImplemented("ROI 测算以自由文本 + query_table 返回，无节约成本口径、计算公式、回收期结构化字段", 'REQ-314-03')
  })

  apiTest('AI-028 多成果并排对比 ROI/节约成本/节约人工/对外创收 @P1 @api', async ({ api }) => {
    // @req REQ-314-04
    blocked.notImplemented("ROI 测算以自由文本 + query_table 返回，无节约成本口径、计算公式、回收期结构化字段", 'REQ-314-04')
  })

  test('AI-029 效益趋势支持按季/年切换 @P1 @ui', async ({ ui }) => {
    // @req REQ-314-05
    blocked.notImplemented("ROI 测算以自由文本 + query_table 返回，无节约成本口径、计算公式、回收期结构化字段", 'REQ-314-05')
  })

})
