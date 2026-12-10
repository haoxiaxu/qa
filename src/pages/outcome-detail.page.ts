import { expect, type Locator, type Page } from '@playwright/test'
import { FIXTURES } from '../fixtures/samples'
import { TARGET_MODULES, type TargetModule } from '../data/routes'
import { BasePage } from './base.page'
import type { IntentDialogParts } from '../capabilities'

/**
 * 成果详情页。弹窗是自定义 Teleport 组件 `.view-quote-dialog`，不是 el-dialog。
 *
按 POM 惯例收回本类：
 *   - 所有 DOM 选择器只在本文件；
 *   - 断言层只调用 `openApplyDialog()` / `chooseCrossCity()` / `applyAndCreate()` 等语义方法并读返回值；
 *   - 弹窗部件仍以 `dialogParts` 暴露给 capabilities/ui-dialog 的共享断言（不依赖本类的实现细节）。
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
  /** 直接展示报价单的容器（需求要求「先意向确认，不直接出报价」） */
  readonly quoteSheet: Locator

  /** 弹窗内部件：给 capabilities 的 expectIntentDialog 用 */
  readonly dialogTitle: Locator
  readonly dialogMessage: Locator
  readonly dialogRadioGroup: Locator
  readonly dialogYes: Locator
  readonly dialogNo: Locator
  readonly dialogConfirm: Locator
  readonly dialogCancel: Locator
  readonly dialogClose: Locator

  /** 网络请求观察器句柄（watchRequests / unwatchRequests 使用） */
  private requestListener?: (req: { method(): string; url(): string }) => void

  constructor(page: Page, outcomeId = FIXTURES.outcomeId) {
    super(page)
    this.outcomeId = outcomeId
    this.applyButton = page.getByRole('button', { name: '我要应用' })
    this.applyDialog = page.locator('.view-quote-dialog')
    this.quoteButton = page.locator('.quote-btn', { hasText: '查看报价' }).first()
    this.quoteSheet = page.locator('.quote-sheet, .quote-detail-table, .el-dialog:has-text("报价单")').first()
    // 收藏入口真实 DOM：detailHeader 中 el-tooltip(content=收藏) 包裹的 .operation-btn。
    // 注意：1.8.1 把 SVG 内联成 data:image/svg+xml，src 里不再有 collect_no/collect_select 字样，
    // 按 src 子串定位会全部落空；按「收藏数」图标（collect_num.svg）或 [class*=collect] 定位会点错元素。
    // 头部操作区顺序固定为 收藏 → 点赞 → 点踩，取第一个 .operation-btn。
    this.favoriteEntry = page.locator('.detail-header-wrapper .operation-btn').first()
    this.contactEntry = page.getByText(/联系人|联系方式|查看联系人/).first()
    this.downloadEntry = page.getByText(/^下载|资料下载|附件下载/).first()

    this.dialogTitle = this.applyDialog.locator('.view-quote-title')
    this.dialogMessage = this.applyDialog.locator('.view-quote-message')
    // 单选组容器：优先显式 role=radiogroup；1.8.1 实测该容器未挂 role，
    // 退化为「弹窗内包含 radio 的最近容器」，保证 dialogRadioGroupText 能读到组内文案。
    this.dialogRadioGroup = this.applyDialog
      .locator('[role="radiogroup"], .el-radio-group, .radio-group, .view-quote-radio')
      .first()
    // 「是/否」文案中间可能有空格或「·」，统一用正则，避免两处各写一套
    this.dialogYes = this.applyDialog.getByRole('radio', { name: /是\s*·?\s*跨地市转化/ })
    this.dialogNo = this.applyDialog.getByRole('radio', { name: /否\s*·?\s*同地市/ })
    this.dialogConfirm = this.applyDialog.getByRole('button', { name: /确\s*定/ })
    this.dialogCancel = this.applyDialog.getByRole('button', { name: /取\s*消/ })
    this.dialogClose = this.applyDialog.locator('.el-dialog__headerbtn, .close').first()
  }

  get path(): string {
    return `/achievementfair/detail/${this.outcomeId}`
  }

  /** 跨地市样本详情路径（分公司自主成果）：分流/拦截类用例的固定前置 */
  get crossCityPath(): string {
    return FIXTURES.crossCityDetailPath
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

  /**
   * 打开详情并按用例要求的入口点开意向确认弹窗。
   *
   * 旧实现的调用方要在 spec 里判断「跨地市？」「我要应用还是查看报价？」，再把
   * crossCityDetailPath / outcomeDetailPath 传进 goto —— 这就是「按用例编号猜路径」的源头。
   * 现在只暴露语义：「普通成果 or 跨地市成果」「应用 or 报价」，路径与控件都由本类决定。
   */
  async openIntentDialog(
    outcome: 'normal' | 'crossCity',
    action: 'apply' | 'quote'
  ): Promise<Locator> {
    await this.goto(outcome === 'crossCity' ? FIXTURES.crossCityDetailPath : this.path)
    return action === 'quote' ? this.openQuoteDialog() : this.openApplyDialog()
  }

  /** 点【我要应用】但**不等待**弹窗出现（越权场景下弹窗本就不该出现） */
  async clickApplyQuietly(): Promise<void> {
    await expect(this.applyButton, '详情页未渲染「我要应用」入口').toBeVisible({ timeout: 20_000 })
    await this.waitLoadingMaskGone()
    await this.applyButton.click()
  }

  /** 当前页最后一个 toast 文案（越权提示常以 toast 呈现） */
  async toastText(): Promise<string> {
    const toast = this.page.locator('.el-message').last()
    if (!(await toast.count())) return ''
    return (await toast.innerText().catch(() => '')).trim()
  }

  /**
   * 打开详情并点【我要应用】。
   * 旧实现内部调 goto()，导致 spec 先 goto 再 openApplyDialog 时导航两次；现在只负责「点 + 等弹窗」。
   */
  async openApplyDialog(): Promise<Locator> {
    await expect(this.applyButton, '详情页未渲染「我要应用」入口').toBeVisible({ timeout: 20_000 })
    await this.waitLoadingMaskGone()
    await this.applyButton.click()
    await expect(this.applyDialog, '点击后未弹出意向确认弹窗').toBeVisible({ timeout: 8_000 })
    return this.applyDialog
  }

  /**
   * 打开详情并点服务方式区的【查看报价】，等确认弹窗出现。
   * 与 openApplyDialog 共用同一个弹窗断言，避免两处对「弹窗是否出现」用不同超时/文案。
   */
  async openQuoteDialog(): Promise<Locator> {
    await expect(this.quoteButton, '服务方式区缺「查看报价」').toBeVisible({ timeout: 15_000 })
    await this.waitLoadingMaskGone()
    await this.scrollToQuoteButton()
    await this.quoteButton.click()
    await expect(this.applyDialog, '查看报价未弹出确认弹窗').toBeVisible({ timeout: 8_000 })
    return this.applyDialog
  }

  async scrollToQuoteButton(): Promise<void> {
    await this.quoteButton.scrollIntoViewIfNeeded().catch(() => {})
  }

  /** 是否真的出现跨地市二选一（用于需求缺口标注，不当作通过条件） */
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

  /** 点弹窗右上角关闭 */
  async closeDialogByX(): Promise<void> {
    await this.dialogClose.click()
  }

  /** 弹窗上的校验提示文案（Element 的 el-form-item__error / el-message） */
  async dialogValidationText(): Promise<string> {
    const inline = this.applyDialog.locator('.el-form-item__error')
    if (await inline.count()) return (await inline.first().innerText()).trim()
    const message = this.page.locator('.el-message').last()
    if (await message.count()) return (await message.innerText().catch(() => '')).trim()
    return ''
  }

  /** 弹窗是否仍然打开（用于「未选择去向时弹窗不关闭」） */
  async dialogOpen(): Promise<boolean> {
    return this.applyDialog.isVisible().catch(() => false)
  }

  /** 弹窗内「是否跨地市转化」单选组的提示文案（读不到返回空串） */
  async dialogRadioGroupText(): Promise<string> {
    if (!(await this.dialogRadioGroup.count())) return ''
    return (await this.dialogRadioGroup.first().innerText().catch(() => '')).replace(/\s+/g, '')
  }

  /** 弹窗内全部单选项（用于「普通成果不应出现跨地市选项」这类否定式断言） */
  dialogRadios(): Locator {
    return this.applyDialog.getByRole('radio')
  }

  /** 弹窗内按文案取按钮（取消/确定之外的按钮，例如将来的「稍后处理」） */
  dialogButton(label: string): Locator {
    return this.applyDialog.getByText(label, { exact: false }).first()
  }

  /**
   * 直接点确定，且**断言期间不等待业务跳转**。
   * 「未选择去向」的用例若用 applyAndCreate，会一直等创建商机的 POST，白等 20s 才失败；
   * 这里只点按钮，弹窗是否关闭 / 是否有校验提示由调用方判定。
   */
  async confirmWithoutChoice(): Promise<void> {
    await this.dialogConfirm.click({ force: true })
  }

  /** 报价单区域是否出现（需求要求「先意向确认、不直接出报价」） */
  async quoteSheetVisible(): Promise<boolean> {
    return this.quoteSheet.isVisible().catch(() => false)
  }

  /** 详情页可见文本（权限类用例要核对「不泄露内部字段」） */
  async visibleText(): Promise<string> {
    return this.pageText()
  }

  /** 当前 URL（权限类用例要核对是否被重定向） */
  url(): string {
    return this.currentUrl()
  }

  /** 当前 pathname（分流断言只比较路径，不比较完整 URL） */
  pathname(): string {
    return this.currentPath()
  }

  /**
   * 目标模块页面锚点：路由命中后，再确认落地页确实是该模块，而不是详情页里提到了模块名。
   *
   * 优先找模块容器（data-module）；没有时退到页面标题/面包屑这类**结构位置**，
   * 仍然不看整页正文——正文里的导航、说明、推荐文案都可能提到别的模块名。
   */
  async expectModuleAnchor(module: TargetModule): Promise<void> {
    const target = TARGET_MODULES[module]
    const container = this.page.locator(target.anchor)
    if ((await container.count()) > 0) {
      // 只有 breadcrumb 存在还不够：必须出现目标模块名，否则「商机管理」页也会有一个面包屑。
      await expect(
        container.filter({ hasText: target.title }).first(),
        `落地页 breadcrumb 未出现「${target.title}」`
      ).toBeVisible({ timeout: 10_000 })
      return
    }
    const heading = this.page.locator('h1, h2, [role="heading"], .page-title, .el-breadcrumb, [class*="breadcrumb"]')
    await expect(
      heading.filter({ hasText: target.title }).first(),
      `落地页缺少「${target.title}」标题结构；请确认页面锚点后更新 src/data/routes.ts`
    ).toBeVisible({ timeout: 10_000 })
  }

  /**
   * 观察网络请求（用于「取消/拦截时不得发出创建商机请求」这类否定式断言）。
   * 只在本类内部持有监听器句柄，调用方不需要知道事件名，也不需要在用例里写 page.on。
   */
  async watchRequests(listener: (req: { method(): string; url(): string }) => void): Promise<void> {
    this.requestListener = listener
    this.page.on('request', listener)
  }

  /** 停止观察网络请求 */
  unwatchRequests(): void {
    if (!this.requestListener) return
    this.page.off('request', this.requestListener)
    this.requestListener = undefined
  }

  /** 意向确认弹窗根节点（取消/拦截类用例的唯一 DOM 依赖） */
  get dialog(): Locator {
    return this.applyDialog
  }


  /** 确定按钮当前是否可点 */
  async confirmEnabled(): Promise<boolean> {
    if (!(await this.dialogConfirm.count())) return false
    return this.dialogConfirm.isEnabled()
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
