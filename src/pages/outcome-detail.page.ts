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
  /** 服务方式区的「查看报价」按钮（与【我要应用】走同一确认弹窗） */
  readonly quoteButton: Locator
  readonly favoriteEntry: Locator
  readonly contactEntry: Locator
  readonly downloadEntry: Locator

  constructor(page: Page, outcomeId = FIXTURES.outcomeId) {
    super(page)
    this.outcomeId = outcomeId
    this.applyButton = page.getByRole('button', { name: '我要应用' })
    this.applyDialog = page.locator('.view-quote-dialog')
    this.quoteButton = page.locator('.quote-btn', { hasText: '查看报价' }).first()
    // 收藏入口真实 DOM：detailHeader 中 el-tooltip(content=收藏) 包裹的 .operation-btn。
    // 注意：1.8.1 把 SVG 内联成 data:image/svg+xml，src 里不再有 collect_no/collect_select 字样，
    // 按 src 子串定位会全部落空；按「收藏数」图标（collect_num.svg）或 [class*=collect] 定位会点错元素。
    // 头部操作区顺序固定为 收藏 → 点赞 → 点踩，取第一个 .operation-btn。
    this.favoriteEntry = page.locator('.detail-header-wrapper .operation-btn').first()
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

  /**
   * 点击服务方式区的「查看报价」，等确认弹窗出现。
   * 与 openApplyDialog 共用同一个弹窗断言，避免两处对「弹窗是否出现」用不同超时/文案。
   */
  async openQuoteDialog(): Promise<Locator> {
    await expect(this.quoteButton, '服务方式区缺「查看报价」').toBeVisible({ timeout: 15_000 })
    await this.quoteButton.click({ force: true })
    await expect(this.applyDialog, '查看报价未弹出确认弹窗').toBeVisible({ timeout: 8_000 })
    return this.applyDialog
  }

  tab(name: string): Locator {
    return this.page.getByText(name, { exact: true }).first()
  }
}
