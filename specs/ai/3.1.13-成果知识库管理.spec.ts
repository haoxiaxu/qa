import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.13 成果知识库管理
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.13 成果知识库管理 @181', () => {
  apiTest('AI-090 文本素材生成草稿 @P0 @api', async ({ api }) => {
    // @req REQ-3113-01
    // 目的：文本素材可解析并生成草稿成果
    await probeAiApi(api, '文本素材生成草稿。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-091 图片/文档/视频生成草稿 @P0 @api', async ({ api }) => {
    // @req REQ-3113-01
    // 目的：图片、文档、视频三类素材均可解析并生成草稿
    await probeAiApi(api, '图片/文档/视频生成草稿。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-092 非成果提供方拦截 @P0 @api', async ({ api }) => {
    // @req REQ-3113-01
    // 目的：非成果提供方调用解析能力时提示不支持，不创建草稿
    await probeAiApi(api, '非成果提供方拦截。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-093 草稿内容在线预览 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-3113-02
    // 目的：草稿中的文本、图片、文档、视频可在线预览
    await probeAiUi(ui, page)
  })

  test('AI-094 草稿权限与编辑删除 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-3113-03
    // 目的：草稿列表按数据权限展示，支持编辑、删除
    await probeAiUi(ui, page)
  })

  apiTest('AI-095 提交审核、分类查询与收藏 @P1 @api', async ({ api }) => {
    // @req REQ-3113-04 REQ-3113-05 REQ-3113-06
    // 目的：草稿可单条/批量提交审核，可按分类查询并收藏
    await probeAiApi(api, '提交审核、分类查询与收藏。请按需求给出结论、数据或可核对的依据。')
  })

})
