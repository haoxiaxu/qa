import { test, expect } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'
import { FIXTURES } from '../../src/fixtures/samples'
import { OutcomeDetailPage } from '../../src/pages'
import { expectIntentDialog, expectIntentDialogClosed } from '../../src/capabilities'

/**
 * 成果集市｜3.3.1 成果详情
 *
 * 需求只到「成果详情」：我要应用 / 查看报价弹出意向确认，选是去分公司自主成果转化、
 * 选否去商机管理，商机确认邮件按选择分流。1.8.1 没有「成果推广」，本文件不测推广。
 *
 * 样本说明：普通成果只出「取消/确定」，不出现跨地市单选；跨地市分支必须用
 * crossCityOutcomeId（FIXTURES.crossCityOutcomeId），不能用默认样本假装覆盖。
 */

test.describe('成果集市｜3.3.1 成果详情 @181', () => {
  test('MARKET-001 我要应用弹出意向确认弹窗 @P0 @ui', async ({ ui }) => {
    // @req REQ-331-01
    await ui.detail.openApplyDialog()
    await expectIntentDialog(ui.detail.dialogParts, 'normal', '我要应用')

    // 普通成果不该出现跨地市单选；出现了说明样本/分流判定与预期不符，必须暴露
    await expect(ui.detail.dialogRadioGroup, '普通成果不应出现跨地市单选组').toHaveCount(0)
  })

  test('MARKET-002 意向确认弹窗展示是/否两个去向说明 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-331-01
    // 只读校验选项文案；「点确定后进入哪个模块」由 MARKET-005 单独验证，避免标题承诺大于验证范围
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    await detail.openApplyDialog()
    await expectIntentDialog(detail.dialogParts, 'crossCity', '跨地市意向确认')

    await expect(detail.dialogYes, '「是」未写明去向').toContainText(/分公司自主成果转化/)
    await expect(detail.dialogNo, '「否」未写明去向').toContainText(/商机管理/)

    test.info().annotations.push({
      type: '验证范围',
      description: '仅校验选项与去向文案；提交后的真实分流由 MARKET-005（@write）覆盖'
    })
  })

  test('MARKET-003 查看报价同样弹意向确认弹窗 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-331-02
    // 服务方式与对外定价只在「分公司自主成果（软件类）」样本上出现，普通成果没有该模块
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    await detail.goto()
    await detail.openQuoteDialog()
    await expectIntentDialog(detail.dialogParts, 'crossCity', '查看报价')

    await detail.cancelApply()
    await expectIntentDialogClosed(detail.dialogParts, '查看报价')
  })

  apiTest('MARKET-004 商机确认邮件链接按用户选择分别指向两个模块 @P1 @api', async () => {
    // @req REQ-331-03
    blocked.missingSample('需可读测试邮箱与商机确认邮件样本；本轮未接入邮箱，无法校验邮件内两个链接')
  })

  test('MARKET-005 选择是/否后分别进入分公司自主成果转化与商机管理 @P0 @ui @write', async () => {
    // @req REQ-331-01
    // 写操作：点确定会 POST 创建商机，必须能清理。未接入写批次前按环境阻塞入库，
    // 接入后替换为：点「是」→ 校验落地 URL/模块标题；返回详情页点「否」→ 校验进入商机管理。
    blocked.envBlocked('需 ALLOW_WRITE=1 的写批次、专用跨地市样本与商机清理脚本；本轮只读环境无法验证提交后的分流')
  })
})
