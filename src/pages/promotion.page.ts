import { type Locator, type Page } from '@playwright/test'
import { BasePage } from './base.page'

export class PromotionPage extends BasePage {
  readonly body: Locator
  readonly enterActivityButtons: Locator

  constructor(page: Page) {
    super(page)
    this.body = page.locator('body')
    this.enterActivityButtons = page.getByRole('button', { name: '进入活动' })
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
}
