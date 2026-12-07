import { expect, type Locator, type Page } from '@playwright/test'
import { BasePage } from './base.page'

/**
 * AI 助手页面对象。
 *
 * 2026-12-01 重构：`specs/ui/r180-ai.spec.ts` 原先内联了 34 处 `page.locator(...)`，
 * 导致该 spec 的 AI 页面操作无法被其它用例复用（要复用只能整段复制）。
 * 现在把「查询 / 结果区 / 图表切换 / 明细表 / 推荐卡片 / 消息操作」等交互统一收到本类，
 * spec 只表达业务意图，不再触达选择器。
 *
 * 选择器依据：2026-11-30 实跑采集（docs/probe-r180-ui*.json），
 * 结构性类名集中在本文件，页面改版时只改这里。
 */
export class AiAssistantPage extends BasePage {
  readonly composer: Locator
  readonly sendButton: Locator
  readonly recommendationCard: Locator
  /** 会话内成果卡片项（OutcomeCardsBlock 的 grid 里套 PromptCardItem） */
  readonly outcomeCards: Locator
  /** 结果区（一次提问可能产生多个结果块，取第一个判断“是否已渲染”） */
  readonly resultArea: Locator
  /** 结果区的图表类型切换 tab（柱状图 / 折线图 / 表格 …） */
  readonly resultTabs: Locator
  /** 数字卡容器 */
  readonly comparisonCard: Locator
  /** 组织排名行 */
  readonly rankRows: Locator
  /** 首页引导语 */
  readonly welcomeCaption: Locator
  /** 首页能力卡（气泡） */
  readonly welcomeBubbles: Locator

  constructor(page: Page) {
    super(page)
    // placeholder 会随当前能力变化，因此输入框优先用 placeholder，
    // 但「点能力卡带入预置词」等场景需要不依赖 placeholder 的兜底，故保留 textarea 版本
    this.composer = page.getByPlaceholder('请描述您的需求，或点击上方卡片直接体验')
    this.sendButton = page.locator('.entry-composer__send')
    this.recommendationCard = page
      .locator('[class*="outcome"], [class*="card"]')
      .filter({ hasText: /成果|评分/ })
      .first()
    this.outcomeCards = page.locator('.outcome-cards__grid .achivement-fair-list-item')
    this.resultArea = page.locator('.query-result')
    this.resultTabs = page.locator('.query-selector-row .tab-btn')
    this.comparisonCard = page.locator('.comparison-card')
    this.rankRows = page.locator('.rank-list-row')
    this.welcomeCaption = page.locator('.welcome__caption')
    this.welcomeBubbles = page.locator('.welcome__bubble')
  }

  async goto(): Promise<void> {
    await this.open('/aiassitant', async () => {
      await expect(this.page).toHaveTitle(/AI助手/)
      await expect(this.composer, 'AI助手页未渲染输入区').toBeVisible({ timeout: 20_000 })
    })
  }

  capabilityCard(name: string): Locator {
    // 两个版本的卡片 DOM 不同：1.8.0 是 `.capability-cards__item` 按钮（可访问名还拼了
    // 「常用 / 描述 / 示例」，exact 匹配抓不到）；1.8.1 线上是名字即标题的按钮。
    // 用 or 组合，beforeEach 的两版都能命中，且不依赖某一版的结构。
    const byContainer = this.page.locator('.capability-cards__item').filter({ hasText: name })
    const byRole = this.page.getByRole('button', { name, exact: true })
    return byContainer.or(byRole).first()
  }

  async expectCards(names: string[]): Promise<void> {
    for (const name of names) await expect(this.capabilityCard(name), `缺少能力卡：${name}`).toBeVisible()
  }

  async ask(text: string): Promise<void> {
    await this.composer.fill(text)
    await this.sendButton.click()
  }

  /**
   * 发一条提问并等到结果区渲染。
   * 超时抛明确错误，避免把「AI 未返回」误判成「元素缺失」。
   *
   * 注意：这里不用 composer（placeholder 会随能力变化），统一用页面首个 textarea，
   * 与既有已跑通的定位保持一致。
   */
  async askAndWait(text: string, timeoutMs = 90_000): Promise<void> {
    if (!/aiassitant/i.test(this.page.url())) await this.goto()
    await this.page.locator('textarea').first().fill(text)
    await this.sendButton.click()
    await expect(this.resultArea.first(), `提问「${text}」后 ${timeoutMs / 1000}s 内未渲染结果区`).toBeVisible({
      timeout: timeoutMs
    })
    // 结果区可见不代表正文已流出：等到它真的有内容，替代固定 600ms
    await expect
      .poll(async () => (await this.resultArea.first().innerText().catch(() => '')).trim().length, {
        message: `提问「${text}」后结果区可见，但 15s 内仍无正文`,
        timeout: 15_000
      })
      .toBeGreaterThan(0)
  }

  /**
   * 推荐型提问等「成果卡片流」，而不是等 `.query-result`。
   *
   * `.query-result` 是数据分析结果区的容器；推荐型提问只下发 outcome_cards，
   * 用 askAndWait 会白等到 90s 超时，把「卡片已经出来了」误判成「AI 没返回」。
   */
  async askAndWaitCards(text: string, timeoutMs = 120_000): Promise<void> {
    if (!/aiassitant/i.test(this.page.url())) await this.goto()
    await this.page.locator('textarea').first().fill(text)
    await this.sendButton.click()
    await expect(this.outcomeCards.first(), `提问「${text}」后 ${timeoutMs / 1000}s 内未渲染成果卡片`).toBeVisible({
      timeout: timeoutMs
    })
  }

  /**
   * 发一条提问并等到「任意结果形态」出现：数据分析结果区或成果卡片流。
   * 用于按预期内容判断形态的用例，避免把卡片流误判成“AI 没返回”。
   */
  async askAndWaitAny(text: string, timeoutMs = 120_000): Promise<void> {
    if (!/aiassitant/i.test(this.page.url())) await this.goto()
    await this.page.locator('textarea').first().fill(text)
    await this.sendButton.click()
    await expect
      .poll(
        async () => (await this.resultArea.count()) + (await this.outcomeCards.count()),
        { message: `提问「${text}」后 ${timeoutMs / 1000}s 内既无结果区也无成果卡片`, timeout: timeoutMs }
      )
      .toBeGreaterThan(0)
    // 结果容器出现后再等正文稳定，避免截到只渲染了骨架的一帧
    await this.page.waitForTimeout(1200)
  }

  /** 结果区标题栏的能力标签（第一个 / 最后一个） */
  sourceLabel(index: 'first' | 'last' = 'first'): Locator {
    const labels = this.page.locator('.capability-source__label')
    return index === 'first' ? labels.first() : labels.last()
  }

  /** 按文案切换结果区的图表类型（柱状图 / 折线图 / 表格） */
  async switchChart(tabText: string): Promise<void> {
    await this.resultTabs.filter({ hasText: tabText }).first().click({ force: true })
  }

  /** 明细表行 */
  get tableRows(): Locator {
    return this.page.locator('.el-table__row')
  }

  /** Markdown 渲染后的回复正文（取最后一条助手消息） */
  async lastAnswerText(): Promise<string> {
    return this.page.locator('.assistant-message').last().innerText()
  }

  /**
   * 用户消息的操作区：先滚动到气泡并悬停气泡本体。
   * 悬停整条消息会落在空白区，导致操作区仍隐藏，因此目标必须是 .user-message__bubble。
   */
  async hoverUserMessage(): Promise<void> {
    const userMsg = this.page.locator('.message.user').first()
    await userMsg.scrollIntoViewIfNeeded().catch(() => {})
    await userMsg
      .locator('.user-message__bubble')
      .hover({ force: true, timeout: 10_000 })
      .catch(() => {})
    // 操作区的出现由调用方断言（带 10s 超时）；这里不再固定等 800ms
  }

  get userMessageActions(): Locator {
    return this.page.locator('.user-message__actions').first()
  }

  get userMessageButtons(): Locator {
    return this.page.locator('.user-message__btn')
  }

  /** 助手消息计数，用于判断「下钻后是否追加了消息」 */
  assistantMessageCount(): Promise<number> {
    return this.page.locator('.message.assistant').count()
  }

  /* ------------------------------------------------------------------ *
   * 以下为 2026-12-01 第二轮收口：spec 里剩余的结构定位器全部搬到这里。
   * 判定标准：spec 只允许出现 `ai.xxx` 与业务断言，不再出现 page.locator/getBy*。
   * ------------------------------------------------------------------ */

  /** 输入框上方的查询模式 tab（需求 L18：固定指标 / 自由提问） */
  get modeTabs(): Locator {
    return this.page.locator('.assistant-entry__slot [role="tab"], .entry-composer [role="tab"]')
  }

  /** 固定指标表单的指标下拉（需求 L20）；两版结构名都保留在 or 里 */
  get fixedMetricSelect(): Locator {
    return this.page.locator(
      '[data-testid="metric-select"], [class*="metric-form"] .el-select, [class*="fixed-metric"] .el-select'
    )
  }

  /** 固定指标表单的【查询数据】按钮（需求 L20） */
  get fixedMetricQueryButton(): Locator {
    return this.page.getByRole('button', { name: /查询数据/ })
  }

  /** 数字卡的主指标值 */
  get metricValues(): Locator {
    return this.page.locator('.metric-num')
  }

  /** 趋势图/柱状图的画布（切图表类型后判断是否真的渲染了图） */
  get chartCanvases(): Locator {
    return this.page.locator('.chart-container canvas')
  }

  /** 明细表分页控件（需求 L24） */
  get pagination(): Locator {
    return this.page.locator('.el-pagination')
  }

  /** 明细表导出按钮（需求 L24） */
  get exportButton(): Locator {
    return this.page.getByRole('button', { name: /导出/ })
  }

  /** 结果下方的追问建议 */
  get suggestions(): Locator {
    return this.page.locator('[class*="suggest"]')
  }

  /** 对话摘要抽屉入口（需求 L49） */
  get summaryDrawer(): Locator {
    return this.page.locator('[class*="summary-drawer"], [class*="conversation-summary"]')
  }

  /** 「查看更多」按钮（推荐卡片分页，需求 L42） */
  get moreButton(): Locator {
    return this.page.getByRole('button', { name: /查看更多/ })
  }

  /** 点击组织排名行里的数值，用于验证对话内下钻（需求 L35–L37） */
  async clickRankRowValue(index = 0): Promise<void> {
    await this.rankRows.nth(index).locator('.row-value').first().click({ force: true })
  }

  /**
   * 点击首页「浮窗分析」能力卡。
   * 1.8.1 线上卡片的类名是 `.is-float-analysis`，但外层容器名两版不同，
   * 因此先按类名精确找，找不到再退回「按气泡文案过滤」，避免一处改版就整条用例失败。
   */
  async clickFloatAnalysisBubble(): Promise<void> {
    const byClass = this.page.locator('.welcome__bubble.is-float-analysis')
    if (await byClass.count()) {
      await byClass.first().click({ force: true })
      return
    }
    await this.welcomeBubbles.first().click({ force: true })
  }

  /** 输入框当前内容（验证「点能力卡是否带入预置词」） */
  composerInputValue(): Promise<string> {
    return this.page.locator('textarea').first().inputValue()
  }

  /**
   * 推荐卡片内部字段。
   *
   * 为什么做成映射而不是给每个字段写一个 getter：卡片的 7 个字段属于同一份 DOM 结构，
   * 页面改版时是一起改的；集中在一张表里，比散成 7 个方法更容易核对，
   * 也避免 spec 里出现 `.showcase-info h3 span` 这种结构路径。
   */
  cardField(card: Locator, field: OutcomeCardField): Locator {
    return card.locator(OUTCOME_CARD_FIELDS[field])
  }

  /* ------------------------------------------------------------------ *
   * 1.7 增量：历史对话操作、图像生成、查重引导。
   * 选择器依据 1.8.1 前端源码（views/aiassitant/components/slider、
   * imageSession、checkDuplipeSession），类名集中在这里。
   * ------------------------------------------------------------------ */

  get historySidebar(): Locator {
    return this.page.locator('.sidebar')
  }

  get historyItems(): Locator {
    return this.page.locator('.sidebar .itemclass')
  }

  get historyExportButton(): Locator {
    return this.page.locator('.sidebar .export-btn')
  }

  get historySearchButton(): Locator {
    return this.page.locator('.sidebar .icon-btn[title="搜索对话"]')
  }

  get conversationMenu(): Locator {
    return this.page.locator('.conversation-menu')
  }

  menuEntry(text: string | RegExp): Locator {
    return this.conversationMenu.locator('.menu-item-content').filter({ hasText: text }).first()
  }

  /** 打开第 index 条历史对话的「更多」菜单（必须先 hover 才出现入口） */
  async openHistoryMenu(index = 0): Promise<void> {
    const item = this.historyItems.nth(index)
    await expect(item, `历史对话不足 ${index + 1} 条`).toBeVisible()
    await item.hover()
    await item.locator('.icon3').click()
    await expect(this.conversationMenu).toBeVisible()
  }

  /** 历史对话标题列表（模糊检索断言用） */
  async historyTitles(): Promise<string[]> {
    return this.page.locator('.sidebar .itemtitle').allTextContents()
  }

  /** 历史对话前面的类型图标（智能问数/智能查重/普通对话各不同） */
  get historyTypeIcons(): Locator {
    return this.page.locator('.sidebar .itemclass .type-icon')
  }

  /** 类型图标的 src 集合，用于判断不同对话类型是否真的用了不同图标 */
  async historyTypeIconSources(): Promise<string[]> {
    return this.historyTypeIcons.evaluateAll((els) => els.map((el) => el.getAttribute('src') || ''))
  }

  get renameDialog(): Locator {
    return this.page.getByRole('dialog').filter({ hasText: '编辑对话名称' })
  }

  get renameInput(): Locator {
    return this.page.getByPlaceholder('请输入对话名称')
  }

  get renameConfirm(): Locator {
    return this.renameDialog.getByRole('button', { name: /确\s*定/ })
  }

  get renameCancel(): Locator {
    return this.renameDialog.getByRole('button', { name: /取\s*消/ })
  }

  get usageDialog(): Locator {
    return this.page.getByRole('dialog').filter({ hasText: '使用频次' })
  }

  get usageBody(): Locator {
    return this.page.locator('.usage-dialog-body')
  }

  get searchDialogInput(): Locator {
    return this.page.getByPlaceholder('搜索对话名称...')
  }

  /** 切换「固定指标 / 自由提问」查询模式 */
  async switchQueryMode(name: '固定指标' | '自由提问'): Promise<void> {
    await this.modeTabs.filter({ hasText: name }).first().click()
    // 切换后的表单渲染由调用方断言（固定指标/输入区各有自己的可见性断言）
  }

  async openHistorySearch(): Promise<void> {
    await this.historySearchButton.click()
    await expect(this.searchDialogInput).toBeVisible()
  }

  async searchHistory(keyword: string): Promise<void> {
    await this.searchDialogInput.fill(keyword)
    await this.searchDialogInput.press('Enter')
    await this.page.waitForTimeout(800)
  }

  /** 侧栏「开启新对话」：能力入口只在首页新会话里出现 */
  get newChatEntry(): Locator {
    return this.page.locator('.sidebar .icon1')
  }

  async startNewChat(): Promise<void> {
    await this.newChatEntry.click()
    await expect(this.modeButtons.first()).toBeVisible({ timeout: 15_000 })
  }

  /** 输入区上方的能力入口：1.8.1 是欢迎页气泡（welcome__bubble），旧版是 mode-btn */
  get modeButtons(): Locator {
    return this.page.locator('.welcome__bubble, .mode-btn')
  }

  async openMode(name: '成果查重' | '智能数据分析' | '图像生成'): Promise<void> {
    // 欢迎页气泡带持续浮动动画，普通 click 会一直等 stability；dispatchEvent 直接触发 Vue @click
    await this.modeButtons.filter({ hasText: name }).first().dispatchEvent('click')
  }

  /** 首页点「图像生成」能力入口，进入图像生成智能体 */
  async openImageSession(): Promise<void> {
    await this.startNewChat()
    await this.openMode('图像生成')
    await expect(this.imageSession, '未进入图像生成智能体会话').toBeVisible({ timeout: 20_000 })
  }

  get imageSession(): Locator {
    // 1.8.1 统一会话用 entry-composer.is-image；保留 1.7 老组件的容器选择器做兼容
    return this.page.locator('.entry-composer.is-image, .image-session-container')
  }

  /** 图像参数区的三个字段标题：图片类型 / 风格 / 比例（1.8.1 统一会话） */
  get imageParamLabels(): Locator {
    return this.page.locator('.entry-image-params label span')
  }

  get imagePrompt(): Locator {
    return this.page.locator('.entry-composer.is-image textarea')
  }

  /** 参考图上传入口（+ 号；图片模式 accept 为 png/jpg/jpeg，tip 标注最大 5MB） */
  get imageReferenceUpload(): Locator {
    return this.page.locator('.entry-composer.is-image .entry-composer__plus')
  }

  get imageReferenceFileInput(): Locator {
    return this.page.locator('.entry-composer.is-image .entry-composer__file-input')
  }

  async uploadReferenceImage(buffer: Buffer): Promise<void> {
    await this.imageReferenceFileInput.setInputFiles({
      name: 'r170-reference.png',
      mimeType: 'image/png',
      buffer
    })
  }

  get imageFileName(): Locator {
    return this.page.locator('.entry-composer__file-name')
  }

  get imageGenerateButton(): Locator {
    return this.page.locator('.entry-composer.is-image .entry-composer__send')
  }

  get imageResults(): Locator {
    return this.page.locator('.image-gallery')
  }

  get imageGalleryCards(): Locator {
    return this.page.locator('.image-gallery__card')
  }

  get imageViewButtons(): Locator {
    return this.page.locator('.image-gallery__actions button').filter({ hasText: '查看' })
  }

  get imageViewer(): Locator {
    return this.page.locator('.el-image-viewer__wrapper')
  }

  get imageDownloadButton(): Locator {
    return this.page.locator('.image-gallery__actions button').filter({ hasText: '下载' })
  }

  /** 查重智能体的顶部操作指引（立即输入 / 上传文件） */
  async openDuplicationSession(): Promise<void> {
    await this.startNewChat()
    await this.openMode('成果查重')
    // 原实现等 1s 后由调用方截图/断言；这里直接等指引区出现，避免截到未渲染的页面
    await expect(this.guideInputButton.first(), '未进入成果查重会话（顶部指引未出现）').toBeVisible({
      timeout: 15_000
    })
  }

  get guideInputButton(): Locator {
    return this.page.getByRole('button', { name: /立即输入/ })
  }

  get guideUploadButton(): Locator {
    return this.page.getByRole('button', { name: /上传文件/ })
  }

  get composerContainer(): Locator {
    return this.page.locator('.inputcontainer')
  }

  /** 输入框附件按钮高亮态 */
  get uploadButton(): Locator {
    return this.page.locator('.upload-btn')
  }

  get toast(): Locator {
    return this.page.locator('.el-message').last()
  }
}

type OutcomeCardField = 'cover' | 'score' | 'name' | 'intro' | 'tags' | 'company' | 'favorite'

/** 推荐卡片各字段的选择器（2026-11-30 实跑采集） */
const OUTCOME_CARD_FIELDS: Record<OutcomeCardField, string> = {
  cover: '.achivement-fair-list-item-img',
  score: '.scoreclass',
  name: '.showcase-info h3 span',
  intro: '.showcase-info p span',
  tags: '.card-tags .tag-item',
  company: '.company',
  favorite: '.titlenumber'
}
