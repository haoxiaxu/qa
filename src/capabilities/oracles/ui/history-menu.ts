import { expect } from '@playwright/test'
import { shouldContainAll } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.historyMenu —— 近期对话分组与「更多」菜单项齐全。
 *
 * 对应用例：AI-010（P2）
 * 用例预期：「按今天/昨天/更早分组」/「更多菜单含置顶、重命名、创建快捷方式、使用频次、删除」。
 *
 * 旧实现只断言「有历史条目 + 菜单能打开」，菜单项一条都没核对 —— 用例的核心内容没被验证。
 * 分组名属环境数据（新环境可能只有「今天」），因此按「已出现分组中命中 ≥1 个期望分组」判定，
 * 并把实际分组带进失败信息，避免因样本为空就误报产品缺陷。
 */
export async function historyMenu(
  pages: UiOraclePages,
  spec: { requireGroups: string[]; requireMenuItems: string[] },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()

  const groups = (await assistant.historyGroupTitles()).map((g) => g.trim()).filter(Boolean)
  if (groups.length) {
    const hit = groups.filter((g) => spec.requireGroups.some((want) => g.includes(want)))
    expect
      .soft(hit.length, `${meta.id} 历史对话分组未命中期望分组（期望含：${spec.requireGroups.join('/')}；实际：${groups.join('/')}）`)
      .toBeGreaterThan(0)
  } else {
    // 新会话列表为空时不给假通过：明确标为「分组未渲染」缺口，由人工确认是样本问题还是缺陷
    expect.soft(groups.length, `${meta.id} 侧栏未渲染任何历史对话分组`).toBeGreaterThan(0)
  }

  if (!(await assistant.historyItems.count())) {
    expect.soft(false, `${meta.id} 侧栏没有任何历史对话，「更多」菜单无法验证（需先有历史会话）`).toBe(true)
    return
  }

  await assistant.openHistoryMenu(0)
  await expect(assistant.conversationMenu, `${meta.id} 更多菜单未打开`).toBeVisible()
  const items = await assistant.conversationMenuItems()
  shouldContainAll(items, spec.requireMenuItems, `${meta.id} 更多菜单项不齐（实际：${items.join('/')}）`)
}
