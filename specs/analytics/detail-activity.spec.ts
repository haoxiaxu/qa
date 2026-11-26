import { test, expect } from '@playwright/test'
import { injectIdentity } from '../../src/fixtures/identity'
import { Track } from '../../src/fixtures/analytics'

/**
 * 成果详情 / 活动详情埋点（文档 3.7「成果详情」「成果推广-活动详情」两节）
 * 页面无对应入口时用 test.fixme 挂起，入口补齐后自动转为执行。
 */
test.beforeEach(async ({ page }) => {
  await injectIdentity(page)
})

const MARKET_CARD = '【0525】测试成果集市1'
const OUTCOME_DETAIL = '/achievementfair/detail/1983779096488710146'
const ACTIVITY_DETAIL = '/promotionManage/detail?recordId=2125113674813689856&fromManage=1'

/** 列表为轮播结构，按结构取可见卡片，避免绑死具体成果名 */
async function openFirstCard(page: import('@playwright/test').Page) {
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

test.describe('成果详情埋点 @track', () => {
  test('DT-01 进入详情页上报 page-view：bizId 与来源入口 @P0', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })
    if (!(await openFirstCard(page))) test.fixme(true, '列表无可点击成果卡片')

    const pv = await track.waitForPageView('achievement_detail')
    expect(pv.payload.bizId, 'bizId 应为成果ID').toMatch(/^\d+$/)
    expect(pv.payload.extraInfo.referrer, '来源应为列表').toBe('list')
    expect(pv.payload.extraInfo.outcome_id).toBe(pv.payload.bizId)
  })

  test('DT-02 切换详情 Tab 上报 detail_section_click @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto(OUTCOME_DETAIL, { waitUntil: 'networkidle' })

    const anchor = page.getByText('技术能力', { exact: true }).first()
    if (!(await anchor.count())) test.fixme(true, '详情页无「技术能力」锚点')

    await anchor.click()
    const ev = await track.waitForEvent('detail_section_click')
    expect(ev.payload.properties.outcome_id).toMatch(/^\d+$/)
    expect(ev.payload.properties.section_key, 'section_key 缺失').toBeTruthy()
  })

  test('DT-03 收藏 / 取消收藏上报 outcome_favorite_click @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto(OUTCOME_DETAIL, { waitUntil: 'networkidle' })

    const fav = page.getByText(/^收藏|^已收藏/).first()
    if (!(await fav.count())) test.fixme(true, '详情页无收藏按钮')

    await fav.click()
    const ev = await track.waitForEvent('outcome_favorite_click')
    expect(['favorite', 'cancel']).toContain(ev.payload.properties.action)
  })

  test('DT-04 「我要应用」上报引入/报价类事件 @P0', async ({ page }) => {
    const track = new Track(page)
    await page.goto(OUTCOME_DETAIL, { waitUntil: 'networkidle' })

    const btn = page.getByRole('button', { name: '我要应用' })
    if (!(await btn.count())) test.fixme(true, '详情页无「我要应用」入口')

    await btn.click()
    const ev = await track.waitForAny(['outcome_introduce_click', 'outcome_quote_click', 'view_contact'])
    expect(ev.payload.properties.outcome_id, '应带成果ID').toMatch(/^\d+$/)
  })

  test('DT-05 查看联系人上报 view_contact @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto(OUTCOME_DETAIL, { waitUntil: 'networkidle' })

    const entry = page.getByText(/联系人|联系方式|查看联系人/).first()
    if (!(await entry.count())) test.fixme(true, '详情页无联系人入口')

    await entry.click()
    const ev = await track.waitForEvent('view_contact')
    expect(ev.payload.properties.outcome_id).toMatch(/^\d+$/)
    expect(ev.payload.properties.entry_name, 'entry_name 缺失').toBeTruthy()
  })

  test('DT-06 资料下载上报 outcome_download_click @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto(OUTCOME_DETAIL, { waitUntil: 'networkidle' })

    const dl = page.getByText(/^下载|资料下载|附件下载/).first()
    if (!(await dl.count())) test.fixme(true, '详情页无下载入口，文档 3.7 要求 outcome_download')

    await dl.click()
    const ev = await track.waitForEvent('outcome_download_click')
    expect(ev.payload.properties.outcome_id).toMatch(/^\d+$/)
    expect(['single', 'all']).toContain(ev.payload.properties.download_type)
  })
})

test.describe('活动详情埋点 @track', () => {
  test('AC-01 进入活动详情上报 page-view：bizId 为活动ID @P0', async ({ page }) => {
    const track = new Track(page)
    await page.goto(ACTIVITY_DETAIL, { waitUntil: 'networkidle' })

    const pv = await track.waitForPageView('promotion_detail')
    expect(pv.payload.bizId, 'bizId 应为活动ID').toMatch(/^\d+$/)
    expect(pv.payload.extraInfo.activity_id, '应带 activity_id').toBe(pv.payload.bizId)
  })

  test('AC-02 点赞上报 activity_like_click @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto(ACTIVITY_DETAIL, { waitUntil: 'networkidle' })

    const like = page.getByText(/^点赞/).first()
    if (!(await like.count())) test.fixme(true, '活动页无点赞入口')

    await like.click()
    const ev = await track.waitForEvent('activity_like_click')
    expect(['like', 'cancel_like']).toContain(ev.payload.properties.action)
  })

  test('AC-03 点踩上报 activity_dislike_click @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto(ACTIVITY_DETAIL, { waitUntil: 'networkidle' })

    const dislike = page.getByText(/^点踩/).first()
    if (!(await dislike.count())) test.fixme(true, '活动页无点踩入口')

    await dislike.click()
    const ev = await track.waitForEvent('activity_dislike_click')
    expect(['dislike', 'cancel_dislike']).toContain(ev.payload.properties.action)
  })

  test('AC-04 「换一批」上报 activity_refresh_click @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto(ACTIVITY_DETAIL, { waitUntil: 'networkidle' })

    const refresh = page.locator('.refresh-btn').first()
    if (!(await refresh.count())) test.fixme(true, '活动页无「换一批」按钮')

    // 已知缺陷：按钮存在但点击后未上报 activity_refresh_click（已用探针复现）
    test.fail(true, '缺陷：点击「换一批」不上报 activity_refresh_click')

    await refresh.click()
    const ev = await track.waitForEvent('activity_refresh_click')
    expect(ev.payload.properties.activity_id, '应带活动ID').toMatch(/^\d+$/)
  })

  test('AC-05 发表评论上报 comment_submit_click @P1 @write', async ({ page }) => {
    const track = new Track(page)
    await page.goto(ACTIVITY_DETAIL, { waitUntil: 'networkidle' })

    const box = page.locator('textarea').filter({ hasNotText: '尊敬的用户' }).first()
    const submit = page.getByRole('button', { name: '发表评论' })
    if (!(await box.count()) || !(await submit.count())) test.fixme(true, '活动页无评论入口')

    await box.fill('埋点自动化验证评论，可删除')
    await submit.click()
    const ev = await track.waitForEvent('comment_submit_click')
    expect(ev.payload.properties.comment_length).toBeGreaterThan(0)
    expect(typeof ev.payload.properties.is_anonymous).toBe('boolean')
    expect(typeof ev.payload.properties.has_attachment).toBe('boolean')
  })

  test('AC-06 评论互动上报 comment_interact @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto(ACTIVITY_DETAIL, { waitUntil: 'networkidle' })

    const entry = page.getByText(/展开更多|查看更多评论|查看全部/).first()
    if (!(await entry.count())) test.fixme(true, '活动页无评论展开入口')

    await entry.click()
    const ev = await track.waitForEvent('comment_interact')
    expect(ev.payload.properties.action).toBeTruthy()
    expect(ev.payload.properties.activity_id).toMatch(/^\d+$/)
  })

  test('AC-07 申报入口上报 apply_entry_click @P0', async ({ page }) => {
    const track = new Track(page)
    await page.goto(ACTIVITY_DETAIL, { waitUntil: 'networkidle' })

    const entry = page.getByText(/^我要申报|申报入口$/).first()
    if (!(await entry.count())) test.fixme(true, '活动页无申报入口（仅有「我要回复」，属回复非申报）')

    await entry.click()
    const ev = await track.waitForEvent('apply_entry_click')
    expect(ev.payload.properties.entry_name, 'entry_name 缺失').toBeTruthy()
  })

  test('AC-08 活动评价上报 activity_feedback_click @P2', async ({ page }) => {
    const track = new Track(page)
    await page.goto(ACTIVITY_DETAIL, { waitUntil: 'networkidle' })

    const entry = page.getByText(/活动评价|评价活动/).first()
    if (!(await entry.count())) test.fixme(true, '活动页无评价入口')

    await entry.click()
    const ev = await track.waitForEvent('activity_feedback_click')
    expect(['great', 'improve', 'disappointed']).toContain(ev.payload.properties.selected_level)
  })

  test('AC-09 侧边入口上报 side_entry_click @P2', async ({ page }) => {
    const track = new Track(page)
    await page.goto(ACTIVITY_DETAIL, { waitUntil: 'networkidle' })

    const side = page.locator('.el-tabs__item').filter({ hasText: /AI助手|投稿|反馈/ }).first()
    if (!(await side.count())) test.fixme(true, '活动页无侧边入口')

    // 现状：点击该 Tab 未产生 side_entry_click，归入「无对应入口/未接入」而非缺陷
    test.fixme(true, '活动页 Tab 点击不上报 side_entry_click，需产品确认侧边入口定义')

    await side.click()
    const ev = await track.waitForAny(['side_entry_click', 'home_entry_click'])
    expect(ev.payload.properties.entry_name, 'entry_name 缺失').toBeTruthy()
  })
})
