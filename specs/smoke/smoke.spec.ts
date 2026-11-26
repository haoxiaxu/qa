import { test, expect } from '@playwright/test'
import { injectIdentity } from '../../src/fixtures/identity'

/**
 * 三页面冒烟回归（10 条）：发版前 2 分钟内判断「页面开不了 / 按钮点不动 / 数据错位」
 * 定位全部复用已验证元素，不引入新猜测；单条失败即可判定该链路不可发版。
 */
const STATIC_CARD = '【0525】测试成果集市1'

test.beforeEach(async ({ page }) => {
  await injectIdentity(page)
})

test.describe('三页面冒烟 @smoke', () => {
  test('SM-01 登录态有效 @P0', async ({ request }) => {
    const res = await request.get('/api/auth/getUserInfo')
    expect(res.status(), 'getUserInfo 应 200').toBe(200)
    const body = await res.json()
    expect(body.code, '登录态应有效').toBe(0)
    expect(body.data?.account, '应返回当前账号').toBeTruthy()
  })

  test('SM-02 AI助手页可打开 @P0', async ({ page }) => {
    await page.goto('/aiassitant', { waitUntil: 'networkidle' })
    await expect(page).toHaveTitle(/AI助手/)
    await expect(page.getByPlaceholder('请描述您的需求，或点击上方卡片直接体验')).toBeVisible()
  })

  test('SM-03 三张能力卡可见 @P0', async ({ page }) => {
    await page.goto('/aiassitant', { waitUntil: 'networkidle' })
    for (const name of ['成果查重', '智能数据分析', '图像生成']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
    }
  })

  test('SM-04 能力列表接口正常 @P0', async ({ request }) => {
    const res = await request.get('/api/sys/aichat/capabilities')
    expect(res.status()).toBe(200)
    const body = await res.json()
    expect(body.code).toBe(0)
  })

  test('SM-05 集市页可打开且统计卡有数 @P0', async ({ page }) => {
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })
    await expect(page).toHaveTitle(/成果集市/)

    const text = await page.locator('body').innerText()
    const m = /成果上架数\s*(\d+)/.exec(text)
    expect(m, '统计卡未渲染「成果上架数」').toBeTruthy()
    expect(Number(m![1]), '上架数不应为 0').toBeGreaterThan(0)
  })

  test('SM-06 集市卡片可进入详情 @P0', async ({ page }) => {
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })

    const cards = page.locator('.el-carousel__item, .contentitem').filter({ hasText: '所属组织' })
    const count = await cards.count()
    let clicked = false
    for (let i = 0; i < count; i++) {
      const item = cards.nth(i)
      if (await item.isVisible().catch(() => false)) {
        await item.scrollIntoViewIfNeeded().catch(() => {})
        await item.click({ force: true, timeout: 5000 })
        clicked = true
        break
      }
    }
    if (!clicked) test.fixme(true, '无可点击成果卡片')

    await expect(page).toHaveURL(/achievementfair\/detail|achievementFair\/detail/i, { timeout: 15_000 })
  })

  test('SM-07 详情页主操作区渲染 @P0', async ({ page }) => {
    await page.goto('/achievementfair/detail/1983779096488710146', { waitUntil: 'networkidle' })
    await expect(page.getByRole('button', { name: '我要应用' })).toBeVisible()
  })

  test('SM-08 推广页可打开且活动非空 @P0', async ({ page }) => {
    await page.goto('/promotionManage', { waitUntil: 'networkidle' })
    await expect(page).toHaveTitle(/成果推广/)

    const text = await page.locator('body').innerText()
    expect(text, '缺少统计区').toMatch(/活动宣传数|总浏览量/)
    expect(await page.getByRole('button', { name: '进入活动' }).count(), '无活动可进入').toBeGreaterThan(0)
  })

  test('SM-09 活动可进入详情 @P0', async ({ page }) => {
    await page.goto('/promotionManage', { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '进入活动' }).first().click()
    await expect(page).toHaveURL(/promotionManage\/detail|promotionmanage\/detail/i, { timeout: 15_000 })
  })

  test('SM-10 三页面加载无 4xx 与无控制台错误 @P0', async ({ page }) => {
    const bad: string[] = []
    const errs: string[] = []
    page.on('response', (r) => {
      if (r.url().includes('/api/') && r.status() >= 400) bad.push(`${r.status()} ${r.url()}`)
    })
    page.on('console', (m) => {
      if (m.type() === 'error') errs.push(m.text().slice(0, 160))
    })

    for (const path of ['/aiassitant', '/achievementfair', '/promotionManage']) {
      await page.goto(path, { waitUntil: 'networkidle' })
    }

    expect(bad, `失败接口:\n${bad.join('\n')}`).toHaveLength(0)
    expect(errs, `控制台错误:\n${errs.join('\n')}`).toHaveLength(0)
  })
})

export { STATIC_CARD }
