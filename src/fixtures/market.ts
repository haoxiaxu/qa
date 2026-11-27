import type { Page } from '@playwright/test'
import { MarketPage } from '../pages/market.page'

/**
 * 兼容入口：历史脚本仍在用这两个函数。
 * 新用例直接用 `new MarketPage(page)`，不再从这里导入。
 */
export async function clickFirstCard(page: Page): Promise<boolean> {
  return new MarketPage(page).clickFirstCard()
}

export async function requireFirstCard(page: Page): Promise<void> {
  return new MarketPage(page).requireFirstCard()
}
