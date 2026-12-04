import fs from 'node:fs'
import path from 'node:path'
import { test } from '../../src/fixtures/ui'

/**
 * 1.7 验收基线截图，不参与 @170 功能回归计数。
 *
 * 为什么要单独一个 spec：基线截图是「人工确认后的视觉合同」，拍一次、签字、入库；
 * 功能用例只断言行为，不承担像素基线。两者混在一起会让基线随每次跑用例被覆盖。
 *
 * 用法：npx playwright test specs/visual/r170-baseline.spec.ts --project=ui
 * 输出：docs/baseline/1.7/*.png（首轮人工确认后再提交）
 */

const OUT = path.resolve(process.cwd(), 'docs/baseline/1.7')

test.beforeAll(() => {
  fs.mkdirSync(OUT, { recursive: true })
})

const shot = async (page: import('@playwright/test').Page, name: string) => {
  // 详情/集市首屏有骨架屏与异步统计，等页面稳定后再拍，否则基线是加载态
  await page.mouse.move(1430, 10)
  await page.waitForTimeout(3_000)
  await page.screenshot({ path: path.join(OUT, name), animations: 'disabled' })
}

test.describe('1.7 验收基线 @baseline17', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('01 AI助手历史对话侧栏 @baseline', async ({ ui, page }) => {
    await ui.assistant.goto()
    await shot(page, '01-ai-history.png')
  })

  test('02 图像生成表单 @baseline', async ({ ui, page }) => {
    await ui.assistant.goto()
    await ui.assistant.openImageSession()
    await shot(page, '02-ai-image-session.png')
  })

  test('03 成果查重引导 @baseline', async ({ ui, page }) => {
    await ui.assistant.goto()
    await ui.assistant.openDuplicationSession()
    await shot(page, '03-ai-duplication-guide.png')
  })

  test('04 成果集市申报卡 @baseline', async ({ ui, page }) => {
    await ui.market.goto()
    await ui.market.waitDeclareCard()
    await shot(page, '04-market-declare-card.png')
  })

  test('05 成果推广申报卡 @baseline', async ({ ui, page }) => {
    await ui.promotion.goto()
    await ui.promotion.waitDeclareCard()
    await shot(page, '05-promotion-declare-card.png')
  })

  test('06 活动详情 1440×900 @baseline', async ({ ui, page }) => {
    await ui.activity.goto()
    await ui.activity.waitDeclareCard()
    await shot(page, '06-activity-detail-1440.png')
  })

  test('07 活动详情 1280×720 @baseline', async ({ ui, page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await ui.activity.goto()
    await ui.activity.waitDeclareCard()
    await shot(page, '07-activity-detail-1280.png')
  })

  test('08 活动详情 1024×768 @baseline', async ({ ui, page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await ui.activity.goto()
    await ui.activity.waitDeclareCard()
    await shot(page, '08-activity-detail-1024.png')
  })
})
