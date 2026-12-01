import { test, expect } from '@playwright/test'
import { useLoggedInPage } from '../../src/fixtures/session'
import { blocked, requireWritePermission } from '../../src/fixtures/status'
import { FIXTURES } from '../../src/fixtures/samples'
import { OutcomeDetailPage } from '../../src/pages'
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
 */

test.beforeEach(useLoggedInPage())

test.describe('成果集市 · 我要应用意向分流 @r180 @r180ui', () => {
  test('MKT-01 普通成果：点击【我要应用】弹出意向确认弹窗 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    const dialog = await detail.openApplyDialog()

    await expect(dialog.locator('.view-quote-title'), '弹窗标题').toHaveText('提 示')
    await expect(dialog.locator('.view-quote-message'), '弹窗正文应说明成果引入申请').toContainText(/成果引入申请/)
    await expect(dialog.locator('.view-quote-message'), '弹窗正文应说明生成储备商机').toContainText(/储备商机/)
    await expect(dialog.getByRole('button', { name: /取\s*消/ })).toBeVisible()
    await expect(dialog.getByRole('button', { name: /确\s*定/ })).toBeVisible()
    await shot(page, 'MKT-01', 1, '意向确认弹窗')
  })

  test('MKT-02 分公司自主成果：弹「是否跨地市转化」二选一 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    const dialog = await detail.openApplyDialog()

    await expect(dialog.locator('.view-quote-message'), '弹窗未提示跨地市转化').toContainText(/跨地市转化/)
    await expect(dialog.locator('[role="radiogroup"]'), '缺二选一单选组').toBeVisible()

    // 需求两个选项的文案与去向必须同时在弹窗里；去向写在选项描述里，不在正文
    const noOption = dialog.getByRole('radio', { name: /否\s*·\s*同地市/ })
    const yesOption = dialog.getByRole('radio', { name: /是\s*·\s*跨地市转化/ })
    await expect(noOption, '缺「否 · 同地市/本地转化」选项').toBeVisible()
    await expect(yesOption, '缺「是 · 跨地市转化」选项').toBeVisible()
    await expect(noOption, '「否」选项未说明进入商机管理').toContainText(/商机管理/)
    await expect(yesOption, '「是」选项未说明进入分公司自主成果转化模块').toContainText(/分公司自主成果转化/)
    await shot(page, 'MKT-02', 1, '跨地市二选一')
  })

  test('MKT-03 选「是 · 跨地市转化」→ 分公司自主成果转化模块 @P0 @write', async ({ page }) => {
    requireWritePermission('选「是」确定会 POST 创建商机')
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    const dialog = await detail.openApplyDialog()

    const created = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /opportunit/i.test(r.url()) && r.status() === 200,
      { timeout: 20_000 }
    )
    await dialog.getByRole('radio', { name: /是\s*·\s*跨地市转化/ }).click({ force: true })
    await dialog.getByRole('button', { name: /确\s*定/ }).click({ force: true })

    const resp = await created
    const body = await resp.json()
    expect(body.code, `创建商机接口返回失败：${JSON.stringify(body).slice(0, 200)}`).toBe(0)
    await page.waitForTimeout(1_500)

    expect(page.url(), '确定后未离开详情页（未按分支跳转）').not.toContain('/achievementfair/detail')
    test.info().annotations.push({
      type: '落地路由',
      description: `选「是」后实际落地：${page.url()}；需人工核对是否属于「分公司自主成果转化」模块`
    })
  })

  test('MKT-04 选「否 · 同地市/本地转化」→ 商机管理模块 @P0 @write', async ({ page }) => {
    requireWritePermission('选「否」确定会 POST 创建商机')
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    const dialog = await detail.openApplyDialog()

    const created = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /opportunit/i.test(r.url()) && r.status() === 200,
      { timeout: 20_000 }
    )
    await dialog.getByRole('radio', { name: /否\s*·\s*同地市/ }).click({ force: true })
    await dialog.getByRole('button', { name: /确\s*定/ }).click({ force: true })

    const body = await (await created).json()
    expect(body.code, `创建商机接口返回失败：${JSON.stringify(body).slice(0, 200)}`).toBe(0)
    await page.waitForTimeout(1_500)

    expect(page.url(), '确定后未离开详情页（未按分支跳转）').not.toContain('/achievementfair/detail')
    test.info().annotations.push({
      type: '落地路由',
      description: `选「否」后实际落地：${page.url()}；需人工核对是否属于「商机管理」模块`
    })
  })

  test('MKT-05 普通成果不弹跨地市二选一 @P1', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    const dialog = await detail.openApplyDialog()

    expect(await dialog.locator('[role="radiogroup"]').count(), '普通成果不应出现跨地市单选组').toBe(0)
    expect(await dialog.locator('[role="radio"]').count(), '普通成果不应出现跨地市选项').toBe(0)
    await expect(dialog.locator('.view-quote-message')).toContainText(/储备商机/)
  })

  test('MKT-06 服务方式「查看报价」走同一确认环节 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page, FIXTURES.crossCityOutcomeId)
    await detail.goto()

    // 需求 L57：服务方式查看报价与【我要应用】同一环节。样本 is_show_pricing=1 且 pricing 2 条。
    const quoteBtn = page.locator('.quote-btn', { hasText: '查看报价' }).first()
    await expect(quoteBtn, '服务方式区缺「查看报价」').toBeVisible({ timeout: 15_000 })
    await shot(page, 'MKT-06', 1, '服务方式区')

    await quoteBtn.click({ force: true })
    const dialog = page.locator('.view-quote-dialog')
    await expect(dialog, '查看报价未弹出确认弹窗').toBeVisible({ timeout: 8_000 })
    await expect(dialog.locator('[role="radiogroup"]'), '查看报价弹窗未带跨地市二选一').toBeVisible()
    await expect(dialog.getByRole('button', { name: /确\s*定/ })).toBeVisible()
    await shot(page, 'MKT-06', 2, '报价确认弹窗')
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

    const dialog = page.locator('.view-quote-dialog')
    await expect(dialog).toBeVisible({ timeout: 8_000 })
    await dialog.getByRole('button', { name: /取\s*消/ }).click({ force: true })
    await page.waitForTimeout(1_200)

    await expect(dialog, '取消后弹窗未关闭').toBeHidden()
    expect(posts, `取消后仍发起了创建商机请求：${posts.join(',')}`).toHaveLength(0)
    expect(page.url(), '取消后不应离开详情页').toContain('/achievementfair/detail')
  })
})
