import { test, expect, type Page } from '@playwright/test'
import { injectIdentity } from '../../src/fixtures/identity'
import { FIXTURES } from '../../src/fixtures/samples'
import { PromotionPage } from '../../src/pages'
import { shot, saveBody } from './evidence'

/**
 * 成果推广界面层（B 层）守护用例 @r180
 *
 * 口径说明：1.8.0 需求正文（需求正文-1.8.0.txt）全文检索「推广 / 活动 / 转化清单」零命中，
 * 「成果推广」仅作为导航入口出现，因此本节不套用需求条款，只做**守护级**校验：
 * 页面可达、列表与搜索可用、活动详情主体渲染、关联成果可见、列表接口正常。
 * 旧口径里的「活动详情 8 个 tab（活动信息/成果/企业/转化）」在 1.8.1 环境实测不存在
 * （详情页是活动正文 + 评论流 + 关联成果卡片），已按实测改写，不再作为失败依据。
 */

async function watchList(page: Page) {
  const hits: { url: string; status: number }[] = []
  page.on('response', (r) => {
    if (r.request().method() !== 'GET' && r.request().method() !== 'POST') return
    if (!/\/api\//.test(r.url())) return
    if (!/activity|promotion|record|program/i.test(r.url())) return
    hits.push({ url: r.url(), status: r.status() })
  })
  return hits
}

test.beforeEach(async ({ page }) => {
  await injectIdentity(page)
})

test.describe('成果推广 守护 @r180 @r180ui', () => {
  test('PRM-01 成果推广页可达，活动列表与统计区渲染 @P1', async ({ page }) => {
    const promotion = new PromotionPage(page)
    const hits = await watchList(page)
    await promotion.goto()

    await expect(page).toHaveTitle(/成果推广/)
    const text = await promotion.pageText()
    expect(text, '推广页缺统计区').toMatch(/活动宣传数/)
    expect(text, '推广页缺浏览量统计').toMatch(/总浏览量/)
    expect(await promotion.activityCount(), '推广页未渲染任何「进入活动」入口').toBeGreaterThan(0)
    expect(hits.length, '打开推广页未观察到活动列表接口').toBeGreaterThan(0)
    await shot(page, 'PRM-01', 1, '推广页')
    await saveBody(page, 'PRM-01', '推广页文本')
  })

  test('PRM-02 列表搜索与重置可用 @P2', async ({ page }) => {
    const promotion = new PromotionPage(page)
    await promotion.goto()

    const searchBox = page.getByPlaceholder('请输入标题等关键词进行检索')
    await expect(searchBox, '推广页缺关键词搜索框').toBeVisible()
    const resetBtn = page.locator('button', { hasText: /重\s*置/ }).first()
    await expect(resetBtn, '推广页缺【重置】').toBeVisible()

    const before = await promotion.activityCount()
    await searchBox.fill('测试')
    await searchBox.press('Enter')
    await page.waitForTimeout(1_500)
    expect(await promotion.activityCount(), '搜索后列表未刷新').toBeGreaterThan(0)

    await resetBtn.click()
    await page.waitForTimeout(1_200)
    expect(await promotion.activityCount(), '重置后列表未恢复').toBeGreaterThanOrEqual(Math.min(before, 1))
    await shot(page, 'PRM-02', 1, '搜索结果')
  })

  test('PRM-03 活动详情可打开，正文与关联成果渲染 @P1', async ({ page }) => {
    const hits = await watchList(page)
    await page.goto(FIXTURES.activityDetailPath, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('body'), '活动详情页未渲染').toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(2_000)

    await expect(page).toHaveTitle(/成果推广详情/)
    const text = await page.locator('body').innerText()
    expect(text, '详情页缺活动正文（发布时间/期次/发布部门）').toMatch(/发布时间|期次|发布部门/)
    expect(text, '详情页缺互动区').toMatch(/用户回复|发表评论|我要回复/)
    expect(hits.length, '活动详情页未观察到详情接口').toBeGreaterThan(0)
    await shot(page, 'PRM-03', 1, '活动详情')
    await saveBody(page, 'PRM-03', '活动详情文本')
  })

  test('PRM-04 活动详情关联成果可见 @P2', async ({ page }) => {
    await page.goto(FIXTURES.activityDetailPath, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2_500)

    // 详情页卡片结构（实测 2026-11-30）：.prompt-item > .card-container > .content-container > .title
    const card = page.locator('.prompt-item .title').filter({ hasText: FIXTURES.marketCardTitle }).first()
    await expect(card, `活动详情未渲染关联成果「${FIXTURES.marketCardTitle}」`).toBeVisible({ timeout: 15_000 })

    const before = page.url()
    await card.scrollIntoViewIfNeeded()
    await page.locator('.prompt-item .card-container').filter({ hasText: FIXTURES.marketCardTitle }).first().click({ force: true })
    await page.waitForTimeout(1_000)

    test.info().annotations.push({
      type: '交互观测',
      description: page.url() === before ? '关联成果卡片点击后未跳转（当前为展示态）' : `点击后跳转至 ${page.url()}`
    })
    await shot(page, 'PRM-04', 1, '关联成果卡片')
  })

  test('PRM-05 活动列表接口返回成功 @P2', async ({ page }) => {
    const hits = await watchList(page)
    const promotion = new PromotionPage(page)
    await promotion.goto()
    await page.waitForTimeout(1_500)

    const ok = hits.filter((h) => h.status >= 200 && h.status < 300)
    expect(ok.length, `活动列表无成功接口响应，实际：${hits.map((h) => `${h.status} ${h.url}`).join(' | ')}`).toBeGreaterThan(0)
    test.info().annotations.push({
      type: '接口观测',
      description: ok.map((h) => `${h.status} ${h.url.replace(/^http:\/\/[^/]+/, '')}`).slice(0, 5).join(' ; ')
    })
  })
})
