import type { Page } from '@playwright/test'

/**
 * 点击成果集市列表第一个可见卡片。
 *
 * 集市卡片是整屏轮播：只有 `.is-active` 那张在视口内，且跳转与 card_click 埋点
 * 都绑在卡片标题 `.title1` 上。点整卡（`.el-carousel__item`）既可能落在视口外，
 * 也不会触发标题上的 click handler —— 这是 MK-02/MK-03/RL-01/DT-01 反复红的根因。
 *
 * 返回 false 仅表示「没有可见卡片」；点击动作本身失败会抛出，不再吞异常后返回 true。
 */
export async function clickFirstCard(page: Page): Promise<boolean> {
  const activeTitle = page.locator('.el-carousel__item.is-active .title1').first()
  // 列表数据由接口异步回填，gotoApp 只保证统计区骨架出现，卡片可能还没渲染。
  await activeTitle.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})

  if (await activeTitle.isVisible().catch(() => false)) {
    await activeTitle.scrollIntoViewIfNeeded()
    await activeTitle.click({ timeout: 8000 })
    await page.waitForTimeout(300)
    return true
  }

  // 非轮播结构（单列卡片）兜底，同样点标题。
  const anyTitle = page.locator('.contentitem .title1, .el-carousel__item .title1').first()
  if (await anyTitle.isVisible().catch(() => false)) {
    await anyTitle.scrollIntoViewIfNeeded()
    await anyTitle.click({ timeout: 8000 })
    await page.waitForTimeout(300)
    return true
  }

  return false
}

/**
 * 集市列表是本期承诺存在的功能：找不到可点击卡片属失败，不再作为「无入口」挂起。
 * 若确认是环境数据被清空，应在报告里记「环境阻塞」，而不是让用例静默跳过。
 */
export async function requireFirstCard(page: Page): Promise<void> {
  const clicked = await clickFirstCard(page)
  if (!clicked) {
    throw new Error('集市列表无可点击成果卡片：等待 10s 后 `.el-carousel__item.is-active .title1` 仍不可见')
  }
}
