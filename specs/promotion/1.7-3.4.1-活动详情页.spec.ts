import { test } from '../../src/fixtures/ui'
import { runAiCase, runAiUiCase, runMarketCase, runPromotionCase } from '../../src/capabilities'

/**
 * 成果推广｜1.7-3.4.1 活动详情页
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 用例清单业务断言，
 * 实现时把 run*Case 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('成果推广｜1.7-3.4.1 活动详情页 @181', () => {
  test('PROMOTION-014 进入活动详情跳转 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-1734-02
    // 目的：点击进入活动跳转详情并携带正确 recordId
    await runPromotionCase(ui, 'PROMOTION-014')
  })

  test('PROMOTION-015 活动详情页缩放适配 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-1734-02
    // 目的：活动详情页浏览器缩放时整体等比缩放，不重叠、不横向滚动
    await runPromotionCase(ui, 'PROMOTION-015')
  })

  test('PROMOTION-016 活动详情文本链接去除 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-1734-02
    // 目的：MOA/H5 端活动详情中的文本链接需去除，不显示可点击链接
    await runPromotionCase(ui, 'PROMOTION-016')
  })

  test('PROMOTION-017 活动详情图片等比缩放 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-1734-02
    // 目的：MOA/H5 端活动详情图片按可视宽度等比缩放，不溢出
    await runPromotionCase(ui, 'PROMOTION-017')
  })

})
