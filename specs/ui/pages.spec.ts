import { test, expect } from '../../src/fixtures/api'
import { shot, saveBody } from './evidence'
import { AiAssistantPage, MarketPage, PromotionPage } from '../../src/pages'

/**
 * 界面层用例：验证三页面可打开、关键元素可见、页面数据与接口/数据库一致、加载过程无异常接口
 * 登录态：前端 token 存于 sessionStorage（good-storage），通过 addInitScript 注入
 */
const TOKEN = process.env.TOKEN || ''

test.beforeEach(async ({ page }) => {
  await page.addInitScript((t) => {
    try {
      sessionStorage.setItem('token', t)
    } catch {
      /* ignore */
    }
  }, TOKEN)
})

function watchPage(page: import('@playwright/test').Page) {
  const bad: string[] = []
  const errs: string[] = []
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 400) bad.push(`${r.status()} ${r.url()}`)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text().slice(0, 200))
  })
  return { bad, errs }
}

test.describe('三页面界面 @ui @181', () => {
  test('UI-01 AI助手首页：入口与三张能力卡 @P0', async ({ page, api }) => {
    const { bad, errs } = watchPage(page)
    const ai = new AiAssistantPage(page)

    await ai.goto()
    await shot(page, 'UI-01', 1, '打开AI助手')
    await expect(page).toHaveTitle(/AI助手/)

    await expect(ai.composer).toBeVisible()
    await ai.expectCards(['成果查重', '智能数据分析', '图像生成'])
    await expect(ai.sendButton).toBeVisible()

    const caps = await api.capabilities.list()
    expect(caps.body.code, '能力列表接口应成功').toBe(0)
    expect(Array.isArray(caps.body.data) || typeof caps.body.data === 'object').toBeTruthy()

    await shot(page, 'UI-01', 2, '能力卡与输入区')
    await saveBody(page, 'UI-01', 'AI助手-页面文本')
    expect(bad, `存在失败接口:\n${bad.join('\n')}`).toHaveLength(0)
    expect(errs, `存在控制台错误:\n${errs.join('\n')}`).toHaveLength(0)
  })

  test('UI-02 成果集市：上架数与接口、库三方一致 @P0', async ({ page, api, db }) => {
    const { bad, errs } = watchPage(page)
    const market = new MarketPage(page)

    await market.goto()
    await shot(page, 'UI-02', 1, '打开成果集市')
    await expect(page).toHaveTitle(/成果集市/)

    const uiNum = await market.publishedCount()
    const apiRes = await api.homepage.queryNumber()
    expect(apiRes.body.code).toBe(0)

    const dbNum = Number(
      await db.scalar(`SELECT COUNT(*) FROM sys_outcome WHERE status = 'online' AND del_flag = 0`)
    )

    expect(uiNum, '页面未取到「成果上架数」').toBeGreaterThan(0)
    expect(uiNum, '页面与接口不一致').toBe(Number(apiRes.body.data?.outcomePublishNumber))
    expect(uiNum, '页面与数据库不一致').toBe(dbNum)

    const text = await market.pageText()
    expect(text, '集市未渲染成果卡片').toContain('所属组织')
    await shot(page, 'UI-02', 2, '统计区与成果卡片')
    await saveBody(page, 'UI-02', '集市-页面文本')
    expect(bad, `存在失败接口:\n${bad.join('\n')}`).toHaveLength(0)
    expect(errs, `存在控制台错误:\n${errs.join('\n')}`).toHaveLength(0)
  })

  test('UI-03 成果推广：活动列表与统计区 @P0', async ({ page }) => {
    const { bad, errs } = watchPage(page)
    const promotion = new PromotionPage(page)

    await promotion.goto()
    await shot(page, 'UI-03', 1, '打开成果推广')
    await expect(page).toHaveTitle(/成果推广/)

    const text = await promotion.pageText()
    expect(text, '推广页缺少统计区').toMatch(/活动宣传数/)
    expect(text, '推广页缺少浏览量统计').toMatch(/总浏览量/)
    expect(await promotion.activityCount(), '推广页未渲染任何活动').toBeGreaterThan(0)

    await shot(page, 'UI-03', 2, '活动列表')
    await saveBody(page, 'UI-03', '推广-页面文本')
    expect(bad, `存在失败接口:\n${bad.join('\n')}`).toHaveLength(0)
    expect(errs, `存在控制台错误:\n${errs.join('\n')}`).toHaveLength(0)
  })
})
