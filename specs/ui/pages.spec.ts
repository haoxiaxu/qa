import { test, expect } from '../../src/fixtures/api'
import { shot, saveBody } from './evidence'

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

test.describe('三页面界面 @ui', () => {
  test('UI-01 AI助手首页：入口与三张能力卡 @P0', async ({ page, request }) => {
    const { bad, errs } = watchPage(page)

    await page.goto('/aiassitant', { waitUntil: 'networkidle' })
    await shot(page, 'UI-01', 1, '打开AI助手')
    await expect(page).toHaveTitle(/AI助手/)

    await expect(page.getByPlaceholder('请描述您的需求，或点击上方卡片直接体验')).toBeVisible()
    for (const name of ['成果查重', '智能数据分析', '图像生成']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
    }
    await expect(page.locator('.entry-composer__send')).toBeVisible()

    const caps = await (await request.get('/api/sys/aichat/capabilities')).json()
    expect(caps.code, '能力列表接口应成功').toBe(0)
    expect(Array.isArray(caps.data) || typeof caps.data === 'object').toBeTruthy()

    await shot(page, 'UI-01', 2, '能力卡与输入区')
    await saveBody(page, 'UI-01', 'AI助手-页面文本')
    expect(bad, `存在失败接口:\n${bad.join('\n')}`).toHaveLength(0)
    expect(errs, `存在控制台错误:\n${errs.join('\n')}`).toHaveLength(0)
  })

  test('UI-02 成果集市：上架数与接口、库三方一致 @P0', async ({ page, request, db }) => {
    const { bad, errs } = watchPage(page)

    await page.goto('/achievementfair', { waitUntil: 'networkidle' })
    await shot(page, 'UI-02', 1, '打开成果集市')
    await expect(page).toHaveTitle(/成果集市/)

    const text = await page.locator('body').innerText()
    const uiNum = Number(/成果上架数\s*(\d+)/.exec(text)?.[1])

    const apiRes = await (await request.get('/api/sys/homepage/queryNumber')).json()
    expect(apiRes.code).toBe(0)

    const dbNum = Number(
      await db.scalar(`SELECT COUNT(*) FROM sys_outcome WHERE status = 'online' AND del_flag = 0`)
    )

    expect(uiNum, '页面未取到「成果上架数」').toBeGreaterThan(0)
    expect(uiNum, '页面与接口不一致').toBe(Number(apiRes.data.outcomePublishNumber))
    expect(uiNum, '页面与数据库不一致').toBe(dbNum)

    expect(text, '集市未渲染成果卡片').toContain('所属组织')
    await shot(page, 'UI-02', 2, '统计区与成果卡片')
    await saveBody(page, 'UI-02', '集市-页面文本')
    expect(bad, `存在失败接口:\n${bad.join('\n')}`).toHaveLength(0)
    expect(errs, `存在控制台错误:\n${errs.join('\n')}`).toHaveLength(0)
  })

  test('UI-03 成果推广：活动列表与统计区 @P0', async ({ page }) => {
    const { bad, errs } = watchPage(page)

    await page.goto('/promotionManage', { waitUntil: 'networkidle' })
    await shot(page, 'UI-03', 1, '打开成果推广')
    await expect(page).toHaveTitle(/成果推广/)

    const text = await page.locator('body').innerText()
    expect(text, '推广页缺少统计区').toMatch(/活动宣传数/)
    expect(text, '推广页缺少浏览量统计').toMatch(/总浏览量/)

    const enterBtns = page.getByRole('button', { name: '进入活动' })
    expect(await enterBtns.count(), '推广页未渲染任何活动').toBeGreaterThan(0)

    await shot(page, 'UI-03', 2, '活动列表')
    await saveBody(page, 'UI-03', '推广-页面文本')
    expect(bad, `存在失败接口:\n${bad.join('\n')}`).toHaveLength(0)
    expect(errs, `存在控制台错误:\n${errs.join('\n')}`).toHaveLength(0)
  })
})
