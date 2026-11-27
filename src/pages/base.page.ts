import type { Page } from '@playwright/test'
import { gotoApp } from '../fixtures/nav'

/**
 * Page Object 基类：只做“打开页面”这一件公共事。
 * 元素定位与页面动作放到各页面类里，spec 不再写 page.goto / page.locator。
 */
export abstract class BasePage {
  constructor(protected readonly page: Page) {}

  protected async open(path: string, anchor?: () => Promise<void>) {
    await gotoApp(this.page, path)
    if (anchor) await anchor()
  }
}
