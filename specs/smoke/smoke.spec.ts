import { test, expect } from '../../src/fixtures/api'
import { injectIdentity } from '../../src/fixtures/identity'
import { FIXTURES } from '../../src/fixtures/samples'
import { AiAssistantPage, MarketPage, OutcomeDetailPage, PromotionPage } from '../../src/pages'

/**
 * 三页面冒烟回归（10 条）：发版前 2 分钟内判断「页面开不了 / 按钮点不动 / 数据错位」
 * 定位全部复用已验证元素，不引入新猜测；单条失败即可判定该链路不可发版。
 */
const STATIC_CARD = FIXTURES.marketCardTitle

test.beforeEach(async ({ page }) => {
  await injectIdentity(page)
})

test.describe('三页面冒烟 @smoke @181', () => {
  test('SM-01 登录态有效 @P0', async ({ api }) => {
    const res = await api.auth.getUserInfo()
    expect(res.status, 'getUserInfo 应 200').toBe(200)
    expect(res.body.code, '登录态应有效').toBe(0)
    expect(res.body.data?.account, '应返回当前账号').toBeTruthy()
  })

  test('SM-02 AI助手页可打开 @P0', async ({ page }) => {
    const ai = new AiAssistantPage(page)
    await ai.goto()
    await expect(page).toHaveTitle(/AI助手/)
    await expect(ai.composer).toBeVisible()
  })

  test('SM-03 三张能力卡可见 @P0', async ({ page }) => {
    const ai = new AiAssistantPage(page)
    await ai.goto()
    await ai.expectCards(['成果查重', '智能数据分析', '图像生成'])
  })

  test('SM-04 能力列表接口正常 @P0', async ({ api }) => {
    const res = await api.capabilities.list()
    expect(res.status).toBe(200)
    expect(res.body.code).toBe(0)
  })

  test('SM-05 集市页可打开且统计卡有数 @P0', async ({ page }) => {
    const market = new MarketPage(page)
    await market.goto()
    await expect(page).toHaveTitle(/成果集市/)
    const count = await market.publishedCount()
    expect(count, '统计卡未渲染「成果上架数」').toBeTruthy()
    expect(count, '上架数不应为 0').toBeGreaterThan(0)
  })

  test('SM-06 集市卡片可进入详情 @P0', async ({ page }) => {
    const market = new MarketPage(page)
    await market.goto()
    await market.requireFirstCard()
    await expect(page).toHaveURL(/achievementfair\/detail|achievementFair\/detail/i, { timeout: 15_000 })
  })

  test('SM-07 详情页主操作区渲染 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    await detail.goto(FIXTURES.outcomeDetailPath)
    await expect(detail.applyButton).toBeVisible()
  })

  test('SM-08 推广页可打开且活动非空 @P0', async ({ page }) => {
    const promotion = new PromotionPage(page)
    await promotion.goto()
    await expect(page).toHaveTitle(/成果推广/, { timeout: 20_000 })
    await expect(promotion.body).toContainText(/活动宣传数|总浏览量/, { timeout: 20_000 })
    expect(await promotion.activityCount(), '无活动可进入').toBeGreaterThan(0)
  })

  test('SM-09 活动可进入详情 @P0', async ({ page }) => {
    const promotion = new PromotionPage(page)
    await promotion.goto()
    await expect(promotion.enterActivityButtons.first()).toBeVisible({ timeout: 20_000 })
    await promotion.openFirstActivity()
    await expect(page).toHaveURL(/promotionManage\/detail|promotionmanage\/detail/i, { timeout: 15_000 })
  })

  test('SM-10 三页面加载无 4xx 与无控制台错误 @P0', async ({ page }) => {
    const bad: string[] = []
    const errs: string[] = []
    page.on('response', (r) => {
      if (r.url().includes('/api/') && r.status() >= 400) bad.push(`${r.status()} ${r.url()}`)
    })
    page.on('console', (m) => {
      if (m.type() === 'error') errs.push(m.text().slice(0, 160))
    })

    await new AiAssistantPage(page).goto()
    await new MarketPage(page).goto()
    await new PromotionPage(page).goto()

    expect(bad, `失败接口:\n${bad.join('\n')}`).toHaveLength(0)
    expect(errs, `控制台错误:\n${errs.join('\n')}`).toHaveLength(0)
  })
})

export { STATIC_CARD }
