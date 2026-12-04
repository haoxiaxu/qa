import { test, expect } from '../../src/fixtures/ui'
import { useLoggedInPage } from '../../src/fixtures/session'
import { blocked, requireWritePermission } from '../../src/fixtures/status'
import { FIXTURES } from '../../src/fixtures/samples'
import { OutcomeDetailPage } from '../../src/pages'
import {
  expectApiOk,
  expectEmpty,
  expectIntentDialog,
  expectIntentDialogClosed,
  expectNoCrossCityChoice,
  expectUrlContains
} from '../../src/capabilities'
import { shot } from './evidence'

/**
 * 1.8.0 需求文档 · 成果集市界面层（B 层）用例 @r180
 *
 * 需求原文（3.2 节，需求正文-1.8.0.txt L56–L58）：
 *   点击【我要应用】→ 意向确认弹窗 → 分公司自主成果弹「本商机是否为跨地市转化？」二选一；
 *   选「是」进分公司自主成果转化模块（跨地市分润），选「否」进商机管理；
 *   服务方式「查看报价」与【我要应用】共用同一确认环节；商机确认邮件里的详情链接按选择分别指向两模块。
 *
 * 样本口径（2026-11-30 库内核对，见 src/fixtures/samples.ts）：
 *   - FIXTURES.outcomeId：普通成果，弹窗只有取消/确定，正文含「成果引入申请 / 储备商机」；
 *   - FIXTURES.crossCityOutcomeId：分公司自主成果（软件类）+ 对外定价，弹窗有 radiogroup 与两选项。
 *
 * 写操作（MKT-03 / MKT-04）受 ALLOW_WRITE=1 保护，必须单独批次执行：
 *   npx playwright test specs/ui/r180-market.spec.ts --project=ui --grep @write
 * 守卫统一走 status.ts 的 requireWritePermission，reason 前缀固定为 [写操作未授权]，
 * 便于 scripts/validate-ledger.mjs 核对台账 category=write-guard。
 *
 * 结构（2026-12-03 重构）：弹窗 DOM 全部收进 OutcomeDetailPage.dialogParts，
 * 弹窗契约（标题/正文语义/按钮/跨地市选项）统一由 capabilities 的 expectIntentDialog 判定。
 */

test.beforeEach(useLoggedInPage())

test.describe('成果集市 · 我要应用意向分流 @r180 @r180ui', () => {
  test('MKT-01 普通成果：点击【我要应用】弹出意向确认弹窗 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    await detail.openApplyDialog()

    await expectIntentDialog(detail.dialogParts, 'normal', '普通成果意向确认弹窗')
    await shot(page, 'MKT-01', 1, '意向确认弹窗')
  })

  test('MKT-02 分公司自主成果：弹「是否跨地市转化」二选一 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    await detail.openApplyDialog()

    await expectIntentDialog(detail.dialogParts, 'crossCity', '跨地市意向确认弹窗')
    await shot(page, 'MKT-02', 1, '跨地市二选一')
  })

  test('MKT-03 选「是 · 跨地市转化」→ 分公司自主成果转化模块 @P0 @write', async ({ page }) => {
    requireWritePermission('选「是」确定会 POST 创建商机')
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    await detail.openApplyDialog()

    const resp = await detail.applyAndCreate('yes')
    expectApiOk(resp, '创建商机')
    // 创建成功后页面才异步跳转，等 URL 真的离开详情页，替代固定 1.5s
    await expect
      .poll(() => page.url(), { message: '选「是」后 10s 内未离开详情页', timeout: 10_000 })
      .not.toContain('/achievementfair/detail')
    test.info().annotations.push({
      type: '落地路由',
      description: `选「是」后实际落地：${page.url()}；需人工核对是否属于「分公司自主成果转化」模块`
    })
  })

  test('MKT-04 选「否 · 同地市/本地转化」→ 商机管理模块 @P0 @write', async ({ page }) => {
    requireWritePermission('选「否」确定会 POST 创建商机')
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    await detail.openApplyDialog()

    const resp = await detail.applyAndCreate('no')
    expectApiOk(resp, '创建商机')
    await expect
      .poll(() => page.url(), { message: '选「否」后 10s 内未离开详情页', timeout: 10_000 })
      .not.toContain('/achievementfair/detail')
    test.info().annotations.push({
      type: '落地路由',
      description: `选「否」后实际落地：${page.url()}；需人工核对是否属于「商机管理」模块`
    })
  })

  test('MKT-05 普通成果不弹跨地市二选一 @P1', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    await detail.openApplyDialog()

    // 普通成果的正文契约 + 「没有跨地市选项」的否定式判定，两处共用同一套弹窗部件
    await expectIntentDialog(detail.dialogParts, 'normal', '普通成果意向确认弹窗')
    await expectNoCrossCityChoice(detail.dialogParts)
  })

  test('MKT-06 服务方式「查看报价」走同一确认环节 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    await detail.goto()

    // 需求 L57：服务方式查看报价与【我要应用】同一环节。样本 is_show_pricing=1 且 pricing 2 条。
    await detail.openQuoteDialog()
    await expectIntentDialog(detail.dialogParts, 'crossCity', '查看报价确认弹窗')
    await shot(page, 'MKT-06', 1, '报价确认弹窗')
  })

  test('MKT-07 商机确认邮件详情链接按选择分流 @P1', async () => {
    blocked.envBlocked('缺可读测试邮箱：商机确认邮件由后台异步发送，当前环境无法收信核对链接（3.2 L58）')
  })

  test('MKT-08 取消弹窗不产生商机、不跳转 @P0', async ({ page }) => {
    const posts: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && /opportunit/i.test(r.url())) posts.push(r.url())
    })

    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    await detail.goto()
    await detail.applyButton.click()
    await detail.waitApplyDialog()

    await detail.cancelApply()

    await expectIntentDialogClosed(detail.dialogParts)
    expectEmpty(posts, '取消后仍发起的创建商机请求')
    expectUrlContains(page.url(), '/achievementfair/detail', '取消后应留在详情页')
  })
})
