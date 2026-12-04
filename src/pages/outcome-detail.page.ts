import { expect, type Locator, type Page } from '@playwright/test'
import { FIXTURES } from '../fixtures/samples'
import { BasePage } from './base.page'
import type { IntentDialogParts } from '../capabilities'

/**
 * 成果详情页。弹窗是自定义 Teleport 组件 `.view-quote-dialog`，不是 el-dialog。
 *
 * 弹窗内的定位器与动作都在本类里：spec 只表达「普通成果 / 跨地市成果 / 取消 / 确定」，
 * 不直接写 `.view-quote-title`、`[role=radiogroup]` 这类 DOM 细节（审计 M1 的裸定位器来源）。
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

  /** 弹窗内部件：给 capabilities 的 expectIntentDialog 用 */
  readonly dialogTitle: Locator
  readonly dialogMessage: Locator
  readonly dialogRadioGroup: Locator
  readonly dialogYes: Locator
  readonly dialogNo: Locator
  readonly dialogConfirm: Locator
  readonly dialogCancel: Locator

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

    this.dialogTitle = this.applyDialog.locator('.view-quote-title')
    this.dialogMessage = this.applyDialog.locator('.view-quote-message')
    this.dialogRadioGroup = this.applyDialog.locator('[role="radiogroup"]')
    // 「是/否」文案中间可能有空格或「·」，统一用正则，避免两处各写一套
    this.dialogYes = this.applyDialog.getByRole('radio', { name: /是\s*·?\s*跨地市转化/ })
    this.dialogNo = this.applyDialog.getByRole('radio', { name: /否\s*·?\s*同地市/ })
    this.dialogConfirm = this.applyDialog.getByRole('button', { name: /确\s*定/ })
    this.dialogCancel = this.applyDialog.getByRole('button', { name: /取\s*消/ })
  }

  get path(): string {
    return `/achievementfair/detail/${this.outcomeId}`
  }

  /** 结构化的弹窗部件集合：交给 src/capabilities 的 expectIntentDialog，不在 spec 里拆 DOM */
  get dialogParts(): IntentDialogParts {
    return {
      root: this.applyDialog,
      title: this.dialogTitle,
      message: this.dialogMessage,
      cancel: this.dialogCancel,
      confirm: this.dialogConfirm,
      radioGroup: this.dialogRadioGroup,
      yes: this.dialogYes,
      no: this.dialogNo
    }
  }

  async goto(path = this.path): Promise<void> {
    await this.open(path, async () => {
      await expect(this.applyButton, '详情页未渲染「我要应用」入口').toBeVisible({ timeout: 20_000 })
    })
    await this.waitLoadingMaskGone()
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
    await this.waitLoadingMaskGone()
    await this.quoteButton.click()
    await expect(this.applyDialog, '查看报价未弹出确认弹窗').toBeVisible({ timeout: 8_000 })
    return this.applyDialog
  }

  /** 已经在页面上点了「我要应用」，只等弹窗出现（不重复导航） */
  async waitApplyDialog(timeout = 8_000): Promise<Locator> {
    await expect(this.applyDialog, '点击后未弹出意向确认弹窗').toBeVisible({ timeout })
    return this.applyDialog
  }

  /** 是否真的出现跨地市二选一（用于 FR-02 的需求缺口标注，不当作通过条件） */
  async hasCrossCityChoice(): Promise<boolean> {
    return (await this.dialogRadioGroup.count()) > 0
  }

  async chooseCrossCity(choice: 'yes' | 'no'): Promise<void> {
    await (choice === 'yes' ? this.dialogYes : this.dialogNo).click({ force: true })
  }

  async confirmApply(): Promise<void> {
    await this.dialogConfirm.click({ force: true })
  }

  async cancelApply(): Promise<void> {
    await this.dialogCancel.click({ force: true })
  }

  /**
   * 选是/否 → 确定，并返回创建商机接口的响应。
   * 网络等待放在页面动作里，spec 只需断言「接口成功」与「落地路由」，不写 waitForResponse 细节。
   */
  async applyAndCreate(choice: 'yes' | 'no'): Promise<{ status: number; body: any }> {
    const created = this.page.waitForResponse(
      (r) => r.request().method() === 'POST' && /opportunit/i.test(r.url()) && r.status() === 200,
      { timeout: 20_000 }
    )
    await this.chooseCrossCity(choice)
    await this.confirmApply()
    const resp = await created
    return { status: resp.status(), body: await resp.json() }
  }

  /** 详情页 Tab（技术能力 / 成果介绍 等），按可见文案定位 */
  tab(name: string): Locator {
    return this.page.getByText(name, { exact: true }).first()
  }
}