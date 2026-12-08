import { expect, type Locator, type Page } from '@playwright/test'
import { BasePage } from './base.page'

/**
 * AI 助手页面对象 —— 本页所有 DOM 知识的唯一定位。
 *
 *
 * 三条硬规则（评审整改要求，别在断言层破例）：
 *   1) 选择器只写在本文件；capabilities 只调方法。
 *   2) 读值方法返回业务语义类型（string / number / boolean / string[]），不把 Locator 往外递。
 *   3) 等待一律 expect / expect.poll，不用 pause 猜时间。
 */

/** 推荐卡片字段：与 DOM 一一对应，页面改版时一起改 */
export type OutcomeCardField = 'cover' | 'badge' | 'score' | 'name' | 'intro' | 'tags' | 'company' | 'favorite'

/**
 * 卡片字段选择器表（集中维护）。
 *
 * badge 用「或」写法：1.8.1 线上首屏卡片实测未渲染「甄选」角标，
 * 是否属缺陷由用例判定，这里只负责「找得到就返回」，不能因为找不到就抛错。
 */
const OUTCOME_CARD_FIELDS: Record<OutcomeCardField, string> = {
  cover: '.achivement-fair-list-item-img',
  badge: '.zhenxuan-badge, .card-badge, .showcase-seal',
  score: '.scoreclass',
  name: '.showcase-info h3 span',
  intro: '.showcase-info p span',
  tags: '.card-tags .tag-item',
  company: '.company',
  favorite: '.titlenumber'
}

/** 一次提问的结果形态：卡片流 / 数据分析结果区 / 两者皆无 */
export type ReplyShape = 'cards' | 'analysis' | 'none'

/** 首页三条能力气泡（1.8.1 固定三项） */
export type CapabilityName = '成果查重' | '智能数据分析' | '图像生成'

/** 首页输入框的默认占位（未选能力时） */
const DEFAULT_PLACEHOLDER = '请描述您的需求，或点击上方卡片直接体验'

export class AiAssistantPage extends BasePage {
  // ── 容器 ────────────────────────────────────────────────────────────
  /** 会话区：首页态带 is-entry，回复态没有 */
  readonly session: Locator

  // ── 首页 ────────────────────────────────────────────────────────────
  /** 科小创立体形象（`.welcome__mascot` 是主视觉，`.welcome__logo` 是带 alt 的同款图） */
  readonly mascot: Locator
  /** 引导文案 */
  readonly welcomeCaption: Locator
  /** 三条能力气泡 */
  readonly welcomeBubbles: Locator

  // ── 输入区 ──────────────────────────────────────────────────────────
  readonly composer: Locator
  readonly composerTextarea: Locator
  readonly sendButton: Locator
  /** 附件「+」：1.8.1 是 label 包着 hidden input，不是 button */
  readonly uploadButton: Locator
  readonly fileInput: Locator
  /** 【当前能力】下拉 */
  readonly capabilitySelect: Locator
  readonly capabilityLabel: Locator
  /** 输入框内的【取消】（取消预置词） */
  readonly cancelPresetButton: Locator

  // ── 回复区 ──────────────────────────────────────────────────────────
  /** 结果区（数据分析 / 查询结果容器） */
  readonly resultArea: Locator
  /** 卡片流容器 */
  readonly outcomeCardsBlock: Locator
  /** 单张成果卡片 */
  readonly outcomeCards: Locator
  /** 【查看更多 · 剩余 N 项】 */
  readonly moreButton: Locator
  /** 回复正文（Markdown / 纯文本） */
  readonly assistantMarkdown: Locator

  // ── 侧栏 ────────────────────────────────────────────────────────────
  readonly historySidebar: Locator
  readonly historyItems: Locator
  readonly recentTitle: Locator

  constructor(page: Page) {
    super(page)

    this.session = page.locator('.unified-session')

    this.mascot = page.locator('.welcome__mascot, .welcome__logo[alt="科小创"]')
    this.welcomeCaption = page.locator('.welcome__caption')
    this.welcomeBubbles = page.locator('.welcome__bubble')

    // 输入框：首页与回复态各有一个 composer，占位文案随能力变化，
    // 因此选择器落在容器上，不依赖 placeholder。
    this.composer = page.locator('.entry-composer').first()
    this.composerTextarea = page.locator('.entry-composer textarea').first()
    this.sendButton = page.locator('.entry-composer__send').first()
    this.uploadButton = page.locator('.entry-composer__plus').first()
    this.fileInput = page.locator('.entry-composer__file-input').first()
    this.capabilitySelect = page.locator('.entry-composer').first().locator('.capability-select')
    this.capabilityLabel = this.capabilitySelect.locator('.capability-select__label')
    this.cancelPresetButton = page.locator('.entry-composer__cancel').first()

    this.resultArea = page.locator('.query-result')
    this.outcomeCardsBlock = page.locator('.outcome-cards')
    this.outcomeCards = page.locator('.outcome-cards__grid .achivement-fair-list-item')
    this.moreButton = page.locator('.outcome-cards__more')
    this.assistantMarkdown = page.locator('.assistant-message .markdown-body, .assistant-message .message-text')

    this.historySidebar = page.locator('.sidebar')
    this.historyItems = page.locator('.sidebar .itemclass')
    this.recentTitle = page.locator('.recent-conversations-header .recent-title')
  }

  async goto(): Promise<void> {
    await this.open('/aiassitant', async () => {
      await expect(this.page).toHaveTitle(/AI助手/)
      // 首页与回复态的输入区都在，等它出现即代表会话壳已就绪
      await expect(this.composerTextarea, 'AI助手页未渲染输入区').toBeVisible({ timeout: 30_000 })
    })
  }

  // ──────────────────────────────────────────────────────────────────
  // 首页：新对话 / 形象 / 气泡
  // ──────────────────────────────────────────────────────────────────

  /** 侧栏「开启新对话」（`.icon1`，是 div 不是 button，且紧邻破坏性的 `.icon2`） */
  get newChatEntry(): Locator {
    return this.page.locator('.sidebar .middle .icon1')
  }

  /**
   * 回到「首页 / 新对话」态。
   *
   * 为什么必须显式做：1.8.1 打开 `/aiassitant` 会**恢复上次会话**（实跑取证里首屏是
   * 一个装满历史消息的旧会话，卡片流/结果区/侧栏都还是上次的），
   * 首页类断言若直接读页面，读到的是别的用例留下的现场。
   */
  async startNewChat(): Promise<void> {
    await expect(this.newChatEntry, '侧栏缺「开启新对话」入口').toBeVisible({ timeout: 20_000 })
    await this.newChatEntry.click()
    await expect(this.mascot.first(), '点击开启新对话后首页科小创形象未出现').toBeVisible({ timeout: 30_000 })
    await expect(this.composerTextarea).toBeEnabled({ timeout: 20_000 })
  }

  /** 打开 AI 助手并停在首页新对话态 */
  async gotoHome(): Promise<void> {
    await this.goto()
    await this.startNewChat()
  }

  /** 能力气泡（按钮），按文案定位 */
  capabilityCard(name: string): Locator {
    return this.welcomeBubbles.filter({ hasText: name }).first()
  }

  /** 当前被选中的气泡（用于「选中态互斥」断言） */
  get selectedBubbles(): Locator {
    return this.page.locator('.welcome__bubble.is-active')
  }

  /** 三能力气泡是否齐全（缺哪个由调用方组织错误信息） */
  async missingBubbles(names: string[]): Promise<string[]> {
    const missing: string[] = []
    for (const name of names) {
      if (!(await this.capabilityCard(name).isVisible().catch(() => false))) missing.push(name)
    }
    return missing
  }

  /** 首页是否已进入「新对话」态（无历史消息） */
  async isFreshSession(): Promise<boolean> {
    const messages = await this.page.locator('.timeline article.message').count()
    return messages === 0
  }

  /**
   * 点能力气泡切换能力。
   * 气泡有持续浮动动画，普通 click 会等 stability 超时；dispatchEvent 直接触发 Vue @click。
   */
  async openMode(name: CapabilityName): Promise<void> {
    await this.capabilityCard(name).dispatchEvent('click')
  }

  // ──────────────────────────────────────────────────────────────────
  // 输入区
  // ──────────────────────────────────────────────────────────────────

  /** 输入框当前内容 */
  composerInputValue(): Promise<string> {
    return this.composerTextarea.inputValue()
  }

  /** 输入框当前占位文案 */
  async composerPlaceholder(): Promise<string> {
    return (await this.composerTextarea.getAttribute('placeholder')) || DEFAULT_PLACEHOLDER
  }

  /** 输入区左侧【当前能力】下拉的当前展示值（未选时是「请选择」） */
  async currentCapabilityLabel(): Promise<string> {
    if (!(await this.capabilityLabel.count())) return ''
    return (await this.capabilityLabel.first().innerText()).replace(/\s+/g, '')
  }

  /** 输入区是否具备「当前能力」下拉 */
  async hasCapabilitySelect(): Promise<boolean> {
    return (await this.capabilitySelect.count()) > 0 && (await this.capabilitySelect.first().isVisible())
  }

  /** 输入区是否具备附件「+」入口 */
  async hasUploadEntry(): Promise<boolean> {
    return (await this.uploadButton.count()) > 0 && (await this.uploadButton.first().isVisible())
  }

  /** 输入区是否具备发送按钮 */
  async hasSendButton(): Promise<boolean> {
    return (await this.sendButton.count()) > 0 && (await this.sendButton.first().isVisible())
  }

  /** 直接点发送（预置词场景：输入框已有内容） */
  async send(): Promise<void> {
    await this.sendButton.click()
  }

  /** 清空输入框 */
  async clearComposer(): Promise<void> {
    await this.composerTextarea.fill('')
  }

  /** 覆盖输入框内容 */
  async editComposer(text: string): Promise<void> {
    await this.composerTextarea.fill(text)
  }

  /** 发一条提问（只发送，不等结果） */
  async ask(text: string): Promise<void> {
    await expect(this.composerTextarea, '输入框不可见，无法提问').toBeVisible({ timeout: 20_000 })
    await this.composerTextarea.fill(text)
    await expect(this.composerTextarea, '输入框未接收提问文本').toHaveValue(text)
    await this.send()
    await expect(
      this.page.locator('.timeline article.message.user').filter({ hasText: text.slice(0, 12) }).first(),
      `提问「${text.slice(0, 16)}」未出现在会话里（发送未生效）`
    ).toBeVisible({ timeout: 30_000 })
  }

  // ──────────────────────────────────────────────────────────────────
  // 提问 / 等待
  // ──────────────────────────────────────────────────────────────────

  /** 当前结果形态（不触发新提问） */
  async replyShape(): Promise<ReplyShape> {
    if ((await this.outcomeCards.count()) > 0) return 'cards'
    if ((await this.resultArea.count()) > 0) return 'analysis'
    return 'none'
  }

  /** 是否还在生成（`.skill-run-status` 是执行中状态条） */
  private async isRunning(): Promise<boolean> {
    return (await this.page.locator('.skill-run-status').count()) > 0
  }

  /**
   * 等「本次提问」的结果出现。
   *
   * 判据是 `基线 + 新增`，不是「页面里有没有」：1.8.1 会恢复上次会话，
   * 页面上本来就可能已经有一堆卡片/结果区，只看 count > 0 会让所有等待立即返回，
   * 从而把上一个用例的现场当成本次结果。
   *
   * 关于「提前判 none」：只有当**本次提问确实已经有一条助手回复**（回复数相对基线有增长）
   * 且已停止生成、却仍没有结果区/卡片时，才认为「这次回复不是卡片流」。
   * 早先的实现只判 `replyCount() > 0`，而历史会话里的助手消息也算数，
   * 于是模型还在生成、卡片还没挂载时就被误判成 none（AI-012 假红，同期 AI-013 却能取到卡片）。
   *
   * @param baseline ask() 之前记录的卡片数 / 结果区数 / 助手回复数
   */
  async waitForReply(
    baseline: { cards: number; results: number; replies?: number },
    timeoutMs = 180_000
  ): Promise<ReplyShape> {
    const baseReplies = baseline.replies ?? 0
    let shape: ReplyShape = 'none'
    await expect
      .poll(
        async () => {
          const cards = await this.outcomeCards.count()
          const results = await this.resultArea.count()
          if (cards > baseline.cards) shape = 'cards'
          else if (results > baseline.results) shape = 'analysis'
          if (shape !== 'none') return shape
          // 本次提问已有助手回复且生成已结束，却仍无结果区/卡片：按「未返回」判定
          const fresh = (await this.replyCount()) > baseReplies
          if (fresh && !(await this.isRunning())) return 'none'
          return 'pending'
        },
        {
          message: `${timeoutMs / 1000}s 内未等到本次提问的结果区或成果卡片`,
          timeout: timeoutMs,
          intervals: [500, 1000, 2000]
        }
      )
      .not.toBe('pending')
    return shape
  }

  /** 当前回复条数 */
  async replyCount(): Promise<number> {
    return this.page.locator('.timeline article.message.assistant').count()
  }

  /** 记下当前页面的结果基线，配合 waitForReply 使用 */
  async replyBaseline(): Promise<{ cards: number; results: number; replies: number }> {
    return {
      cards: await this.outcomeCards.count(),
      results: await this.resultArea.count(),
      replies: await this.replyCount()
    }
  }

  /** 发一条提问并等结果（卡片流或结果区皆可），返回实际形态 */
  async askAndWaitAny(text: string, timeoutMs = 180_000): Promise<ReplyShape> {
    if (!/aiassitant/i.test(this.page.url())) await this.gotoHome()
    const baseline = await this.replyBaseline()
    await this.ask(text)
    return this.waitForReply(baseline, timeoutMs)
  }

  /** 发一条提问并等成果卡片流出现 */
  async askAndWaitCards(text: string, timeoutMs = 180_000): Promise<void> {
    const shape = await this.askAndWaitAny(text, timeoutMs)
    expect(shape, `提问「${text.slice(0, 20)}」未返回成果卡片流（实际形态：${shape}）`).toBe('cards')
  }

  /** 等结果区有正文（结果区可见 ≠ 正文已流出） */
  async waitResultText(timeoutMs = 30_000): Promise<string> {
    const area = this.resultArea.last()
    await expect
      .poll(async () => (await area.innerText().catch(() => '')).trim().length, {
        message: `结果区可见，但 ${timeoutMs / 1000}s 内仍无正文`,
        timeout: timeoutMs
      })
      .toBeGreaterThan(0)
    return area.innerText()
  }

  /**
   * 发送后等「第一条助手回复」成形。
   * 保留这个方法名，是因为「点气泡 → 直接发送」的用例拿不到发送前的基线，
   * 只能等「出现助手回复」这个事件本身。
   */
  async waitFirstReply(timeoutMs = 180_000): Promise<ReplyShape> {
    let shape: ReplyShape = 'none'
    await expect
      .poll(
        async () => {
          if ((await this.outcomeCards.count()) > 0) shape = 'cards'
          else if ((await this.resultArea.count()) > 0) shape = 'analysis'
          else if ((await this.replyCount()) > 0 && !(await this.isRunning())) shape = 'none'
          else return 'pending'
          return shape
        },
        {
          message: `发送后 ${timeoutMs / 1000}s 内既无结果区也无成果卡片`,
          timeout: timeoutMs,
          intervals: [500, 1000, 2000]
        }
      )
      .not.toBe('pending')
    return shape
  }

  /** 回复条数（等价于 assistantMessageCount，保留旧名给已写好的断言） */
  assistantMessageCount(): Promise<number> {
    return this.replyCount()
  }

  /** 结果区顶部能力标签（first = 最早一条，last = 最新一条） */
  sourceLabel(index: 'first' | 'last' = 'first'): Locator {
    const labels = this.page.locator('.capability-source__label')
    return index === 'first' ? labels.first() : labels.last()
  }

  /** 零结果空态提示 */
  async emptyStateVisible(): Promise<boolean> {
    const empty = this.page.locator('.outcome-cards__empty, .el-empty, [class*="empty-state"], [class*="empty-result"]')
    if (!(await empty.count())) return false
    return empty.first().isVisible()
  }

  /** 页面内按可见文案定位的卡片/入口（用于「入口可见且可点击」类断言） */
  entry(name: string): Locator {
    return this.page.getByText(name, { exact: false }).first()
  }

  private navigationCount = 0

  /** 开始观察整页导航：之后用 navigationHappened() 判断是否发生整页刷新 */
  watchNavigation(): void {
    this.navigationCount = 0
    this.page.on('framenavigated', (frame) => {
      if (frame === this.page.mainFrame()) this.navigationCount += 1
    })
  }

  /** 自 watchNavigation() 以来是否发生整页刷新 */
  navigationHappened(): boolean {
    return this.navigationCount > 0
  }

  /** 回复正文（卡片字段 + 结果区正文 + Markdown），用于「回复是否体现修改」这类语义断言 */
  async replyText(): Promise<string> {
    const parts: string[] = []
    const cards = await this.outcomeCards.allInnerTexts()
    if (cards.length) parts.push(cards.join('\n'))
    const markdown = await this.assistantMarkdown.allInnerTexts().catch(() => [])
    parts.push(...markdown)
    const area = await this.resultArea.allInnerTexts().catch(() => [])
    parts.push(...area)
    return parts.join('\n')
  }

  /** 结果区顶部的能力标签（`.capability-source__label`：成果查重 / 智能数据分析 / 图像生成 …） */
  async sourceLabels(): Promise<string[]> {
    return (await this.page.locator('.capability-source__label').allInnerTexts()).map((t) => t.trim()).filter(Boolean)
  }

  /** 表格行（查询结果里的明细表） */
  get tableRows(): Locator {
    return this.page.locator('.query-result .el-table__row')
  }

  /** 用户提问气泡（第 index 条） */
  userBubble(index = 0): Locator {
    return this.page.locator('.timeline .user-message__bubble').nth(index)
  }

  /** 输入框里的「取消」是否出现（只在带入了预置词后出现） */
  async hasCancelPreset(): Promise<boolean> {
    return (await this.cancelPresetButton.count()) > 0 && (await this.cancelPresetButton.isVisible())
  }

  /** 当前是否处于「图片生成」能力（composer 带 is-image） */
  get imageSession(): Locator {
    return this.page.locator('.entry-composer.is-image')
  }

  /** 图像参数区标题（图片类型 / 风格 / 比例） */
  async imageParamLabelTexts(): Promise<string[]> {
    const texts = await this.page.locator('.entry-composer.is-image [class*="param"] label, .entry-composer.is-image .entry-image-params label').allInnerTexts()
    return texts.map((t) => t.trim()).filter(Boolean)
  }

  /** 当前是否处于「成果查重」能力（composer 带 is-check） */
  get duplicationSession(): Locator {
    return this.page.locator('.entry-composer.is-check')
  }

  // ──────────────────────────────────────────────────────────────────
  // 推荐卡片：读值
  // ──────────────────────────────────────────────────────────────────

  cardField(card: Locator, field: OutcomeCardField): Locator {
    return card.locator(OUTCOME_CARD_FIELDS[field])
  }

  /** 卡片名称列表 */
  async cardTitles(): Promise<string[]> {
    const n = await this.outcomeCards.count()
    const out: string[] = []
    for (let i = 0; i < n; i++) out.push(await this.cardFieldText(i, 'name'))
    return out
  }

  /** 卡片唯一键（名称 + 封面地址），用于「无重复」类断言 */
  async cardKeys(): Promise<string[]> {
    const n = await this.outcomeCards.count()
    const out: string[] = []
    for (let i = 0; i < n; i++) {
      const name = await this.cardFieldText(i, 'name')
      const cover = await this.cardField(this.outcomeCards.nth(i), 'cover').first().getAttribute('src').catch(() => '')
      out.push(`${name}@${cover || ''}`)
    }
    return out.filter(Boolean)
  }

  /** 点第 index 张卡片的非按钮区域（标题），返回点击前的 URL */
  async clickCard(index = 0): Promise<string> {
    const before = this.page.url()
    const target = this.cardField(this.outcomeCards.nth(index), 'name').first()
    if (await target.count()) await target.click()
    else await this.outcomeCards.nth(index).click()
    return before
  }

  /** 第 index 张卡片某个字段是否可见 */
  async isCardFieldVisible(index: number, field: OutcomeCardField): Promise<boolean> {
    const loc = this.cardField(this.outcomeCards.nth(index), field).first()
    if (!(await loc.count())) return false
    return loc.isVisible()
  }

  /** 第 index 张卡片某个字段的文本（不存在返回空串，便于一次拿全缺口） */
  async cardFieldText(index: number, field: OutcomeCardField): Promise<string> {
    const loc = this.cardField(this.outcomeCards.nth(index), field).first()
    if (!(await loc.count())) return ''
    return (await loc.innerText().catch(() => '')).trim()
  }

  /** 第 index 张卡片上被截断（省略号 / 溢出隐藏）的字段名 */
  async truncatedFields(index: number, fields: OutcomeCardField[]): Promise<OutcomeCardField[]> {
    const out: OutcomeCardField[] = []
    for (const field of fields) {
      const loc = this.cardField(this.outcomeCards.nth(index), field).first()
      if (!(await loc.count())) continue
      const isCut = await loc.evaluate((el) => {
        const style = getComputedStyle(el)
        const clamped = style.webkitLineClamp && style.webkitLineClamp !== 'none'
        return Boolean(clamped) || el.scrollHeight > el.clientHeight + 1
      })
      if (isCut) out.push(field)
    }
    return out
  }

  /** 第 index 张卡片简介实际行数 */
  async cardIntroLines(index: number): Promise<number> {
    const loc = this.cardField(this.outcomeCards.nth(index), 'intro').first()
    if (!(await loc.count())) return 0
    return loc.evaluate((el) => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight || '0') || 0
      if (!lineHeight) return 1
      return Math.round(el.getBoundingClientRect().height / lineHeight)
    })
  }

  /** 页面是否出现横向滚动条 */
  async hasHorizontalScroll(): Promise<boolean> {
    return this.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
  }

  /** 第 index 张卡片的收藏控件（数字所在节点） */
  favoriteButton(index = 0): Locator {
    return this.cardField(this.outcomeCards.nth(index), 'favorite').first()
  }

  /** 第 index 张卡片的收藏数 */
  async favoriteCount(index = 0): Promise<number> {
    const m = /\d+/.exec(await this.cardFieldText(index, 'favorite'))
    return m ? Number(m[0]) : NaN
  }

  /** 点收藏/取消收藏（同一控件），并等计数变化 */
  async toggleFavorite(index = 0): Promise<void> {
    const before = await this.favoriteCount(index)
    await this.favoriteButton(index).click()
    await expect
      .poll(() => this.favoriteCount(index), {
        message: `第 ${index + 1} 张卡片收藏数未变化（原 ${before}）`,
        timeout: 10_000
      })
      .not.toBe(before)
  }

  /** 点收藏/取消收藏，并等计数与图标状态同时落到期望值 */
  async toggleFavoriteUntil(index: number, expectedCount: number, expectedFavorited: boolean): Promise<void> {
    await this.favoriteButton(index).click()
    await expect
      .poll(async () => `${await this.favoriteCount(index)}|${await this.isFavorited(index)}`, {
        message: `第 ${index + 1} 张卡片收藏态未达到 期望计数=${expectedCount} / 期望已收藏=${expectedFavorited}`,
        timeout: 15_000
      })
      .toBe(`${expectedCount}|${expectedFavorited}`)
  }

  /** 第 index 张卡片的收藏图标是否为实心（已收藏） */
  async isFavorited(index = 0): Promise<boolean> {
    const loc = this.page.locator('.outcome-cards__grid .achivement-fair-list-item').nth(index).locator('.favorite').first()
    if (!(await loc.count())) return false
    return loc.evaluate((el) => {
      const cls = String(el.className || '')
      if (/active|selected|collected|is-on|is-active/.test(cls)) return true
      const img = el.querySelector('img')
      return Boolean(img && /collect_select|collected|solid|active/.test(img.getAttribute('src') || ''))
    })
  }

  /**
   * 点【查看更多】并等卡片数真的增加。
   * 1.8.1 的按钮文案是「查看更多 · 剩余 N 项」，按类名定位，不依赖剩余数。
   */
  async loadMore(): Promise<number> {
    const before = await this.outcomeCards.count()
    await expect(this.moreButton, '未出现【查看更多】按钮（可能结果已全部展示）').toBeVisible({ timeout: 15_000 })
    await this.moreButton.click()
    await expect
      .poll(() => this.outcomeCards.count(), {
        message: `点击查看更多后 30s 内卡片数未增加（原 ${before}）`,
        timeout: 30_000
      })
      .toBeGreaterThan(before)
    return (await this.outcomeCards.count()) - before
  }

  /** 【查看更多】是否可见 */
  async hasMoreButton(): Promise<boolean> {
    return this.moreButton.first().isVisible().catch(() => false)
  }

  /** 卡片流底部/空态提示文案 */
  async outcomeNoticeTexts(): Promise<string[]> {
    return (await this.page.locator('.outcome-cards__empty, .outcome-cards__limit, .outcome-cards__summary').allInnerTexts())
      .map((t) => t.trim())
      .filter(Boolean)
  }

  /**
   * 跑一次检索并返回「结果总数」。
   *
   * 为什么需要：用例表里的多条卡片类用例都带前置「检索结果总数>N」，
   * 前置不成立时（语料太少）继续断言只会产出与产品无关的红，必须先取到总数再决定。
   * 总数取自卡片流摘要「为您匹配到 N 项相关成果」或「查看更多 · 剩余 M 项」。
   */
  async resultTotal(prompt: string): Promise<number> {
    if ((await this.outcomeCards.count()) === 0) await this.askAndWaitAny(prompt)
    const shown = await this.outcomeCards.count()
    const notice = (await this.outcomeNoticeTexts()).join(' ')
    const matched = /匹配到\s*(\d+)\s*项/.exec(notice)
    if (matched) return Number(matched[1])
    const remain = /剩余\s*(\d+)\s*项/.exec(notice)
    if (remain) return shown + Number(remain[1])
    return shown
  }

  /** 重新加载当前页并等会话壳回来 */
  async reload(): Promise<void> {
    await this.page.reload({ waitUntil: 'domcontentloaded' })
    await expect(this.composerTextarea, '刷新后 AI 助手输入区未回来').toBeVisible({ timeout: 40_000 })
  }

  /**
   * 等一段观察窗口再确认「什么也没发生」（否定式断言的必备步骤）。
   * 这是等待，不是通过条件——判定仍由调用方的硬断言完成。
   */
  async waitNothingHappens(windowMs = 3_000): Promise<void> {
    await this.page.waitForTimeout(windowMs)
  }

  async goBack(): Promise<void> {
    await this.page.goBack({ waitUntil: 'domcontentloaded' })
  }

  /** 页面是否出现 500 / 堆栈字样 */
  async hasServerErrorText(): Promise<boolean> {
    const text = await this.pageText()
    return /Internal Server Error|java\.lang\.\w+Exception|at [\w.$]+\([\w.]+:\d+\)/.test(text)
  }

  // ──────────────────────────────────────────────────────────────────
  // 顶部资讯 / 消息菜单
  // ──────────────────────────────────────────────────────────────────

  /**
   * 顶部资讯条。
   * 实采：`.conentcontainer > .notice-bar`，内是 Element Plus 纵向轮播，
   * 每条 `.notice-bar__item > .notice-bar__title + .notice-bar__text`。
   */
  get newsSection(): Locator {
    return this.page.locator('.notice-bar')
  }

  /** 资讯条目（标题 + 正文） */
  async newsItems(): Promise<string[]> {
    const texts = await this.page.locator('.notice-bar__item').allInnerTexts()
    return texts.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean)
  }

  /** 资讯条是否可点击（存在可点的条目） */
  async newsClickable(): Promise<boolean> {
    const first = this.page.locator('.notice-bar__item').first()
    if (!(await first.count())) return false
    return first.isVisible()
  }

  /** 页面内是否出现某段文字（入口类断言用，避免猜选择器） */
  async hasText(text: string): Promise<boolean> {
    return (await this.page.getByText(text, { exact: false }).count()) > 0
  }

  // ──────────────────────────────────────────────────────────────────
  // 历史对话 / 侧栏
  // ──────────────────────────────────────────────────────────────────

  /** 历史对话的日期分组标题（今天 / 昨天 / 2026-12-04 …） */
  async historyGroupTitles(): Promise<string[]> {
    const texts = await this.page.locator('.sidebar .listcontainer .date-group .title').allInnerTexts()
    return texts.map((t) => t.trim()).filter(Boolean)
  }

  /** 历史对话标题列表 */
  async historyTitles(): Promise<string[]> {
    const texts = await this.page.locator('.sidebar .itemtitle').allInnerTexts()
    return texts.map((t) => t.trim()).filter(Boolean)
  }

  /** 「更多」菜单（hover 会话项后出现） */
  get conversationMenu(): Locator {
    return this.page.locator('.conversation-menu')
  }

  menuEntry(text: string | RegExp): Locator {
    return this.conversationMenu.locator('.menu-item-content').filter({ hasText: text }).first()
  }

  /** 打开第 index 条历史对话的「更多」菜单 */
  async openHistoryMenu(index = 0): Promise<void> {
    const item = this.historyItems.nth(index)
    await expect(item, `历史对话不足 ${index + 1} 条`).toBeVisible({ timeout: 15_000 })
    await item.hover()
    await item.locator('.icon3').click()
    await expect(this.conversationMenu, '「更多」菜单未出现').toBeVisible({ timeout: 10_000 })
  }

  /** 更多菜单里的菜单项文案 */
  async conversationMenuItems(): Promise<string[]> {
    const texts = await this.conversationMenu.locator('.menu-item-content').allInnerTexts()
    return texts.map((t) => t.trim()).filter(Boolean)
  }

  get toast(): Locator {
    return this.page.locator('.el-message').last()
  }

  /** 当前出现的 toast 文案（没有 toast 返回空串） */
  async toastText(): Promise<string> {
    if (!(await this.toast.count())) return ''
    return (await this.toast.innerText().catch(() => '')).trim()
  }
}
