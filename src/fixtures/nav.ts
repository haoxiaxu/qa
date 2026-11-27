import { expect, type Page } from '@playwright/test'

/**
 * 三页面统一导航。
 *
 * 为什么不用 networkidle：集市、推广、详情三页都有持续轮询（埋点心跳 / 列表刷新），
 * 网络永远静不下来，实测 40s 必然超时（`navigationTimeout` 默认 40s）。
 * 因此统一改为 domcontentloaded + 页面级锚点可见；锚点全部取自已验证过的元素，
 * 不引入新的猜测，也不改变任何业务断言。
 */
export async function gotoApp(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded' })

  const body = page.locator('body')

  if (/aiassitant/i.test(path)) {
    await expect(
      page.getByPlaceholder('请描述您的需求，或点击上方卡片直接体验'),
      `AI助手页未渲染输入区：${path}`
    ).toBeVisible({ timeout: 20_000 })
    return
  }

  if (/achievementfair\/detail/i.test(path)) {
    await expect(page.getByRole('button', { name: '我要应用' }), `成果详情未渲染主操作区：${path}`).toBeVisible({
      timeout: 20_000
    })
    return
  }

  if (/achievementfair/i.test(path)) {
    // 只等统计区骨架（「成果上架数」标签）出现。数值由接口异步回填，
    // 偶发渲染 0 + 「暂无数据」属取数时序问题，不能当作导航失败，
    // 回填结果交给用例自身的断言（MK-01 等）负责。
    await expect(body, `成果集市统计区未渲染：${path}`).toContainText('成果上架数', { timeout: 20_000 })
    // 尽力等一次回填，等不到不判红
    await expect(body).toContainText(/成果上架数\s*[1-9]/, { timeout: 8_000 }).catch(() => {})
    return
  }

  if (/promotionManage\/detail/i.test(path)) {
    // 活动详情页锚点未固化：等 DOM 可见即可，具体元素由用例自身断言兜底
    await body.waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {})
    await page.waitForTimeout(400)
    return
  }

  if (/promotionManage/i.test(path)) {
    await expect(body, `成果推广未渲染统计区：${path}`).toContainText(/活动宣传数|总浏览量/, { timeout: 20_000 })
    return
  }

  await page.waitForTimeout(300)
}
