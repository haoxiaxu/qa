import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'

/**
 * AI 助手｜3.1.12 对话式智能查重
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.12 对话式智能查重 @181', () => {
  apiTest('AI-068 查重支持中英文分词与停用词过滤并预览分词结果 @P1 @api', async ({ api }) => {
    // @req REQ-3112-01
    blocked.notImplemented("capabilities 已登记 duplication，但对话内不自动执行查重、需用户粘贴正文；分词预览/分片/相似片段标注未实现", 'REQ-3112-01')
  })

  apiTest('AI-069 支持按字数/段落/章节/自定义长度分片并逐片查看 @P1 @api', async ({ api }) => {
    // @req REQ-3112-02
    blocked.notImplemented("capabilities 已登记 duplication，但对话内不自动执行查重、需用户粘贴正文；分词预览/分片/相似片段标注未实现", 'REQ-3112-02')
  })

  apiTest('AI-070 全文检索支持精确/模糊/多词组合/排除关键词 @P1 @api', async ({ api }) => {
    // @req REQ-3112-03
    blocked.notImplemented("capabilities 已登记 duplication，但对话内不自动执行查重、需用户粘贴正文；分词预览/分片/相似片段标注未实现", 'REQ-3112-03')
  })

  apiTest('AI-071 查重结果支持按匹配度或入库时间排序 @P1 @api', async ({ api }) => {
    // @req REQ-3112-04
    blocked.notImplemented("capabilities 已登记 duplication，但对话内不自动执行查重、需用户粘贴正文；分词预览/分片/相似片段标注未实现", 'REQ-3112-04')
  })

  test('AI-072 查重报告标注相似片段及来源并支持自定义备注 @P0 @ui', async ({ ui }) => {
    // @req REQ-3112-05
    blocked.notImplemented("capabilities 已登记 duplication，但对话内不自动执行查重、需用户粘贴正文；分词预览/分片/相似片段标注未实现", 'REQ-3112-05')
  })

  apiTest('AI-073 查重报告可按 docx/xlsx/pdf 三种格式导出 @P1 @api', async ({ api }) => {
    // @req REQ-3112-06
    blocked.notImplemented("capabilities 已登记 duplication，但对话内不自动执行查重、需用户粘贴正文；分词预览/分片/相似片段标注未实现", 'REQ-3112-06')
  })

})
