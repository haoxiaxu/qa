import { test, expect } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { runAiCase, runAiUiCase, runMarketCase, runPromotionCase } from '../../src/capabilities'

/**
 * 成果推广｜1.7-3.4 成果推广
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 用例清单业务断言，
 * 实现时把 run*Case 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('成果推广｜1.7-3.4 成果推广 @181', () => {
  test('PROMOTION-001 成果推广页可达与统计区 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：成果推广页可达，统计区展示活动宣传数、总浏览量等指标
    await ui.promotion.goto()
    await expect(page).toHaveURL(/promotionManage/i)
    await expect(ui.promotion.searchBox, '推广页缺活动检索框').toBeVisible()
    await expect(ui.promotion.body, '推广页未渲染统计/列表内容').toContainText(/推广|活动/)
  })

  test('PROMOTION-002 活动列表字段完整性 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：活动列表展示标题、封面、状态、时间、浏览/回复与进入入口
    await runPromotionCase(ui, 'PROMOTION-002')
  })

  test('PROMOTION-003 关键词检索命中 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：按活动标题关键词检索，结果均含关键词
    await runPromotionCase(ui, 'PROMOTION-003')
  })

  test('PROMOTION-004 检索无结果空态 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：无匹配关键词时展示空态，不报错、不残留旧结果
    await runPromotionCase(ui, 'PROMOTION-004')
  })

  test('PROMOTION-005 重置恢复活动列表 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：点击重置清空检索条件并恢复默认列表
    await runPromotionCase(ui, 'PROMOTION-005')
  })

  test('PROMOTION-006 申报卡默认展示与关闭 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：分公司自主成果申报卡默认展示，含我要申报/历史申报，可关闭
    await runPromotionCase(ui, 'PROMOTION-006')
  })

  test('PROMOTION-007 我要申报跳转 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：我要申报跳转分公司自主成果新建页
    await runPromotionCase(ui, 'PROMOTION-007')
  })

  test('PROMOTION-008 历史申报跳转 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：历史申报跳转分公司自主成果列表页
    await runPromotionCase(ui, 'PROMOTION-008')
  })

  test('PROMOTION-009 推广成果数组织归属 @P1 @ui', async ({ ui }) => {
    // @req REQ-1734-01
    // 目的：推广成果数按成果联系人所属组织统计，不按活动发布人
    await runPromotionCase(ui, 'PROMOTION-009')
  })

  test('PROMOTION-010 统计周期与活动期数 @P2 @ui', async ({ ui }) => {
    // @req REQ-1734-01
    // 目的：统计周期边界正确，跨期活动按期数计入不重复
    await runPromotionCase(ui, 'PROMOTION-010')
  })

  test('PROMOTION-011 推广统计组织隔离 @P0 @ui', async ({ ui }) => {
    // @req REQ-1734-01
    // 目的：分公司账号仅能看到本公司推广统计，不越权看其他分公司
    await runPromotionCase(ui, 'PROMOTION-011')
  })

  test('PROMOTION-012 统计模块拖动排序 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：推广统计模块支持拖动调整顺序，刷新后顺序保持
    await runPromotionCase(ui, 'PROMOTION-012')
  })

  test('PROMOTION-013 统计模块关闭与恢复 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-1734-01
    // 目的：推广统计模块可关闭隐藏，刷新后按配置恢复
    await runPromotionCase(ui, 'PROMOTION-013')
  })

})
