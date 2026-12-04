import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'

/**
 * AI 助手｜3.1.2 可信知识底座与置信度提示
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.2 可信知识底座与置信度提示 @181', () => {
  apiTest('AI-009 多源知识库统一检索入口可用且多数据源均能命中 @P0 @api', async ({ api }) => {
    // @req REQ-312-01
    blocked.notImplemented("TRUSTED_KNOWLEDGE 能力可命中，但回答为自由文本，无引用四要素/时效标注/置信度权重字段", 'REQ-312-01')
  })

  apiTest('AI-010 知识库回答列出引用来源四要素：名称/类型/更新时间/相关度 @P0 @api', async ({ api }) => {
    // @req REQ-312-02
    blocked.notImplemented("TRUSTED_KNOWLEDGE 能力可命中，但回答为自由文本，无引用四要素/时效标注/置信度权重字段", 'REQ-312-02')
  })

  apiTest('AI-011 无来源支撑的结论不得标注引用 @P1 @api', async ({ api }) => {
    // @req REQ-312-02
    blocked.notImplemented("TRUSTED_KNOWLEDGE 能力可命中，但回答为自由文本，无引用四要素/时效标注/置信度权重字段", 'REQ-312-02')
  })

  apiTest('AI-012 时效性感知：优先返回最新内容并标注更新于 X @P1 @api', async ({ api }) => {
    // @req REQ-312-03
    blocked.notImplemented("TRUSTED_KNOWLEDGE 能力可命中，但回答为自由文本，无引用四要素/时效标注/置信度权重字段", 'REQ-312-03')
  })

  test('AI-013 每条回答提供有帮助/无帮助反馈入口 @P0 @ui', async ({ ui }) => {
    // @req REQ-312-04
    blocked.notImplemented("TRUSTED_KNOWLEDGE 能力可命中，但回答为自由文本，无引用四要素/时效标注/置信度权重字段", 'REQ-312-04')
  })

  apiTest('AI-014 反馈结果落库并可回查 @P1 @api', async ({ api }) => {
    // @req REQ-312-04
    blocked.notImplemented("TRUSTED_KNOWLEDGE 能力可命中，但回答为自由文本，无引用四要素/时效标注/置信度权重字段", 'REQ-312-04')
  })

  apiTest('AI-015 公文库按关键词精确/模糊检索返回命中公文清单 @P0 @api', async ({ api }) => {
    // @req REQ-312-05
    blocked.notImplemented("TRUSTED_KNOWLEDGE 能力可命中，但回答为自由文本，无引用四要素/时效标注/置信度权重字段", 'REQ-312-05')
  })

  apiTest('AI-016 公告检索做要点总结且每条附原文入口 @P1 @api', async ({ api }) => {
    // @req REQ-312-05
    blocked.notImplemented("TRUSTED_KNOWLEDGE 能力可命中，但回答为自由文本，无引用四要素/时效标注/置信度权重字段", 'REQ-312-05')
  })

  apiTest('AI-017 置信度徽章按 0.5/0.3/0.2 权重计算且主观内容不计高置信分 @P1 @api', async ({ api }) => {
    // @req REQ-312-02 REQ-312-01
    blocked.notImplemented("TRUSTED_KNOWLEDGE 能力可命中，但回答为自由文本，无引用四要素/时效标注/置信度权重字段", 'REQ-312-02')
  })

})
