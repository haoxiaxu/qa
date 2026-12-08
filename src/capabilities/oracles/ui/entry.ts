import { expect } from '@playwright/test'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.entry —— 首页顶部入口（资讯 + 指定入口）可见且可点击。
 *
 * 对应用例：AI-011（P2）
 * 用例预期：「顶部资讯内容可见且可点击」/「【已订阅报表】入口可见」/「入口跳转后报表列表可打开」。
 *
 * ══ 2026-12-07 口径修正（实跑取证）══
 * 「已订阅报表」在 1.8.1 **产品里不存在**：全部 424 个前端 chunk 里该文案只出现在
 * 一张 Figma 切图的注释（`id='AI助手-已订阅报表'`）中，首页实采 DOM 的快捷入口只有
 * 「推荐AI技术领域的成果」，`assistant-entry` 下没有任何订阅入口；
 * 需求文档 1.8.1 也没有「已订阅报表」这一条（全文检索命中 0）。
 * 因此 `entries` 允许为空 —— 此时只验证资讯条，入口部分不生成假红，
 * 「已订阅报表缺失」作为产品缺口另行登记，不再由本解释器反复报红。
 *
 * 旧实现只有 `expect(pageText()).toContain('已订阅报表')`：没有点、没有跳转、连「资讯」都没验。
 * 现在按「存在 → 可点 → 有响应」走，且只做**一次**真实跳转（跳转会离开首页，多个入口
 * 无法在同一次会话里逐个验证，因此第一条入口负责跳转证明可达）。
 */
export async function entry(
  pages: UiOraclePages,
  spec: { entries: string[]; requireNews?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()

  if (spec.requireNews) {
    await expect(assistant.newsSection, `${meta.id} 首页顶部未渲染资讯区块`).toBeVisible({ timeout: 20_000 })
    const items = await assistant.newsItems()
    expect(items.length, `${meta.id} 资讯条已渲染但没有任何资讯条目`).toBeGreaterThan(0)
    expect(await assistant.newsClickable(), `${meta.id} 顶部资讯不可点击`).toBe(true)
  }

  if (!spec.entries.length) return

  for (const name of spec.entries) {
    // 「入口可见」而不是「元素 enabled」：1.8.1 的入口是 div/span，没有原生 disabled 语义
    await expect(assistant.entry(name), `${meta.id} 首页缺少入口「${name}」`).toBeVisible({ timeout: 20_000 })
  }

  // 只在第一条入口上验证「点击后确实发生跳转」
  const first = assistant.entry(spec.entries[0])
  const before = assistant.currentUrl()
  await first.click()
  await expect
    .poll(() => assistant.currentUrl(), {
      message: `${meta.id} 点击入口「${spec.entries[0]}」后 20s 内未发生跳转`,
      timeout: 20_000
    })
    .not.toBe(before)
}
