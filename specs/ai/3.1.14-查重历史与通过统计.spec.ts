import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.14 查重历史与通过统计
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.14 查重历史与通过统计 @181', () => {
  apiTest('AI-096 普通用户查重记录范围 @P0 @api', async ({ api }) => {
    // @req REQ-3114-01
    // 目的：普通用户仅能查询本人或权限内查重记录
    await probeAiApi(api, '普通用户查重记录范围。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-097 查重历史筛选 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-3114-01
    // 目的：支持全部/近7天/近30天及状态、文档名模糊查询
    await probeAiUi(ui, page)
  })

  apiTest('AI-098 超管全平台查询 @P0 @api', async ({ api }) => {
    // @req REQ-3114-01
    // 目的：超管/运营管理员可按年/季/月/日查询全平台记录
    await probeAiApi(api, '超管全平台查询。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-099 查重历史列表字段与操作 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-3114-01
    // 目的：列表字段含成果名称、发起人、时间、结果，操作含下载/删除
    await probeAiUi(ui, page)
  })

  apiTest('AI-100 下载与批量导出 @P1 @api', async ({ api }) => {
    // @req REQ-3114-01
    // 目的：单条下载与批量导出查重报告内容完整
    await probeAiApi(api, '下载与批量导出。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-101 删除与通过率统计 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-3114-02 REQ-3114-03
    // 目的：单条/批量删除需二次确认；通过率按周期与文档类型统计
    await probeAiUi(ui, page)
  })

  apiTest('AI-102 操作日志与越权下载 @P1 @api', async ({ api }) => {
    // @req REQ-3114-04
    // 目的：创建、编辑、删除、提交、导出均记录操作日志；普通用户不可越权下载
    await probeAiApi(api, '操作日志与越权下载。请按需求给出结论、数据或可核对的依据。')
  })

})
