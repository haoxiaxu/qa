import { test } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'

/**
 * AI 助手｜3.1.5 潜力挖掘与迭代建议
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.5 潜力挖掘与迭代建议 @181', () => {
  test('AI-030 列出可拓展的新场景/新行业并逐条说明适配理由 @P1 @api', async ({ api }) => {
    // @req REQ-315-01
    blocked.notImplemented("提问不带成果上下文时只反问澄清不执行分析，无潜力评级/预测依据/迭代建议结构", 'REQ-315-01')
  })

  test('AI-031 给出潜力评级及预测依据并标注为参考性预测 @P1 @api', async ({ api }) => {
    // @req REQ-315-02
    blocked.notImplemented("提问不带成果上下文时只反问澄清不执行分析，无潜力评级/预测依据/迭代建议结构", 'REQ-315-02')
  })

  test('AI-032 给出可执行的迭代方向建议 @P1 @api', async ({ api }) => {
    // @req REQ-315-03
    blocked.notImplemented("提问不带成果上下文时只反问澄清不执行分析，无潜力评级/预测依据/迭代建议结构", 'REQ-315-03')
  })

})
