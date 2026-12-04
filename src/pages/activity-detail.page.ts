import { type Locator, type Page } from '@playwright/test'
import { FIXTURES } from '../fixtures/samples'
import { BasePage } from './base.page'

/**
 * 活动详情页。当前只集中已校准过的入口，缺入口仍由用例按 blocked 语义判定。
 */
export class ActivityDetailPage extends BasePage {
  readonly activityId: string
  readonly body: Locator
  readonly relatedCardTitles: Locator
  readonly refreshButton: Locator
  readonly likeEntry: Locator
  readonly dislikeEntry: Locator
  readonly commentBox: Locator
  readonly submitComment: Locator
  readonly commentExpand: Locator
  readonly applyEntry: Locator
  readonly feedbackEntry: Locator
  readonly sideTab: Locator

  constructor(page: Page, activityId = FIXTURES.activityId) {
    super(page)
    this.activityId = activityId
    this.body = page.locator('body')
    // 详情页关联成果卡片结构（实测 2026-11-30）：.prompt-item > .card-container > .content-container > .title
    this.relatedCardTitles = page.locator('.prompt-item .title')
    this.refreshButton = page.locator('.refresh-btn').first()
    this.likeEntry = page.getByText(/^点赞/).first()
    this.dislikeEntry = page.getByText(/^点踩/).first()
    this.commentBox = page.locator('textarea').filter({ hasNotText: '尊敬的用户' }).first()
    this.submitComment = page.getByRole('button', { name: '发表评论' })
    this.commentExpand = page.getByText(/展开更多|查看更多评论|查看全部/).first()
    this.applyEntry = page.getByText(/^我要申报|申报入口$/).first()
    this.feedbackEntry = page.getByText(/活动评价|评价活动/).first()
    this.sideTab = page.locator('.el-tabs__item').filter({ hasText: /AI助手|投稿|反馈/ }).first()
  }

  /** 关联成果卡片的标题（按标题定位，避免用 nth 绑死顺序） */
  relatedCard(title: string): Locator {
    return this.relatedCardTitles.filter({ hasText: title }).first()
  }

  /**
   * 点击关联成果卡片。
   * 必须点带跳转 handler 的 `.card-container`：点标题层不触发跳转（实测）。
   */
  async clickRelatedCard(title: string): Promise<void> {
    const card = this.relatedCard(title)
    await card.scrollIntoViewIfNeeded()
    const before = this.page.url()
    await this.page
      .locator('.prompt-item .card-container')
      .filter({ hasText: title })
      .first()
      .click({ force: true })
    // 该卡片可能只是展示态（PRM-04 会记录是否跳转），因此这里等「URL 变化」而不是固定 1s；
    // 未跳转时最多等 2s，跳转则立即返回。
    await this.page.waitForURL((u) => u.href !== before, { timeout: 2_000 }).catch(() => {})
  }

  get path(): string {
    return `/promotionManage/detail?recordId=${this.activityId}&fromManage=1`
  }

  async goto(path = this.path): Promise<void> {
    await this.open(path)
  }
}
