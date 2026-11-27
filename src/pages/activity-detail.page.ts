import { type Locator, type Page } from '@playwright/test'
import { FIXTURES } from '../fixtures/samples'
import { BasePage } from './base.page'

/**
 * 活动详情页。当前只集中已校准过的入口，缺入口仍由用例按 blocked 语义判定。
 */
export class ActivityDetailPage extends BasePage {
  readonly activityId: string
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

  get path(): string {
    return `/promotionManage/detail?recordId=${this.activityId}&fromManage=1`
  }

  async goto(path = this.path): Promise<void> {
    await this.open(path)
  }
}
