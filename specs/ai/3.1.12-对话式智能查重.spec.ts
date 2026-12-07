import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.12 对话式智能查重
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.12 对话式智能查重 @181', () => {
  test('AI-082 文本查重主流程 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-3112-01 REQ-3112-02
    // 目的：上传文本类文档可自动分词分片、全文比对并返回相似片段
    await probeAiUi(ui, page)
  })

  test('AI-083 分词与停用词预览 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-3112-01
    // 目的：中英文分词、关键词提取、停用词过滤结果可预览
    await probeAiUi(ui, page)
  })

  test('AI-084 分片方式与逐片查看 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-3112-02
    // 目的：支持按字数、段落、章节、自定义长度分片并逐片查看
    await probeAiUi(ui, page)
  })

  test('AI-085 非文本素材提示 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-3112-01
    // 目的：上传纯图片等非文本素材时提示仅文本类参与比对，不静默失败
    await probeAiUi(ui, page)
  })

  apiTest('AI-086 四种检索方式 @P1 @api', async ({ api }) => {
    // @req REQ-3112-03
    // 目的：全文检索支持精确、模糊、多词组合、排除关键词
    await probeAiApi(api, '四种检索方式。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-087 查重检索排序 @P2 @api', async ({ api }) => {
    // @req REQ-3112-04
    // 目的：检索结果可按匹配度或入库时间排序
    await probeAiApi(api, '查重检索排序。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-088 相似片段、来源与备注 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-3112-05
    // 目的：查重报告标注相似片段与来源，可套模板并追加备注
    await probeAiUi(ui, page)
  })

  apiTest('AI-089 查重报告三格式与批量导出 @P1 @api', async ({ api }) => {
    // @req REQ-3112-06
    // 目的：查重报告支持 Word/Excel/PDF 三格式导出及批量导出
    await probeAiApi(api, '查重报告三格式与批量导出。请按需求给出结论、数据或可核对的依据。')
  })

})
