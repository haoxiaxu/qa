import { test } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'

/**
 * AI 助手｜3.1.3 成果价值画像卡
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.3 成果价值画像卡 @181', () => {
  test('AI-018 价值画像输出成熟度等级与判定依据 @P0 @api', async ({ api }) => {
    // @req REQ-313-01
    blocked.notImplemented("价值画像以自由文本 + outcome_cards 返回，无成熟度等级/需求热度/竞争力位阶/四维评分字段", 'REQ-313-01')
  })

  test('AI-019 价值画像输出需求热度等级 @P1 @api', async ({ api }) => {
    // @req REQ-313-02
    blocked.notImplemented("价值画像以自由文本 + outcome_cards 返回，无成熟度等级/需求热度/竞争力位阶/四维评分字段", 'REQ-313-02')
  })

  test('AI-020 价值画像输出市场竞争力位阶与优劣势 @P1 @api', async ({ api }) => {
    // @req REQ-313-03
    blocked.notImplemented("价值画像以自由文本 + outcome_cards 返回，无成熟度等级/需求热度/竞争力位阶/四维评分字段", 'REQ-313-03')
  })

  test('AI-021 综合评分按四维权重加权，含综合分与各分项分 @P0 @api', async ({ api }) => {
    // @req REQ-313-04
    blocked.notImplemented("价值画像以自由文本 + outcome_cards 返回，无成熟度等级/需求热度/竞争力位阶/四维评分字段", 'REQ-313-04')
  })

  test('AI-022 调整维度权重后评分按新权重重算 @P1 @api', async ({ api }) => {
    // @req REQ-313-05
    blocked.notImplemented("价值画像以自由文本 + outcome_cards 返回，无成熟度等级/需求热度/竞争力位阶/四维评分字段", 'REQ-313-05')
  })

  test('AI-023 价值画像列出适配应用场景与目标单位类型 @P1 @api', async ({ api }) => {
    // @req REQ-313-06
    blocked.notImplemented("价值画像以自由文本 + outcome_cards 返回，无成熟度等级/需求热度/竞争力位阶/四维评分字段", 'REQ-313-06')
  })

  test('AI-024 外部数据缺失的维度标注数据不足而非臆造得分 @P1 @api', async ({ api }) => {
    // @req REQ-313-01 REQ-313-04
    blocked.notImplemented("价值画像以自由文本 + outcome_cards 返回，无成熟度等级/需求热度/竞争力位阶/四维评分字段", 'REQ-313-01')
  })

})
