import { test, expect } from '@playwright/test'
import { injectIdentity } from '../../src/fixtures/identity'
import { Track } from '../../src/fixtures/analytics'

/**
 * 成果集市埋点（文档 3.7 第二章「成果集市」四行）
 * 事件名以文档为准写断言；页面无对应入口时用 test.fixme 挂起，入口补齐后自动转为执行。
 */
test.beforeEach(async ({ page }) => {
  await injectIdentity(page)
})

/** 列表为轮播结构，卡片内容会轮换，按结构取第一个可见卡片 */
async function clickFirstVisibleCard(page: import('@playwright/test').Page) {
  const cards = page.locator('.el-carousel__item, .contentitem').filter({ hasText: '所属组织' })
  const count = await cards.count()
  for (let i = 0; i < count; i++) {
    const item = cards.nth(i)
    if (await item.isVisible().catch(() => false)) {
      await item.scrollIntoViewIfNeeded().catch(() => {})
      await item.click({ force: true, timeout: 5000 })
      return true
    }
  }
  return false
}

test.describe('成果集市埋点 @track', () => {
  test('MK-01 进入列表页上报 page-view：pageKey/路径/会话/角色 @P0', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })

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
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })
    const pv = await track.waitForPageView('achievement_market')
    const pageViewId = pv.payload.pageViewId

    if (!(await clickFirstVisibleCard(page))) test.fixme(true, '列表无可点击成果卡片')
    await page.waitForTimeout(3000)

    const closed = track
      .pageViews()
      .filter((v) => v.payload.pageViewId === pageViewId && Number(v.payload.durationMs) > 0)

    expect(closed.length, `未补发停留时长；已捕获 ${track.summary()}`).toBeGreaterThan(0)
    expect(Number(closed[0].payload.durationMs)).toBeGreaterThan(500)
  })

  test('MK-03 点击成果卡片上报 card_click：成果ID/位置/序号 @P0', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })

    if (!(await clickFirstVisibleCard(page))) test.fixme(true, '列表无可点击成果卡片')
    const ev = await track.waitForEvent('card_click')
    const props = ev.payload.properties

    expect(props.outcome_id, 'outcome_id 应为数字ID').toMatch(/^\d+$/)
    expect(props.placement, 'placement 缺失（文档要求标注所在位置）').toBeTruthy()
    expect(props.position, 'position 缺失').toBeGreaterThan(0)
    expect(ev.payload.page_view_id, '事件应关联 page_view_id').toBeTruthy()
  })

  test('MK-04 排序上报 market_sort @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })

    const entry = page
      .locator('[class*="sort"], [class*="Sort"], [class*="order"]')
      .filter({ hasText: /最新|评分|收藏|相关度|最热/ })
      .first()

    if (!(await entry.count())) test.fixme(true, '列表页无排序入口，文档 3.7 要求 market_sort')

    await entry.click()
    const ev = await track.waitForEvent('market_sort')
    expect(ev.payload.properties).toHaveProperty('sort_rule')
  })

  test('MK-05 关键词搜索上报 market_search @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })

    const box = page.locator('input[placeholder*="搜索"], input[placeholder*="请输入成果"]').first()
    if (!(await box.count())) test.fixme(true, '列表页无搜索框，文档 3.7 要求 market_search')

    await box.fill('5G')
    await box.press('Enter')
    const ev = await track.waitForEvent('market_search')
    expect(ev.payload.properties.keyword_length, '应上报关键词长度而非明文').toBeGreaterThan(0)
  })

  test('MK-06 条件筛选上报 market_filter @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })

    const filterBar = page.locator('[class*="filter"], [class*="Filter"]').first()
    if (!(await filterBar.count())) test.fixme(true, '列表页无筛选区，文档 3.7 要求 market_filter')

    await filterBar.getByText(/能力中台|安全|AI/).first().click()
    const ev = await track.waitForEvent('market_filter')
    expect(ev.payload.properties.action).toBe('select')
  })
})
