import { test } from '../../src/fixtures/ui'
import { useLoggedInPage } from '../../src/fixtures/session'
import { Track } from '../../src/fixtures/analytics'
import { blocked } from '../../src/fixtures/status'
import { MarketPage } from '../../src/pages'
import {
  expectAtLeast,
  expectFieldsDefined,
  expectIdLike,
  expectPositive,
  expectPresent,
  expectSameValue,
  expectTruthy
} from '../../src/capabilities'

/**
 * 成果集市埋点（文档 3.7 第二章「成果集市」四行）
 * 事件名以文档为准写断言；页面无对应入口时按 blocked 的语义标注（未实现/定位失效/样本缺失）。
 */
test.beforeEach(useLoggedInPage())

test.describe('成果集市埋点 @track @181', () => {
  test('MK-01 进入列表页上报 page-view：pageKey/路径/会话/角色 @P0', async ({ page }) => {
    const track = new Track(page)
    await new MarketPage(page).goto()

    const pv = await track.waitForPageView('achievement_market')
    const extra = pv.payload.extraInfo

    expectSameValue(extra.page_path, '/achievementfair', '埋点 page_path', '列表页约定路径')
    expectPresent(extra.session_id, 'session_id')
    expectSameValue(pv.payload.platform, 'web', '埋点 platform', '需求约定端')
    expectPresent(pv.payload.enteredAt, 'enteredAt')
    expectTruthy(Array.isArray(extra.user_role), 'user_role 应为数组')
  })

  test('MK-02 离开列表页时同一 pageViewId 补发停留时长 @P1', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()
    const pv = await track.waitForPageView('achievement_market')
    const pageViewId = pv.payload.pageViewId

    await market.requireFirstCard()
    await track.waitForPageViewClose(pageViewId)

    const closed = track
      .pageViews()
      .filter((v) => v.payload.pageViewId === pageViewId && Number(v.payload.durationMs) > 0)

    expectPositive(closed.length, `未补发停留时长；已捕获 ${track.summary()} 条`)
    expectAtLeast(Number(closed[0].payload.durationMs), 500, '停留时长(ms)')
  })

  test('MK-03 点击成果卡片上报 card_click：成果ID/位置/序号 @P0', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()

    await market.requireFirstCard()
    const ev = await track.waitForEvent('card_click')
    const props = ev.payload.properties

    expectIdLike(props.outcome_id, 'outcome_id')
    expectPresent(props.placement, 'placement（文档要求标注所在位置）')
    expectPositive(props.position, 'position')
    expectPresent(ev.payload.page_view_id, 'page_view_id')
  })

  test('MK-04 排序上报 market_sort @P1', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()

    if (!(await market.sortEntry.count())) blocked.notImplemented('列表页无排序入口', '3.7.1 market_sort')

    await market.sortEntry.click()
    const ev = await track.waitForEvent('market_sort')
    expectFieldsDefined(ev.payload.properties, ['sort_rule'], 'market_sort 埋点属性')
  })

  test('MK-05 关键词搜索上报 market_search @P1', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()

    if (!(await market.searchBox.count())) blocked.notImplemented('列表页无搜索框', '3.7.1 market_search')

    await market.searchBox.fill('5G')
    await market.searchBox.press('Enter')
    const ev = await track.waitForEvent('market_search')
    expectPositive(ev.payload.properties.keyword_length, 'keyword_length（应上报长度而非明文）')
  })

  test('MK-06 条件筛选上报 market_filter @P1', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()

    if (!(await market.filterBar.count())) blocked.notImplemented('列表页无筛选区', '3.7.1 market_filter')

    await market.selectFilterByTag(/能力中台|安全|AI/)
    const ev = await track.waitForEvent('market_filter')
    expectSameValue(ev.payload.properties.action, 'select', '埋点 action', '需求约定筛选动作')
  })
})
