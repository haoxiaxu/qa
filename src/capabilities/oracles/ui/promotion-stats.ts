import { expect } from '@playwright/test'
import { mustBeTruthy, shouldContainAll, shouldMatch, shouldNotMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.promotionStats —— 成果推广页可达与统计区（1.7-3.4）。
 *
 * 对应用例：PROMOTION-001（P0）
 * 用例预期：「页面标题含成果推广」/「统计区展示活动宣传数、总浏览量等指标」/「列表接口 200，页面无白屏或报错」。
 *
 * 分层要点：页面类只提供 `statsText()` / `pageText()`，指标清单来自清单的 assert.metrics，
 * 解释器不写死任何中文标签，也不碰 DOM 选择器。
 */
const PAGE_ERROR = /(500|服务器错误|接口异常|系统异常|加载失败)/

export async function promotionStats(
  pages: UiOraclePages,
  spec: { metrics: string[]; requireList?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { promotion } = pages
  await promotion.goto()

  // 链路层：页面真的打开了。地址 + 检索框可见 = 「可达」，这是后续统计断言的前提
  shouldMatch(promotion.currentUrl(), /promotionManage/i, `${meta.id} 地址未进入成果推广页`)
  await expect(promotion.searchBox, `${meta.id} 成果推广页未渲染（检索框不可见）`).toBeVisible({ timeout: 20_000 })

  const text = await promotion.pageText()
  const stats = await promotion.statsText()

  // 内容层：逐个指标核对（一次报全缺口，不逐个 fail 制造噪声）
  const container = `${text}\n${stats}`
  shouldContainAll(
    spec.metrics,
    spec.metrics.filter((m) => container.includes(m)),
    `${meta.id} 统计区缺少指标`
  )
  shouldMatch(stats || text, /\d/, `${meta.id} 统计区没有任何数字，指标没有值`)

  if (spec.requireList) {
    mustBeTruthy(await promotion.hasActivities(), `${meta.id} 活动列表未渲染出任何活动，统计区无从对应`)
  }

  shouldNotMatch(text, PAGE_ERROR, `${meta.id} 页面出现错误提示`)
}
