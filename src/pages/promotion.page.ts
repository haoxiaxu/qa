import { expect, type Locator, type Page } from '@playwright/test'
import { BasePage } from './base.page'

/**
 * 成果推广页（1.7-3.4）。
 *
 * 只负责「怎么找」：统计区、活动卡片、检索框、进入入口。断言口径在
 * src/capabilities/oracles/ui/promotion-*.ts —— 页面类不得出现 expect(业务语义)。
 */
export class PromotionPage extends BasePage {
  readonly body: Locator
  readonly enterActivityButtons: Locator
  readonly searchBox: Locator
  readonly resetButton: Locator
  /** 统计区（活动宣传数 / 总浏览量 等） */
  readonly statCards: Locator
  /** 活动卡片：以「进入活动」按钮为一卡的锚点，向上取到卡片容器 */
  readonly activityCards: Locator
  /** 列表接口响应计数：检索/重置后等它增长，替代固定 1.2–1.5s */
  private listResponses = 0

  constructor(page: Page) {
    super(page)
    this.body = page.locator('body')
    this.enterActivityButtons = page.getByRole('button', { name: '进入活动' })
    this.searchBox = page.getByPlaceholder('请输入标题等关键词进行检索')
    // 「重 置」中间有空格，不能按 accessible name 精确匹配
    this.resetButton = page.locator('button', { hasText: /重\s*置/ }).first()
    this.statCards = page.locator(
      '[class*="stat"], [class*="Stat"], [class*="count"], [class*="Count"], [class*="overview"], [class*="Overview"]'
    )
    this.activityCards = page.locator(
      '[class*="activity"], [class*="Activity"], [class*="card"], [class*="Card"]'
    ).filter({ has: this.enterActivityButtons })

    page.on('response', (r) => {
      const url = r.url()
      if (!/\/api\//.test(url)) return
      if (!/activity|promotion|record|program/i.test(url)) return
      this.listResponses += 1
    })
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

  /** 统计区文本（一次取全，避免逐卡多次打 DOM） */
  async statsText(): Promise<string> {
    if (!(await this.statCards.count())) return ''
    return (await this.statCards.allInnerTexts()).join('\n')
  }

  /** 列表是否已渲染出至少一条活动 */
  async hasActivities(): Promise<boolean> {
    return (await this.activityCount()) > 0
  }

  /** 当前列表里的全部活动卡片标题候选（取卡片内第一个标题样式的文本） */
  async activityTitles(): Promise<string[]> {
    const n = await this.activityCount()
    const titles: string[] = []
    for (let i = 0; i < n; i++) {
      const card = this.activityCards.nth(i)
      const title = await card
        .locator('[class*="title"], [class*="Title"]')
        .first()
        .innerText()
        .catch(() => '')
      titles.push(title.trim())
    }
    return titles
  }

  /** 取第 index 张活动的可视文本（字段完整性断言用） */
  async activityCardText(index = 0): Promise<string> {
    const card = this.activityCards.nth(index)
    await expect(card, `活动列表没有第 ${index + 1} 张卡片`).toBeVisible({ timeout: 10_000 })
    return card.innerText()
  }

  /** 第 index 张活动的「进入活动」是否可点 */
  async enterButtonEnabled(index = 0): Promise<boolean> {
    const btn = this.enterActivityButtons.nth(index)
    return (await btn.count()) > 0 && btn.isEnabled()
  }

  /** 用现有第一条活动的标题片段做检索词（数据驱动：不写死活动名） */
  async firstActivityKeyword(len = 4): Promise<string> {
    const titles = await this.activityTitles()
    const title = titles.find((t) => t.trim().length > 0) ?? ''
    return title.slice(0, len)
  }

  /**
   * 列表第一条活动的 recordId 与标题。
   * recordId 依次从「进入活动」按钮的 data-* / href 里找，找不到返回空串 ——
   * 由解释器报「用例前提缺失」，而不是在这里猜一个值。
   */
  async firstActivityRecord(): Promise<{ recordId: string; title: string }> {
    const btn = this.enterActivityButtons.first()
    const recordId = await btn.evaluate((el) => {
      const attrs = ['data-record-id', 'data-recordid', 'data-id', 'recordid', 'data-activity-id']
      for (const a of attrs) {
        const v = el.getAttribute(a)
        if (v && /^\d+$/.test(v)) return v
      }
      const href = el.getAttribute('href') || el.closest('a')?.getAttribute('href') || ''
      const m = /recordId=(\d+)/i.exec(href)
      return m ? m[1] : ''
    })
    const titles = await this.activityTitles()
    return { recordId, title: (titles[0] || '').trim() }
  }

  async openFirstActivity(): Promise<void> {
    const first = this.enterActivityButtons.first()
    await first.click()
  }

  /** 关键词检索（回车提交），返回检索后的活动数 */
  async search(keyword: string): Promise<void> {
    const before = this.listResponses
    await this.searchBox.fill(keyword)
    await this.searchBox.press('Enter')
    await this.waitListRefresh(before, '检索')
  }

  /** 点击【重置】，恢复列表 */
  async reset(): Promise<void> {
    const before = this.listResponses
    await this.resetButton.click()
    await this.waitListRefresh(before, '重置')
  }

  private async waitListRefresh(before: number, action: string): Promise<void> {
    await expect
      .poll(() => this.listResponses, {
        message: `点击【${action}】后列表接口未响应（此前 ${before} 次）`,
        timeout: 8_000
      })
      .toBeGreaterThan(before)
  }
}
