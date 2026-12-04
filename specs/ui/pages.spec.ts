import { test, expect } from '../../src/fixtures/ui'
import { useLoggedInPage } from '../../src/fixtures/session'
import { shot, saveBody } from './evidence'
import { AiAssistantPage, MarketPage, PromotionPage } from '../../src/pages'
import {
  expectApiOk,
  expectMatch,
  expectNoPageErrors,
  expectPositive,
  expectSameValue,
  expectTruthy
} from '../../src/capabilities'

/**
 * 界面层用例：验证三页面可打开、关键元素可见、页面数据与接口/数据库一致、加载过程无异常接口
 * 登录态：前端 token 存于 sessionStorage（good-storage），统一由 session.ts 注入
 * （原实现只注 token 缺 userInfo，会让埋点链路静默不上报，已收敛）
 */
test.beforeEach(useLoggedInPage())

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
    expectApiOk(caps, '能力列表接口')
    expectTruthy(
      Array.isArray(caps.body.data) || typeof caps.body.data === 'object',
      `能力列表 data 应为数组或对象，实际 ${typeof caps.body.data}`
    )

    await shot(page, 'UI-01', 2, '能力卡与输入区')
    await saveBody(page, 'UI-01', 'AI助手-页面文本')
    expectNoPageErrors(bad, errs, 'AI助手首页')
  })

  test('UI-02 成果集市：上架数与接口、库三方一致 @P0', async ({ page, api, db }) => {
    const { bad, errs } = watchPage(page)
    const market = new MarketPage(page)

    await market.goto()
    await shot(page, 'UI-02', 1, '打开成果集市')
    await expect(page).toHaveTitle(/成果集市/)

    const uiNum = await market.publishedCount()
    const apiRes = await api.homepage.queryNumber()
    expectApiOk(apiRes, '首页统计接口')

    const dbNum = Number(
      await db.scalar(`SELECT COUNT(*) FROM sys_outcome WHERE status = 'online' AND del_flag = 0`)
    )

    expectPositive(uiNum, '页面「成果上架数」')
    expectSameValue(uiNum, Number(apiRes.body.data?.outcomePublishNumber), '页面成果上架数', '接口成果上架数')
    expectSameValue(uiNum, dbNum, '页面成果上架数', '数据库成果上架数')

    const text = await market.pageText()
    expectMatch(text, /所属组织/, '集市页面文本')
    await shot(page, 'UI-02', 2, '统计区与成果卡片')
    await saveBody(page, 'UI-02', '集市-页面文本')
    expectNoPageErrors(bad, errs, '成果集市')
  })

  test('UI-03 成果推广：活动列表与统计区 @P0', async ({ page }) => {
    const { bad, errs } = watchPage(page)
    const promotion = new PromotionPage(page)

    await promotion.goto()
    await shot(page, 'UI-03', 1, '打开成果推广')
    await expect(page).toHaveTitle(/成果推广/)

    const text = await promotion.pageText()
    expectMatch(text, /活动宣传数/, '推广页统计区')
    expectMatch(text, /总浏览量/, '推广页浏览量统计')
    expectPositive(await promotion.activityCount(), '推广页活动数')

    await shot(page, 'UI-03', 2, '活动列表')
    await saveBody(page, 'UI-03', '推广-页面文本')
    expectNoPageErrors(bad, errs, '成果推广')
  })
})
