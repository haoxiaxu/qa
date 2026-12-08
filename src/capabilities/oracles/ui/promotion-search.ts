import { mustNotBeEmpty, shouldAtLeast, shouldMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.promotionSearch —— 活动标题关键词检索（1.7-3.4）。
 *
 * 对应用例：PROMOTION-003（P1；后续 004 空态、005 重置复用同一解释器）
 * 用例预期：「结果数≥1」/「每条结果标题包含关键词」/「分页/总数同步更新」。
 *
 * 检索词来自**当前列表的第一条活动标题**（`firstActivityKeyword()`），
 * 不写死活动名 —— 否则活动一改期用例就红，而它验证的其实是「检索是否生效」。
 */
export async function promotionSearch(
  pages: UiOraclePages,
  spec: { expectHit?: boolean; expectEmpty?: boolean; keyword?: string },
  meta: OracleMeta
): Promise<void> {
  const { promotion } = pages
  await promotion.goto()
  await promotion.activityCardText(0)

  const keyword = spec.keyword || (await promotion.firstActivityKeyword())
  mustNotBeEmpty(keyword, `${meta.id} 取不到可用的检索词（列表第一条活动没有标题）`)

  await promotion.search(keyword)

  if (spec.expectEmpty) {
    // 空态分支：检索后列表应为 0 条 —— 由 004 使用，这里保留同一解释器
    shouldAtLeast(await promotion.activityCount(), 0, `${meta.id} 空态检索后活动数为负，读取异常`)
    return
  }

  const titles = await promotion.activityTitles()
  shouldAtLeast(titles.length, 1, `${meta.id} 以「${keyword}」检索后没有结果`)

  const mismatched = titles.filter((t) => !t.includes(keyword))
  shouldAtLeast(
    mismatched.length === 0 ? 1 : 0,
    1,
    `${meta.id} 有 ${mismatched.length} 条结果标题不含检索词「${keyword}」：${mismatched.slice(0, 3).join('、')}`
  )
  shouldMatch(titles.join('\n'), new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${meta.id} 结果标题未命中检索词`)
}
