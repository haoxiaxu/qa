import { type Locator, type Page } from '@playwright/test'
import { BasePage } from './base.page'

/**
 * 成果集市列表页。
 *
 * 卡片是整屏轮播：只有 `.is-active` 那张在视口内，且跳转与 card_click 埋点
 * 都绑在卡片标题 `.title1` 上；点整卡既不触发标题 handler，也可能落在视口外。
 */
export class MarketPage extends BasePage {
  readonly body: Locator
  readonly activeCardTitle: Locator
  readonly fallbackCardTitle: Locator
  readonly sortEntry: Locator
  readonly searchBox: Locator
  readonly filterBar: Locator

  constructor(page: Page) {
    super(page)
    this.body = page.locator('body')
    this.activeCardTitle = page.locator('.el-carousel__item.is-active .title1').first()
    this.fallbackCardTitle = page.locator('.contentitem .title1, .el-carousel__item .title1').first()
    this.sortEntry = page
      .locator('[class*="sort"], [class*="Sort"], [class*="order"]')
      .filter({ hasText: /最新|评分|收藏|相关度|最热/ })
      .first()
    this.searchBox = page.locator('input[placeholder*="搜索"], input[placeholder*="请输入成果"]').first()
    this.filterBar = page.locator('[class*="filter"], [class*="Filter"]').first()
  }

  async goto(): Promise<void> {
    await this.open('/achievementfair')
  }

  async pageText(): Promise<string> {
    return this.body.innerText()
  }

  /** 页面「成果上架数」；未取到时返回 undefined，由用例决定怎么判 */
  async publishedCount(): Promise<number | undefined> {
    const text = await this.pageText()
    const match = /成果上架数\s*(\d+)/.exec(text)
    return match ? Number(match[1]) : undefined
  }

  async clickFirstCard(): Promise<boolean> {
    await this.activeCardTitle.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
    if (await this.activeCardTitle.isVisible().catch(() => false)) {
      await this.activeCardTitle.scrollIntoViewIfNeeded()
      await this.activeCardTitle.click({ timeout: 8_000 })
      await this.page.waitForTimeout(300)
      return true
    }

    if (await this.fallbackCardTitle.isVisible().catch(() => false)) {
      await this.fallbackCardTitle.scrollIntoViewIfNeeded()
      await this.fallbackCardTitle.click({ timeout: 8_000 })
      await this.page.waitForTimeout(300)
      return true
    }
    return false
  }

  /**
   * 集市列表是本期承诺存在的功能：找不到可点击卡片属失败，
   * 不再作为「无入口」挂起；若确认环境数据被清空，应在报告里记「环境阻塞」。
   */
  async requireFirstCard(): Promise<void> {
    const clicked = await this.clickFirstCard()
    if (!clicked) {
      throw new Error('集市列表无可点击成果卡片：等待 10s 后 `.el-carousel__item.is-active .title1` 仍不可见')
    }
  }
}
