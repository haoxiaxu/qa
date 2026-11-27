import { expect, type Locator, type Page } from '@playwright/test'
import { BasePage } from './base.page'

export class AiAssistantPage extends BasePage {
  readonly composer: Locator
  readonly sendButton: Locator
  readonly recommendationCard: Locator

  constructor(page: Page) {
    super(page)
    this.composer = page.getByPlaceholder('请描述您的需求，或点击上方卡片直接体验')
    this.sendButton = page.locator('.entry-composer__send')
    this.recommendationCard = page
      .locator('[class*="outcome"], [class*="card"]')
      .filter({ hasText: /成果|评分/ })
      .first()
  }

  async goto(): Promise<void> {
    await this.open('/aiassitant', async () => {
      await expect(this.page).toHaveTitle(/AI助手/)
      await expect(this.composer, 'AI助手页未渲染输入区').toBeVisible({ timeout: 20_000 })
    })
  }

  capabilityCard(name: string): Locator {
    return this.page.getByRole('button', { name, exact: true })
  }

  async expectCards(names: string[]): Promise<void> {
    for (const name of names) await expect(this.capabilityCard(name), `缺少能力卡：${name}`).toBeVisible()
  }

  async ask(text: string): Promise<void> {
    await this.composer.fill(text)
    await this.sendButton.click()
  }
}
