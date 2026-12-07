import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.2 可信知识底座与置信度提示
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.2 可信知识底座与置信度提示 @181', () => {
  apiTest('AI-026 公文关键词检索 @P0 @api', async ({ api }) => {
    // @req REQ-312-05
    // 目的：公文库支持关键词精确/模糊检索并返回命中清单
    await probeAiApi(api, '公文关键词检索。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-027 系统公告检索与要点总结 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-312-05
    // 目的：系统公告支持检索并总结要点，可跳转原文
    await probeAiUi(ui, page)
  })

  test('AI-028 非知识问法不触发知识检索 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-312-05
    // 目的：非知识检索问法不得触发知识库来源与置信度样式
    await probeAiUi(ui, page)
  })

  test('AI-029 来源四要素与跳转 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-312-02
    // 目的：每条知识回答列出名称、类型、更新时间、相关度，来源可跳转
    await probeAiUi(ui, page)
  })

  apiTest('AI-030 无来源结论不标注引用 @P1 @api', async ({ api }) => {
    // @req REQ-312-02
    // 目的：无来源支撑的结论不得标注引用，不得伪造文档名
    await probeAiApi(api, '无来源结论不标注引用。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-031 非最新资料时效提示 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-312-03
    // 目的：非最新资料需标注更新时间，并提示时效
    await probeAiUi(ui, page)
  })

  apiTest('AI-032 同等相关度新资料优先 @P1 @api', async ({ api }) => {
    // @req REQ-312-03
    // 目的：同等相关度下较新资料排在前面
    await probeAiApi(api, '同等相关度新资料优先。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-033 置信度徽章等级与分数 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-312-02
    // 目的：事实型问答展示置信度等级与分数
    await probeAiUi(ui, page)
  })

  test('AI-034 回答反馈与落库 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-312-04
    // 目的：有帮助/无帮助反馈可点击、状态互斥并落库
    await probeAiUi(ui, page)
  })

  apiTest('AI-035 知识库权限隔离 @P0 @api', async ({ api }) => {
    // @req REQ-312-01
    // 目的：无知识库权限账号不得返回越权原文
    await probeAiApi(api, '知识库权限隔离。请按需求给出结论、数据或可核对的依据。')
  })

})
