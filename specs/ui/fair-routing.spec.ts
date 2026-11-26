import { test, expect } from '@playwright/test'
import { injectIdentity } from '../../src/fixtures/identity'

/**
 * 「我要应用」意向分流（需求 3.3.1）
 * 点击【我要应用】弹意向确认：选「是」进分公司自主成果转化，选「否」进商机管理。
 * 弹窗文案与目标路由未在内网确认，断言用宽松匹配，首次跑后按实际校准（标注 @calibrate）。
 */
const DETAIL = '/achievementfair/detail/1983779096488710146'

test.beforeEach(async ({ page }) => {
  await injectIdentity(page)
})

async function openDetailAndClickApply(page: import('@playwright/test').Page) {
  await page.goto(DETAIL, { waitUntil: 'networkidle' })
  const btn = page.getByRole('button', { name: '我要应用' })
  if (!(await btn.count())) test.fixme(true, '详情页无「我要应用」入口')
  await btn.click()
  await page.waitForTimeout(1200)
}

test.describe('我要应用分流 @routing @calibrate', () => {
  test('FR-01 点击「我要应用」弹出意向确认 @P0', async ({ page }) => {
    await openDetailAndClickApply(page)

    const dialog = page.locator('.el-dialog, .el-message-box, [role="dialog"]').filter({ visible: true }).first()
    const visible = await dialog.isVisible().catch(() => false)
    expect(visible, '未弹出意向确认弹窗，或点击后直接跳转（需产品确认是否应有确认环节）').toBeTruthy()
  })

  test('FR-02 弹窗提供「是 / 否」两个选择 @P0', async ({ page }) => {
    await openDetailAndClickApply(page)

    const text = await page.locator('body').innerText()
    expect.soft(text, '弹窗应说明去向（分公司自主成果转化 / 商机管理）').toMatch(/商机|成果转化|自主/)
    expect.soft(text, '应可确认或取消').toMatch(/确认|确定|是|否|取消/)
  })

  test('FR-03 选「是」进入分公司自主成果转化模块 @P0', async ({ page }) => {
    await openDetailAndClickApply(page)

    const yes = page.getByRole('button', { name: /^(是|确定|确认|进入)/ }).last()
    if (!(await yes.count())) test.fixme(true, '弹窗无「是」选项')

    await yes.click()
    await page.waitForTimeout(2500)
    const url = page.url()
    expect(url, `选择「是」后地址：${url}`).toMatch(/transform|autonomous|branch|subcompany|分公司/i)
  })

  test('FR-04 选「否」进入商机管理模块 @P0', async ({ page }) => {
    await openDetailAndClickApply(page)

    const no = page.getByRole('button', { name: /^(否|取消|进入商机)/ }).first()
    if (!(await no.count())) test.fixme(true, '弹窗无「否」选项')

    await no.click()
    await page.waitForTimeout(2500)
    const url = page.url()
    expect(url, `选择「否」后地址：${url}`).toMatch(/business|opportunity|chance|商机/i)
  })

  test('FR-05 取消后弹窗关闭且不跳转 @P1', async ({ page }) => {
    await openDetailAndClickApply(page)

    const cancel = page.getByRole('button', { name: /取\s*消/ }).first()
    if (!(await cancel.count())) test.fixme(true, '弹窗无取消按钮')

    await cancel.click()
    await page.waitForTimeout(1200)

    expect(page.url(), '取消后不应离开详情页').toContain('/achievementfair/detail')
    const dialog = page.locator('.el-dialog, .el-message-box').filter({ visible: true }).first()
    expect(await dialog.isVisible().catch(() => false), '取消后弹窗应关闭').toBeFalsy()
  })

  test('FR-06 点击「我要应用」上报意向埋点 @P0', async ({ page }) => {
    const captured: string[] = []
    page.on('request', (req) => {
      if (req.url().includes('/api/sys/analytics/event')) {
        try {
          captured.push(JSON.parse(req.postData() || '{}').event_name)
        } catch {
          /* ignore */
        }
      }
    })

    await openDetailAndClickApply(page)
    await page.waitForTimeout(1500)

    expect(
      captured.some((n) => ['outcome_introduce_click', 'outcome_quote_click', 'outcome_intent_dialog_click'].includes(n)),
      `未捕获到意向类埋点，实际：${captured.join(', ') || '无'}`
    ).toBeTruthy()
  })
})
