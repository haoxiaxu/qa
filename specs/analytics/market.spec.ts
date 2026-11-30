import { test, expect } from '@playwright/test'
import { injectIdentity } from '../../src/fixtures/identity'
import { Track } from '../../src/fixtures/analytics'
import { blocked } from '../../src/fixtures/status'
import { MarketPage } from '../../src/pages'

/**
 * 成果集市埋点（文档 3.7 第二章「成果集市」四行）
 * 事件名以文档为准写断言；页面无对应入口时按 blocked 的语义标注（未实现/定位失效/样本缺失）。
 */
test.beforeEach(async ({ page }) => {
  await injectIdentity(page)
})

test.describe('成果集市埋点 @track @181', () => {
  test('MK-01 进入列表页上报 page-view：pageKey/路径/会话/角色 @P0', async ({ page }) => {
    const track = new Track(page)
    await new MarketPage(page).goto()

    const pv = await track.waitForPageView('achievement_market')
    const extra = pv.payload.extraInfo

    expect(extra.page_path, 'page_path 应为列表页').toBe('/achievementfair')
    expect(extra.session_id, 'session_id 缺失').toBeTruthy()
    expect(pv.payload.platform, 'platform 应为 web').toBe('web')
    expect(pv.payload.enteredAt, 'enteredAt 缺失').toBeTruthy()
    expect(Array.isArray(extra.user_role), 'user_role 应为数组').toBeTruthy()
  })

  test('MK-02 离开列表页时同一 pageViewId 补发停留时长 @P1', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()
    const pv = await track.waitForPageView('achievement_market')
    const pageViewId = pv.payload.pageViewId

    await market.requireFirstCard()
    await page.waitForTimeout(3000)

    const closed = track
      .pageViews()
      .filter((v) => v.payload.pageViewId === pageViewId && Number(v.payload.durationMs) > 0)

    expect(closed.length, `未补发停留时长；已捕获 ${track.summary()}`).toBeGreaterThan(0)
    expect(Number(closed[0].payload.durationMs)).toBeGreaterThan(500)
  })

  test('MK-03 点击成果卡片上报 card_click：成果ID/位置/序号 @P0', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()

    await market.requireFirstCard()
    const ev = await track.waitForEvent('card_click')
    const props = ev.payload.properties

    expect(props.outcome_id, 'outcome_id 应为数字ID').toMatch(/^\d+$/)
    expect(props.placement, 'placement 缺失（文档要求标注所在位置）').toBeTruthy()
    expect(props.position, 'position 缺失').toBeGreaterThan(0)
    expect(ev.payload.page_view_id, '事件应关联 page_view_id').toBeTruthy()
  })

  test('MK-04 排序上报 market_sort @P1', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()

    if (!(await market.sortEntry.count())) blocked.notImplemented('列表页无排序入口', '3.7.1 market_sort')

    await market.sortEntry.click()
    const ev = await track.waitForEvent('market_sort')
    expect(ev.payload.properties).toHaveProperty('sort_rule')
  })

  test('MK-05 关键词搜索上报 market_search @P1', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()

    if (!(await market.searchBox.count())) blocked.notImplemented('列表页无搜索框', '3.7.1 market_search')

    await market.searchBox.fill('5G')
    await market.searchBox.press('Enter')
    const ev = await track.waitForEvent('market_search')
    expect(ev.payload.properties.keyword_length, '应上报关键词长度而非明文').toBeGreaterThan(0)
  })

  test('MK-06 条件筛选上报 market_filter @P1', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()

    if (!(await market.filterBar.count())) blocked.notImplemented('列表页无筛选区', '3.7.1 market_filter')

    await market.filterBar.getByText(/能力中台|安全|AI/).first().click()
    const ev = await track.waitForEvent('market_filter')
    expect(ev.payload.properties.action).toBe('select')
  })
})
