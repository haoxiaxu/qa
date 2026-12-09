import { mustBeTruthy, shouldContainAll } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

/**
 * ui.listContract —— 表格/名单的列契约（1.6-3.3.2 补推名单导出、1.6-3.4 批量导入名单）。
 *
 * 需求口径：这些功能都以「一张带固定列的表格」承载（名单、专题组、活动列表），
 * 断言的业务点就是列是否齐全 + 是否有数据行。
 *
 * 为什么不写「页面可见」：列名来自用例的 columns，缺哪列会明确报出来，
 * 这种失败能直接对应到需求条目，而不是一句「页面没渲染」。
 */
export async function listContract(
  pages: UiOraclePages,
  spec: { page: string; columns: string[]; requireRows?: boolean; requireExport?: boolean; via?: string[]; path?: string },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  if ((spec as any).path) await target.gotoPath(String((spec as any).path))
  else await target.goto()

  if (spec.via?.length) {
    const walk = await target.followPath(spec.via)
    mustBeTruthy(
      walk.ok,
      `${meta.id} 第 ${spec.via.indexOf(walk.stoppedAt) + 1} 步「${walk.stoppedAt}」点不进去，无法到达该列表` +
        (walk.candidates.length ? `（相近文案：${walk.candidates.join('、')}）` : '')
    )
  }

  const table = await target.tableByHeader(spec.columns.slice(0, 1))
  mustBeTruthy(
    table,
    `${meta.id} 未找到包含「${spec.columns[0]}」列的表格（需求要求该列表存在）`
  )

  shouldContainAll(table!.headers, spec.columns, `${meta.id} 列表缺少列`)

  if (spec.requireRows !== false) {
    mustBeTruthy(table!.rows.length > 0, `${meta.id} 列表没有任何数据行，无法判定字段完整性`)
  }

  if (spec.requireExport) {
    const hasExport = await target.hasEntry('导出')
    mustBeTruthy(hasExport, `${meta.id} 列表未提供【导出】入口（需求要求可导出名单）`)
  }
}
