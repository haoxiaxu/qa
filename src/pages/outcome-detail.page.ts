import { expect, type Locator, type Page } from '@playwright/test'
import { FIXTURES } from '../fixtures/samples'
import { BasePage } from './base.page'

/**
 * 成果详情页。弹窗是自定义 Teleport 组件 `.view-quote-dialog`，不是 el-dialog。
 */
export class OutcomeDetailPage extends BasePage {
  readonly outcomeId: string
  readonly applyButton: Locator
  readonly applyDialog: Locator
  readonly favoriteEntry: Locator
  readonly contactEntry: Locator
  readonly downloadEntry: Locator

  constructor(page: Page, outcomeId = FIXTURES.outcomeId) {
    super(page)
    this.outcomeId = outcomeId
    this.applyButton = page.getByRole('button', { name: '我要应用' })
    this.applyDialog = page.locator('.view-quote-dialog')
    this.favoriteEntry = page
      .locator('[class*="collect"], [class*="Collect"], [class*="favorite"], [class*="Favorite"]')
      .or(page.getByText(/^收藏$/))
      .first()
    this.contactEntry = page.getByText(/联系人|联系方式|查看联系人/).first()
    this.downloadEntry = page.getByText(/^下载|资料下载|附件下载/).first()
  }

  get path(): string {
    return `/achievementfair/detail/${this.outcomeId}`
  }

  async goto(path = this.path): Promise<void> {
    await this.open(path, async () => {
      await expect(this.applyButton, '详情页未渲染「我要应用」入口').toBeVisible({ timeout: 20_000 })
    })
  }

  async openApplyDialog(): Promise<Locator> {
    await this.goto()
    await this.applyButton.click()
    await expect(this.applyDialog, '点击后未弹出意向确认弹窗').toBeVisible({ timeout: 8_000 })
    return this.applyDialog
  }

  tab(name: string): Locator {
    return this.page.getByText(name, { exact: true }).first()
  }
}
