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
  spec: { page: string; entry: string; requireVisible?: boolean },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  await target.goto()

  const exists = await target.hasEntry(spec.entry)
  mustBeTruthy(exists, `${meta.id} 页面未找到入口「${spec.entry}」（需求要求该入口存在且可点）`)

  if (spec.requireVisible !== false) {
    // 入口必须真的能点：点不动等于没有入口
    const clicked = await target.clickEntry(spec.entry)
    mustBeTruthy(clicked, `${meta.id} 入口「${spec.entry}」存在但不可点击`)
  }
}
