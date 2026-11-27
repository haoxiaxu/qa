import type { Page } from '@playwright/test'

/**
 * 点击成果集市列表第一个可见卡片。
 *
 * 集市卡片是整屏轮播：只有 `.is-active` 那张在视口内，且跳转与 card_click 埋点
 * 都绑在卡片标题 `.title1` 上。点整卡（`.el-carousel__item`）既可能落在视口外，
 * 也不会触发标题上的 click handler —— 这是 MK-02/MK-03/RL-01/DT-01 反复红的根因。
 */
export async function clickFirstCard(page: Page): Promise<boolean> {
  const activeTitle = page.locator('.el-carousel__item.is-active .title1').first()
  // 列表数据由接口异步回填，gotoApp 只保证统计区骨架出现，卡片可能还没渲染；
  // 先有界等待，再判定「有无卡片」，避免把慢渲染误判成「无入口」而挂起。
  await activeTitle.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
  if (await activeTitle.isVisible().catch(() => false)) {
    await activeTitle.scrollIntoViewIfNeeded().catch(() => {})
    await activeTitle.click({ timeout: 8000 }).catch(() => {})
    return true
  }

  // 非轮播结构（单列卡片）兜底，同样点标题
  const anyTitle = page.locator('.contentitem .title1, .el-carousel__item .title1').first()
  if (await anyTitle.isVisible().catch(() => false)) {
    await anyTitle.click({ timeout: 8000 }).catch(() => {})
    return true
  }
  return false
}
