import { test, expect } from '../../src/fixtures/ui'
import { useLoggedInPage } from '../../src/fixtures/session'
import { Track } from '../../src/fixtures/analytics'
import { blocked, requireWritePermission } from '../../src/fixtures/status'
import { ActivityDetailPage, MarketPage, OutcomeDetailPage } from '../../src/pages'
import {
  expectIdLike,
  expectOneOf,
  expectPositive,
  expectPresent,
  expectSameValue,
  expectTypeOf
} from '../../src/capabilities'

/**
 * 成果详情 / 活动详情埋点（文档 3.7「成果详情」「成果推广-活动详情」两节）
 * 挂起必须带语义：未实现/范围外、样本缺失、环境阻塞、定位器失效、已知缺陷分开标注。
 */
test.beforeEach(useLoggedInPage())

test.describe('成果详情埋点 @track @181', () => {
  test('DT-01 进入详情页上报 page-view：bizId 与来源入口 @P0', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()
    await market.requireFirstCard()

    const pv = await track.waitForPageView('achievement_detail')
    expectIdLike(pv.payload.bizId, 'bizId')
    expectSameValue(pv.payload.extraInfo.referrer, 'list', '埋点 referrer', '需求约定来源')
    expectSameValue(pv.payload.extraInfo.outcome_id, pv.payload.bizId, '埋点 outcome_id', 'page-view bizId')
  })

  test('DT-02 切换详情 Tab 上报 detail_section_click @P1', async ({ page }) => {
    const track = new Track(page)
    const detail = new OutcomeDetailPage(page)
    await detail.goto()

    const anchor = detail.tab('技术能力')
    if (!(await anchor.count())) blocked.locatorBroken('详情页未命中「技术能力」锚点，需按新 DOM 校准')

    await anchor.click()
    const ev = await track.waitForEvent('detail_section_click')
    expectIdLike(ev.payload.properties.outcome_id, 'outcome_id')
    expectPresent(ev.payload.properties.section_key, 'section_key')
  })

  test('DT-03 收藏 / 取消收藏上报 outcome_favorite_click @P1', async ({ page }) => {
    const track = new Track(page)
    const detail = new OutcomeDetailPage(page)
    await detail.goto()

    const fav = detail.favoriteEntry
    if (!(await fav.count())) blocked.locatorBroken('详情页收藏入口定位未命中，需改定位器')

    await fav.click()
    const ev = await track.waitForEvent('outcome_favorite_click')
    expectOneOf(ev.payload.properties.action, ['favorite', 'cancel'], '收藏动作')
  })

  test('DT-04 「我要应用」上报引入/报价类事件 @P0', async ({ page }) => {
    const track = new Track(page)
    const detail = new OutcomeDetailPage(page)
    await detail.goto()

    await detail.applyButton.click()
    const ev = await track.waitForAny(['outcome_introduce_click', 'outcome_quote_click', 'view_contact'])
    expectIdLike(ev.payload.properties.outcome_id, 'outcome_id')
  })

  test('DT-05 查看联系人上报 view_contact @P1', async ({ page }) => {
    const track = new Track(page)
    const detail = new OutcomeDetailPage(page)
    await detail.goto()

    const entry = detail.contactEntry
    if (!(await entry.count())) blocked.notImplemented('详情页联系人入口未实现', '3.7.1 view_contact')

    await entry.click()
    const ev = await track.waitForEvent('view_contact')
    expectIdLike(ev.payload.properties.outcome_id, 'outcome_id')
    expectPresent(ev.payload.properties.entry_name, 'entry_name')
  })

  test('DT-06 资料下载上报 outcome_download_click @P1', async ({ page }) => {
    const track = new Track(page)
    const detail = new OutcomeDetailPage(page)
    await detail.goto()

    const dl = detail.downloadEntry
    if (!(await dl.count())) blocked.notImplemented('详情页资料下载入口未实现', '3.7.1 outcome_download')

    await dl.click()
    const ev = await track.waitForEvent('outcome_download_click')
    expectIdLike(ev.payload.properties.outcome_id, 'outcome_id')
    expectOneOf(ev.payload.properties.download_type, ['single', 'all'], '下载类型')
  })
})

test.describe('活动详情埋点 @track @181', () => {
  test('AC-01 进入活动详情上报 page-view：bizId 为活动ID @P0', async ({ page }) => {
    const track = new Track(page)
    await new ActivityDetailPage(page).goto()

    const pv = await track.waitForPageView('promotion_detail')
    expectIdLike(pv.payload.bizId, 'bizId')
    expectSameValue(pv.payload.extraInfo.activity_id, pv.payload.bizId, '埋点 activity_id', 'page-view bizId')
  })

  test('AC-02 点赞上报 activity_like_click @P1', async ({ page }) => {
    const track = new Track(page)
    const activity = new ActivityDetailPage(page)
    await activity.goto()

    if (!(await activity.likeEntry.count())) blocked.locatorBroken('活动页点赞入口未命中，可能为纯图标按钮')

    await activity.likeEntry.click()
    const ev = await track.waitForEvent('activity_like_click')
    expectOneOf(ev.payload.properties.action, ['like', 'cancel_like'], '点赞动作')
  })

  test('AC-03 点踩上报 activity_dislike_click @P1', async ({ page }) => {
    const track = new Track(page)
    const activity = new ActivityDetailPage(page)
    await activity.goto()

    if (!(await activity.dislikeEntry.count())) blocked.locatorBroken('活动页点踩入口未命中，可能为纯图标按钮')

    await activity.dislikeEntry.click()
    const ev = await track.waitForEvent('activity_dislike_click')
    expectOneOf(ev.payload.properties.action, ['dislike', 'cancel_dislike'], '点踩动作')
  })

  test('AC-04 「换一批」上报 activity_refresh_click @P1', async ({ page }) => {
    const track = new Track(page)
    const activity = new ActivityDetailPage(page)
    await activity.goto()

    const refresh = activity.refreshButton
    // 按钮由接口数据驱动渲染，先有界等待再计数，避免慢渲染被误判为「无入口」而挂起
    await refresh.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
    if (!(await refresh.count())) blocked.locatorBroken('活动页「换一批」按钮未渲染，先确认入口是否存在')

    // 已知缺陷：按钮存在但点击后未上报 activity_refresh_click（已用探针复现）
    blocked.knownDefect('DEF-002', '点击「换一批」不上报 activity_refresh_click', '2026-12-15')

    await refresh.click()
    const ev = await track.waitForEvent('activity_refresh_click')
    expectIdLike(ev.payload.properties.activity_id, 'activity_id')
  })

  test('AC-05 发表评论上报 comment_submit_click @P1 @write', async ({ page }) => {
    requireWritePermission('需求方口径写操作不放行，评论会真实提交')
    const track = new Track(page)
    const activity = new ActivityDetailPage(page)
    await activity.goto()

    await expect(activity.commentBox, '活动页未渲染评论输入框').toBeVisible()
    await expect(activity.submitComment, '活动页未渲染「发表评论」按钮').toBeVisible()

    await activity.commentBox.fill('埋点自动化验证评论，可删除')
    await activity.submitComment.click()
    const ev = await track.waitForEvent('comment_submit_click')
    expectPositive(ev.payload.properties.comment_length, 'comment_length')
    expectTypeOf(ev.payload.properties.is_anonymous, 'boolean', 'is_anonymous')
    expectTypeOf(ev.payload.properties.has_attachment, 'boolean', 'has_attachment')
  })

  test('AC-06 评论互动上报 comment_interact @P1', async ({ page }) => {
    const track = new Track(page)
    const activity = new ActivityDetailPage(page)
    await activity.goto()

    const entry = activity.commentExpand
    if (!(await entry.count())) blocked.notImplemented('活动页评论展开入口未实现', '3.7.1 comment_interact')

    await entry.click()
    const ev = await track.waitForEvent('comment_interact')
    expectPresent(ev.payload.properties.action, 'action')
    expectIdLike(ev.payload.properties.activity_id, 'activity_id')
  })

  test('AC-07 申报入口上报 apply_entry_click @P0', async ({ page }) => {
    const track = new Track(page)
    const activity = new ActivityDetailPage(page)
    await activity.goto()

    const entry = activity.applyEntry
    if (!(await entry.count())) blocked.notImplemented('活动页申报入口未实现（仅有「我要回复」）', '3.7.1 apply_entry_click')

    await entry.click()
    const ev = await track.waitForEvent('apply_entry_click')
    expectPresent(ev.payload.properties.entry_name, 'entry_name')
  })

  test('AC-08 活动评价上报 activity_feedback_click @P2', async ({ page }) => {
    const track = new Track(page)
    const activity = new ActivityDetailPage(page)
    await activity.goto()

    const entry = activity.feedbackEntry
    if (!(await entry.count())) blocked.notImplemented('活动页评价入口未实现', '3.7.1 activity_feedback')

    await entry.click()
    const ev = await track.waitForEvent('activity_feedback_click')
    expectOneOf(ev.payload.properties.selected_level, ['great', 'improve', 'disappointed'], '评价档位')
  })

  test('AC-09 侧边入口上报 side_entry_click @P2', async ({ page }) => {
    const track = new Track(page)
    const activity = new ActivityDetailPage(page)
    await activity.goto()

    const side = activity.sideTab
    if (!(await side.count())) blocked.notImplemented('活动页无侧边入口，侧边入口定义待产品确认', '3.7.1 side_entry_click')

    // 现状：点击该 Tab 未产生 side_entry_click，归入「无对应入口/未接入」而非缺陷
    blocked.notImplemented('活动页 Tab 点击不上报 side_entry_click，侧边入口定义待产品确认', '3.7.1 side_entry_click')

    await side.click()
    const ev = await track.waitForAny(['side_entry_click', 'home_entry_click'])
    expectPresent(ev.payload.properties.entry_name, 'entry_name')
  })
})
