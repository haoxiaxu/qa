import { test as base, expect, type OracleApi } from './api'
import type { BrowserContext, Page } from '@playwright/test'
import { loginAs } from './session'
import { capturePage, redactUrl, type NetworkEntry } from './evidence-auto'
import { ActivityDetailPage, AiAssistantPage, MarketPage, OutcomeDetailPage, PromotionPage } from '../pages'

/** 环形缓冲上限：长会话下 console/network 可能上万条，只保留最后一段现场 */
const CONSOLE_LIMIT = 200
const NETWORK_LIMIT = 200

/**
 * UI 用例的统一装配入口：登录一次 + 一次性给出全部 Page Object。
 *
 * 为什么要有（面向更多用例的第一层成本）：
 *   现状每条 UI 用例的开头都是同一段样板：
 *     test.beforeEach(useLoggedInPage())
 *     const market = new MarketPage(page)
 *     const detail = new OutcomeDetailPage(page)
 *   174 条里 UI 39 条，样板占 4–6 行/条；到 500 条时这层样板会成为主要噪声，
 *   且新同学容易漏写 useLoggedInPage（表现为满屏 401/埋点不上报）。
 *
 * 用法：
 *   import { test, expect } from '../../src/fixtures/ui'
 *   test('MK-09 新筛选条件生效 @P1', async ({ ui }) => {
 *     await ui.market.goto()
 *     await ui.market.selectFilterByTag(/最新/)
 *     await expect(ui.market.body).toContainText('最新')
 *   })
 *
 * 说明：
 *   - 只预置对象，不导航：`ui.market` 指向集市页对象，`ui.detail` 指向详情页对象，
 *     需要哪个页面就 goto 哪个，避免一次测试里被迫打开三个页面；
 *   - `businessId` 等样本仍从 src/fixtures/samples 取，不在本文件里给默认值；
 *   - 既有 spec 继续用 `useLoggedInPage()` 不受影响，可渐进迁移。
 */
export interface UiBundle {
  market: MarketPage
  detail: OutcomeDetailPage
  promotion: PromotionPage
  assistant: AiAssistantPage
  activity: ActivityDetailPage
  /** 普通用户身份（VIEWER_TOKEN）的页面集合；权限类用例才调用 */
  openViewer(): Promise<Omit<UiBundle, 'openViewer'>>
  /**
   * 接口客户端：只有需要「页面集合 vs API 集合」对账（ui.collectionEqualsApi）的用例才用。
   * 复用 api fixture 的 admin 身份；普通 UI 用例不访问它，也不会多付一次登录。
   */
  api?: OracleApi
}

export const test = base.extend<{ ui: UiBundle; _autoEvidenceUi: void }>({
  /**
   * 页面取证只挂在页面用例上（2026-12-03 拆分）。
   *
   * 原来它挂在 evidence-auto 的基座里，声明了 `page`，于是 api 项目的 97 条用例
   * 每条都拉起一个浏览器。接口用例的证据改由 API 客户端记录（apiTrace），不需要 page。
   * 这里保留 UI 的完整现场：截图、可见文本、页面源码、控制台、网络。
   */
  _autoEvidenceUi: [
    async ({ page }, use, info) => {
      // 轻量旁路：只留最近 200 条，取证失败也绝不改变用例判定
      const consoleLog: string[] = []
      const network: NetworkEntry[] = []
      const startedAt = new Map<unknown, number>()

      page.on('console', (m) => {
        if (consoleLog.length < CONSOLE_LIMIT) consoleLog.push(`[${m.type()}] ${m.text()}`)
      })
      page.on('request', (r) => startedAt.set(r, Date.now()))
      page.on('requestfinished', async (r) => {
        const started = startedAt.get(r)
        startedAt.delete(r)
        if (network.length >= NETWORK_LIMIT) return
        const res = await r.response().catch(() => null)
        network.push({
          method: r.method(),
          url: redactUrl(r.url()),
          status: res ? res.status() : 'finished',
          ms: Date.now() - (started || Date.now())
        })
      })
      page.on('requestfailed', (r) => {
        const started = startedAt.get(r)
        startedAt.delete(r)
        if (network.length >= NETWORK_LIMIT) return
        network.push({
          method: r.method(),
          url: redactUrl(r.url()),
          status: r.failure()?.errorText || 'failed',
          ms: Date.now() - (started || Date.now())
        })
      })

      await use()
      await capturePage(page, info, { console: consoleLog, network })
    },
    { auto: true }
  ],

  ui: async ({ page, browser, api }, use) => {
    await loginAs(page)
    const build = (target: Page) => ({
      market: new MarketPage(target),
      detail: new OutcomeDetailPage(target),
      promotion: new PromotionPage(target),
      assistant: new AiAssistantPage(target),
      activity: new ActivityDetailPage(target)
    })
    // 权限类用例才需要第二个身份：懒加载，普通用例不多付一个 context 的代价
    let viewerContext: BrowserContext | undefined
    let viewer: ReturnType<typeof build> | undefined
    const openViewer = async () => {
      if (viewer) return viewer
      const token = process.env.VIEWER_TOKEN
      if (!token) throw new Error('未配置 VIEWER_TOKEN（普通用户 token），权限类用例无法执行；请在 .env 补齐')
      viewerContext = await browser.newContext({ extraHTTPHeaders: { token } })
      const viewerPage = await viewerContext.newPage()
      await loginAs(viewerPage, { token })
      viewer = build(viewerPage)
      return viewer
    }
    await use({ ...build(page), api, openViewer })
    await viewerContext?.close()
  }
})

export { expect }
