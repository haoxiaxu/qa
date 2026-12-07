import { test, expect } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { expectIntentDialog, expectIntentDialogClosed, expectNoCrossCityChoice } from '../../src/capabilities'
import { FIXTURES } from '../../src/fixtures/samples'
import { runAiCase, runAiUiCase, runMarketCase, runPromotionCase } from '../../src/capabilities'

/**
 * 成果集市｜3.3.1 成果详情
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 用例清单业务断言，
 * 实现时把 run*Case 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('成果集市｜3.3.1 成果详情 @181', () => {
  test('MARKET-001 普通成果我要应用弹窗 @P0 @ui', async ({ ui }) => {
    // @req REQ-331-01
    // 目的：普通成果点击我要应用弹出意向确认，说明引入申请与储备商机
    await ui.detail.goto()
    await ui.detail.openApplyDialog()
    await expectIntentDialog(ui.detail.dialogParts, 'normal', '普通成果我要应用')
  })

  test('MARKET-002 普通成果无跨地市单选 @P1 @ui', async ({ ui }) => {
    // @req REQ-331-01
    // 目的：普通成果意向弹窗不出现跨地市单选组
    await ui.detail.goto()
    await ui.detail.openApplyDialog()
    await expectNoCrossCityChoice(ui.detail.dialogParts, '普通成果')
  })

  test('MARKET-003 跨地市成果弹窗双选项 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-331-01
    // 目的：跨地市成果弹窗展示是/否两个去向说明
    await ui.detail.goto(FIXTURES.crossCityDetailPath)
    await ui.detail.openApplyDialog()
    await expectIntentDialog(ui.detail.dialogParts, 'crossCity', '跨地市成果我要应用')
    await expect(page).toHaveURL(new RegExp(`/achievementfair/detail/${FIXTURES.crossCityOutcomeId}`))
  })

  test('MARKET-004 未选择去向拦截 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-331-01
    // 目的：跨地市弹窗未选择去向直接确定时被拦截
    await runMarketCase(ui, 'MARKET-004')
  })

  test('MARKET-005 取消意向确认 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-331-01
    // 目的：弹窗取消/关闭后不创建商机、不跳转
    await ui.detail.goto(FIXTURES.crossCityDetailPath)
    await ui.detail.openApplyDialog()
    await ui.detail.chooseCrossCity('yes')
    await ui.detail.cancelApply()
    await expectIntentDialogClosed(ui.detail.dialogParts, '跨地市意向确认')
    await expect(page).toHaveURL(new RegExp(`/achievementfair/detail/${FIXTURES.crossCityOutcomeId}`))
  })

  test('MARKET-006 选择是进入分公司自主成果转化 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-331-01
    // 目的：选择“是”后进入分公司自主成果转化模块
    await runMarketCase(ui, 'MARKET-006')
  })

  test('MARKET-007 选择否进入商机管理 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-331-01
    // 目的：选择“否”后进入商机管理模块
    await runMarketCase(ui, 'MARKET-007')
  })

  test('MARKET-008 查看报价意向弹窗 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-331-02
    // 目的：查看报价同样弹出意向确认，文案与我要应用一致
    await runMarketCase(ui, 'MARKET-008')
  })

  test('MARKET-009 报价弹窗取消 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-331-02
    // 目的：查看报价弹窗取消后关闭并留在详情页
    await runMarketCase(ui, 'MARKET-009')
  })

  test('MARKET-010 邮件链接-选是 @P1 @ui', async ({ ui }) => {
    // @req REQ-331-03
    // 目的：商机确认邮件中选“是”的链接进入分公司自主成果转化详情
    await runMarketCase(ui, 'MARKET-010')
  })

  test('MARKET-011 邮件链接-选否 @P1 @ui', async ({ ui }) => {
    // @req REQ-331-03
    // 目的：商机确认邮件中选“否”的链接进入商机管理详情
    await runMarketCase(ui, 'MARKET-011')
  })

  test('MARKET-012 无权限账号拦截 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-331-01
    // 目的：无权限账号点击我要应用时被拦截，不暴露内部数据
    await runMarketCase(ui, 'MARKET-012')
  })

})
