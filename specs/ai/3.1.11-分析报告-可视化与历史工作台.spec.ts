import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { runAiCase, runAiUiCase, runMarketCase, runPromotionCase } from '../../src/capabilities'

/**
 * AI 助手｜3.1.11 分析报告、可视化与历史工作台
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 用例清单业务断言，
 * 实现时把 run*Case 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.11 分析报告、可视化与历史工作台 @181', () => {
  apiTest('AI-075 三格式报告导出 @P0 @api', async ({ api }) => {
    // @req REQ-3111-01
    // 目的：分析结果可一键导出 PDF/Excel/Word，文件含图表与结论
    await runAiCase(api, 'AI-075')
  })

  apiTest('AI-076 模板与自定义备注 @P1 @api', async ({ api }) => {
    // @req REQ-3111-02
    // 目的：报告可套用模板并追加自定义备注
    await runAiCase(api, 'AI-076')
  })

  apiTest('AI-077 批量导出 @P1 @api', async ({ api }) => {
    // @req REQ-3111-03
    // 目的：勾选多条分析结果可批量导出
    await runAiCase(api, 'AI-077')
  })

  apiTest('AI-078 报告参数自定义 @P1 @api', async ({ api }) => {
    // @req REQ-3111-04
    // 目的：报告口径、时间范围、组织范围可自定义并生效
    await runAiCase(api, 'AI-078')
  })

  apiTest('AI-079 二次分析 @P2 @api', async ({ api }) => {
    // @req REQ-3111-05
    // 目的：在已有结果上追加筛选条件进行二次分析，不丢原结果
    await runAiCase(api, 'AI-079')
  })

  test('AI-080 四类图表渲染 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-3111-06
    // 目的：柱状图、折线图、饼图、热力图均可渲染并随数据类型适配
    await runAiUiCase(ui, 'AI-080')
  })

  test('AI-081 历史筛选、删除与越权 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-3111-07 REQ-3111-08
    // 目的：历史可按时间/类型筛选；删除需二次确认；他人记录不可见不可删
    await runAiUiCase(ui, 'AI-081')
  })

})
