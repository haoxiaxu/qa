import { test, expect } from '@playwright/test'
import { injectIdentity } from '../../src/fixtures/identity'
import { Track } from '../../src/fixtures/analytics'
import { gotoApp } from '../../src/fixtures/nav'
import { requireFirstCard } from '../../src/fixtures/market'
import { blocked } from '../../src/fixtures/status'
import { FIXTURES } from '../../src/fixtures/samples'

/**
 * 成果详情 / 活动详情埋点（文档 3.7「成果详情」「成果推广-活动详情」两节）
 * 挂起必须带语义：未实现/范围外、样本缺失、环境阻塞、定位器失效、已知缺陷分开标注。
 */
test.beforeEach(async ({ page }) => {
  await injectIdentity(page)
})

test.describe('成果详情埋点 @track', () => {
  test('DT-01 进入详情页上报 page-view：bizId 与来源入口 @P0', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, '/achievementfair')
    await requireFirstCard(page)

    const pv = await track.waitForPageView('achievement_detail')
    expect(pv.payload.bizId, 'bizId 应为成果ID').toMatch(/^\d+$/)
    expect(pv.payload.extraInfo.referrer, '来源应为列表').toBe('list')
    expect(pv.payload.extraInfo.outcome_id).toBe(pv.payload.bizId)
  })

  test('DT-02 切换详情 Tab 上报 detail_section_click @P1', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.outcomeDetailPath)

    const anchor = page.getByText('技术能力', { exact: true }).first()
    if (!(await anchor.count())) blocked.locatorBroken('详情页未命中「技术能力」锚点，需按新 DOM 校准')

    await anchor.click()
    const ev = await track.waitForEvent('detail_section_click')
    expect(ev.payload.properties.outcome_id).toMatch(/^\d+$/)
    expect(ev.payload.properties.section_key, 'section_key 缺失').toBeTruthy()
  })

  test('DT-03 收藏 / 取消收藏上报 outcome_favorite_click @P1', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.outcomeDetailPath)

    const fav = page
      .locator('[class*="collect"], [class*="Collect"], [class*="favorite"], [class*="Favorite"]')
      .first()
    const favText = page.getByText(/收藏/).first()
    if (!(await fav.count()) && !(await favText.count())) blocked.locatorBroken('详情页收藏入口定位未命中，需改定位器')

    const target = (await fav.count()) ? fav : favText
    await target.click()
    const ev = await track.waitForEvent('outcome_favorite_click')
    expect(['favorite', 'cancel']).toContain(ev.payload.properties.action)
  })

  test('DT-04 「我要应用」上报引入/报价类事件 @P0', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.outcomeDetailPath)

    const btn = page.getByRole('button', { name: '我要应用' })
    await expect(btn, '详情页未渲染「我要应用」入口').toBeVisible()

    await btn.click()
    const ev = await track.waitForAny(['outcome_introduce_click', 'outcome_quote_click', 'view_contact'])
    expect(ev.payload.properties.outcome_id, '应带成果ID').toMatch(/^\d+$/)
  })

  test('DT-05 查看联系人上报 view_contact @P1', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.outcomeDetailPath)

    const entry = page.getByText(/联系人|联系方式|查看联系人/).first()
    if (!(await entry.count())) blocked.notImplemented('详情页联系人入口未实现', '3.7.1 view_contact')

    await entry.click()
    const ev = await track.waitForEvent('view_contact')
    expect(ev.payload.properties.outcome_id).toMatch(/^\d+$/)
    expect(ev.payload.properties.entry_name, 'entry_name 缺失').toBeTruthy()
  })

  test('DT-06 资料下载上报 outcome_download_click @P1', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.outcomeDetailPath)

    const dl = page.getByText(/^下载|资料下载|附件下载/).first()
    if (!(await dl.count())) blocked.notImplemented('详情页资料下载入口未实现', '3.7.1 outcome_download')

    await dl.click()
    const ev = await track.waitForEvent('outcome_download_click')
    expect(ev.payload.properties.outcome_id).toMatch(/^\d+$/)
    expect(['single', 'all']).toContain(ev.payload.properties.download_type)
  })
})

test.describe('活动详情埋点 @track', () => {
  test('AC-01 进入活动详情上报 page-view：bizId 为活动ID @P0', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.activityDetailPath)

    const pv = await track.waitForPageView('promotion_detail')
    expect(pv.payload.bizId, 'bizId 应为活动ID').toMatch(/^\d+$/)
    expect(pv.payload.extraInfo.activity_id, '应带 activity_id').toBe(pv.payload.bizId)
  })

  test('AC-02 点赞上报 activity_like_click @P1', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.activityDetailPath)

    const like = page.getByText(/^点赞/).first()
    if (!(await like.count())) blocked.locatorBroken('活动页点赞入口未命中，可能为纯图标按钮')

    await like.click()
    const ev = await track.waitForEvent('activity_like_click')
    expect(['like', 'cancel_like']).toContain(ev.payload.properties.action)
  })

  test('AC-03 点踩上报 activity_dislike_click @P1', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.activityDetailPath)

    const dislike = page.getByText(/^点踩/).first()
    if (!(await dislike.count())) blocked.locatorBroken('活动页点踩入口未命中，可能为纯图标按钮')

    await dislike.click()
    const ev = await track.waitForEvent('activity_dislike_click')
    expect(['dislike', 'cancel_dislike']).toContain(ev.payload.properties.action)
  })

  test('AC-04 「换一批」上报 activity_refresh_click @P1', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.activityDetailPath)

    const refresh = page.locator('.refresh-btn').first()
    // 按钮由接口数据驱动渲染，先有界等待再计数，避免慢渲染被误判为「无入口」而挂起
    await refresh.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
    if (!(await refresh.count())) blocked.locatorBroken('活动页「换一批」按钮未渲染，先确认入口是否存在')

    // 已知缺陷：按钮存在但点击后未上报 activity_refresh_click（已用探针复现）
    blocked.knownDefect('DEF-002', '点击「换一批」不上报 activity_refresh_click', '2026-12-15')

    await refresh.click()
    const ev = await track.waitForEvent('activity_refresh_click')
    expect(ev.payload.properties.activity_id, '应带活动ID').toMatch(/^\d+$/)
  })

  test('AC-05 发表评论上报 comment_submit_click @P1 @write', async ({ page }) => {
    test.skip(process.env.ALLOW_WRITE !== '1', '写操作未授权：需求方口径写操作不放行，置 ALLOW_WRITE=1 才执行')
    const track = new Track(page)
    await gotoApp(page, FIXTURES.activityDetailPath)

    const box = page.locator('textarea').filter({ hasNotText: '尊敬的用户' }).first()
    const submit = page.getByRole('button', { name: '发表评论' })
    await expect(box, '活动页未渲染评论输入框').toBeVisible()
    await expect(submit, '活动页未渲染「发表评论」按钮').toBeVisible()

    await box.fill('埋点自动化验证评论，可删除')
    await submit.click()
    const ev = await track.waitForEvent('comment_submit_click')
    expect(ev.payload.properties.comment_length).toBeGreaterThan(0)
    expect(typeof ev.payload.properties.is_anonymous).toBe('boolean')
    expect(typeof ev.payload.properties.has_attachment).toBe('boolean')
  })

  test('AC-06 评论互动上报 comment_interact @P1', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.activityDetailPath)

    const entry = page.getByText(/展开更多|查看更多评论|查看全部/).first()
    if (!(await entry.count())) blocked.notImplemented('活动页评论展开入口未实现', '3.7.1 comment_interact')

    await entry.click()
    const ev = await track.waitForEvent('comment_interact')
    expect(ev.payload.properties.action).toBeTruthy()
    expect(ev.payload.properties.activity_id).toMatch(/^\d+$/)
  })

  test('AC-07 申报入口上报 apply_entry_click @P0', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.activityDetailPath)

    const entry = page.getByText(/^我要申报|申报入口$/).first()
    if (!(await entry.count())) blocked.notImplemented('活动页申报入口未实现（仅有「我要回复」）', '3.7.1 apply_entry_click')

    await entry.click()
    const ev = await track.waitForEvent('apply_entry_click')
    expect(ev.payload.properties.entry_name, 'entry_name 缺失').toBeTruthy()
  })

  test('AC-08 活动评价上报 activity_feedback_click @P2', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.activityDetailPath)

    const entry = page.getByText(/活动评价|评价活动/).first()
    if (!(await entry.count())) blocked.notImplemented('活动页评价入口未实现', '3.7.1 activity_feedback')

    await entry.click()
    const ev = await track.waitForEvent('activity_feedback_click')
    expect(['great', 'improve', 'disappointed']).toContain(ev.payload.properties.selected_level)
  })

  test('AC-09 侧边入口上报 side_entry_click @P2', async ({ page }) => {
    const track = new Track(page)
    await gotoApp(page, FIXTURES.activityDetailPath)

    const side = page.locator('.el-tabs__item').filter({ hasText: /AI助手|投稿|反馈/ }).first()
    if (!(await side.count())) blocked.notImplemented('活动页无侧边入口，侧边入口定义待产品确认', '3.7.1 side_entry_click')

    // 现状：点击该 Tab 未产生 side_entry_click，归入「无对应入口/未接入」而非缺陷
    blocked.notImplemented('活动页 Tab 点击不上报 side_entry_click，侧边入口定义待产品确认', '3.7.1 side_entry_click')

    await side.click()
    const ev = await track.waitForAny(['side_entry_click', 'home_entry_click'])
    expect(ev.payload.properties.entry_name, 'entry_name 缺失').toBeTruthy()
  })
})
