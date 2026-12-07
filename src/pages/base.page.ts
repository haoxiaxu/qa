import { expect, type Locator, type Page } from '@playwright/test'
import { gotoApp } from '../fixtures/nav'

/**
 * Page Object 基类：公共的打开页面与跨页面共用的结构。
 *
 * 「分公司自主成果申报」悬浮卡是全局布局组件（layout/components/Tip.vue），
 * 在成果集市、成果推广、活动详情三页都会出现，因此放在基类；
 * 各页面只继承，不各写一份选择器。
 */
export abstract class BasePage {
  readonly declareCard: Locator
  readonly declareSubmit: Locator
  readonly declareRecord: Locator
  readonly declareClose: Locator

  constructor(protected readonly page: Page) {
    this.declareCard = page.locator('.outcome-declare-card')
    this.declareSubmit = this.declareCard.locator('.submit-btn')
    this.declareRecord = this.declareCard.locator('.record-btn')
    this.declareClose = this.declareCard.locator('.close')
  }

  protected async open(path: string, anchor?: () => Promise<void>) {
    await gotoApp(this.page, path)
    if (anchor) await anchor()
  }

  /** 页面可见文本：给内容级断言用，避免 spec 直接写 page.locator('body') */
  async pageText(): Promise<string> {
    return this.page.locator('body').innerText()
  }

  /** 当前 URL：给跳转类断言用 */
  currentUrl(): string {
    return this.page.url()
  }

  /**
   * 等 Element UI 的加载遮罩消失。
   * 详情页数据加载期间 `.el-loading-mask` 会盖住按钮，Playwright 的 click 动作会一直
   * 报「intercepts pointer events」。这不是定位器错，也不该用 force:true 硬点；
   * 等遮罩真正消失，才是用户能点的时刻。
   */
  protected async waitLoadingMaskGone(timeoutMs = 15_000): Promise<void> {
    await expect(this.page.locator('.el-loading-mask:visible'), '页面加载遮罩未消失，按钮会被遮罩拦截').toHaveCount(0, {
      timeout: timeoutMs
    })
  }

  /** 等申报卡自动展开（1.7 要求默认打开） */
  async waitDeclareCard(timeoutMs = 15_000): Promise<void> {
    await expect(this.declareCard, '侧边「分公司自主成果申报」卡片未出现').toBeVisible({ timeout: timeoutMs })
  }

  /** 关闭申报卡，并确认已消失 */
  async closeDeclareCard(): Promise<void> {
    await this.declareClose.click()
    await expect(this.declareCard).toBeHidden()
  }

  /** 点申报卡里的按钮；页面跳转由用例断言 URL */
  async clickDeclare(action: 'submit' | 'record'): Promise<void> {
    await (action === 'submit' ? this.declareSubmit : this.declareRecord).click()
  }
}
