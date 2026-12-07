import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'

/**
 * AI 助手｜3.1.13 成果知识库管理
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.13 成果知识库管理 @181', () => {
  apiTest('AI-090 文本素材生成草稿 @P0 @api', async ({ api }) => {
    // @req REQ-3113-01
    // 目的：文本素材可解析并生成草稿成果
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  apiTest('AI-091 图片/文档/视频生成草稿 @P0 @api', async ({ api }) => {
    // @req REQ-3113-01
    // 目的：图片、文档、视频三类素材均可解析并生成草稿
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  apiTest('AI-092 非成果提供方拦截 @P0 @api', async ({ api }) => {
    // @req REQ-3113-01
    // 目的：非成果提供方调用解析能力时提示不支持，不创建草稿
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('AI-093 草稿内容在线预览 @P1 @ui', async ({ ui }) => {
    // @req REQ-3113-02
    // 目的：草稿中的文本、图片、文档、视频可在线预览
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  test('AI-094 草稿权限与编辑删除 @P1 @ui', async ({ ui }) => {
    // @req REQ-3113-03
    // 目的：草稿列表按数据权限展示，支持编辑、删除
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

  apiTest('AI-095 提交审核、分类查询与收藏 @P1 @api', async ({ api }) => {
    // @req REQ-3113-04 REQ-3113-05 REQ-3113-06
    // 目的：草稿可单条/批量提交审核，可按分类查询并收藏
    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')
  })

})
