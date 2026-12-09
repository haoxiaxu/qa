import { mustBeTruthy } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

/**
 * ui.entryButton —— 指定入口存在且可点（1.6-3.1 已订阅报表、1.6-3.3 积分权益兑换、
 * 1.6-3.4 批量导入/导出名单）。
 *
 * 这类需求在 1.6 文档里的表述都是「页面某处增加一个按钮」，断言点就是：
 * 该按钮在指定页面上真实存在、可见、可点。找不到即判需求未实现，
 * 由报告给出「入口缺失」，而不是让用例静默跳过。
 */
export async function entryButton(
  pages: UiOraclePages,
  spec: { page: string; entry: string; requireVisible?: boolean; via?: string[]; path?: string },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  if ((spec as any).path) await target.gotoPath(String((spec as any).path))
  else await target.goto()

  // 需求常把入口写在二级页（活动详情页/新建编辑页），via 就是「先点这几步再找」
  let where = spec.path ? `${spec.page}（${spec.path}）` : spec.page
  if (spec.via?.length) {
    const walk = await target.followPath(spec.via)
    mustBeTruthy(
      walk.ok,
      `${meta.id} 第 ${spec.via.indexOf(walk.stoppedAt) + 1} 步「${walk.stoppedAt}」点不进去，无法到达入口「${spec.entry}」所在的页面` +
        (walk.candidates.length ? `（页面上相近的文案：${walk.candidates.join('、')}）` : '')
    )
    where = `${spec.page} → ${spec.via.join(' → ')}`
  }

  const exists = await target.hasEntry(spec.entry)
  if (!exists) {
    const candidates = await target.entryCandidates(spec.entry)
    mustBeTruthy(
      false,
      `${meta.id} 在「${where}」未找到入口「${spec.entry}」（需求要求该入口存在且可点）` +
        (candidates.length ? `；页面上相近的文案：${candidates.join('、')}` : '；该页面没有相近文案，可判定功能未实现')
    )
  }

  if (spec.requireVisible !== false) {
    // 入口必须真的能点：点不动等于没有入口
    const clicked = await target.clickEntry(spec.entry)
    mustBeTruthy(clicked, `${meta.id} 入口「${spec.entry}」存在但不可点击`)
  }
}
