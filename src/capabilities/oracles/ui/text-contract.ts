import { mustBeTruthy, shouldContainText } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

/**
 * ui.textContract —— 页面（可经多级进入）上必须出现的字段文案。
 *
 * 1.6 里大量需求是「某页面展示某字段」：活动详情页的期次、发布部门、浏览量；
 * 活动详情页底部悬浮的智能推荐。这些既不是表格列，也不是可点入口，
 * 用 entryButton / listContract 去验都会报错成「入口不存在」，与事实不符。
 *
 * via 让用例能表达「先点进活动详情，再看字段」——这正是之前 76 条失败里
 * 被误判的那一类：字段在二级页，用例却只在首页找。
 */
export async function textContract(
  pages: UiOraclePages,
  spec: { page: string; contains: string[]; forbid?: string[]; via?: string[]; minLength?: number; path?: string },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  if ((spec as any).path) await target.gotoPath(String((spec as any).path))
  else await target.goto()

  let where = spec.path ? `${spec.page}（${spec.path}）` : spec.page
  if (spec.via?.length) {
    const walk = await target.followPath(spec.via)
    mustBeTruthy(
      walk.ok,
      `${meta.id} 第 ${spec.via.indexOf(walk.stoppedAt) + 1} 步「${walk.stoppedAt}」点不进去，无法到达该页面` +
        (walk.candidates.length ? `（相近文案：${walk.candidates.join('、')}）` : '')
    )
    where = `${spec.page} → ${spec.via.join(' → ')}`
  }

  const text = await target.pageText()
  mustBeTruthy(
    text.length >= (spec.minLength ?? 20),
    `${meta.id} 「${where}」页面几乎没有内容（${text.length} 字），可能未加载完成或跳到了登录页`
  )

  for (const needle of spec.contains) {
    shouldContainText(text, needle, `${meta.id} 「${where}」未展示「${needle}」`)
  }
  for (const bad of spec.forbid ?? []) {
    mustBeTruthy(!text.includes(bad), `${meta.id} 「${where}」不应出现「${bad}」`)
  }
}
