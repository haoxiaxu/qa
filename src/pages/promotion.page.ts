import { type Locator, type Page } from '@playwright/test'
import { BasePage } from './base.page'

export class PromotionPage extends BasePage {
  readonly body: Locator
  readonly enterActivityButtons: Locator
  readonly searchBox: Locator
  readonly resetButton: Locator

  constructor(page: Page) {
    super(page)
    this.body = page.locator('body')
    this.enterActivityButtons = page.getByRole('button', { name: '进入活动' })
    this.searchBox = page.getByPlaceholder('请输入标题等关键词进行检索')
    // 「重 置」中间有空格，不能按 accessible name 精确匹配
    this.resetButton = page.locator('button', { hasText: /重\s*置/ }).first()
  }

  async goto(): Promise<void> {
    await this.open('/promotionManage')
  }

  async pageText(): Promise<string> {
    return this.body.innerText()
  }

  async activityCount(): Promise<number> {
    return this.enterActivityButtons.count()
  }

  async openFirstActivity(): Promise<void> {
    const first = this.enterActivityButtons.first()
    await first.click()
  }

  /** 关键词检索（回车提交），返回检索后的活动数 */
  async search(keyword: string): Promise<void> {
    await this.searchBox.fill(keyword)
    await this.searchBox.press('Enter')
    await this.page.waitForTimeout(1_500)
  }

  /** 点击【重置】，恢复列表 */
  async reset(): Promise<void> {
    await this.resetButton.click()
    await this.page.waitForTimeout(1_200)
  }
}
