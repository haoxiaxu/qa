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
 * ui.permissionEntry —— 同一入口在「超管」与「普通用户」下的可见性差异（1.6-3.2 组织属性切换）。
 *
 * 判定表：
 *   超管可见 + 普通不可见 → 通过（权限隔离正确）
 *   超管可见 + 普通也可见 → 失败（越权暴露，普通用户看到了不该给的入口）
 *   超管不可见           → 失败（功能本身缺失，与权限无关）
 *
 * 为什么不用「元素不可见」这种弱判据：入口渲染出来但点了无效，同样属于越权暴露，
 * 用户会看到一个用不了的按钮。所以这里判的是**是否存在**，不是是否可点。
 */
export async function permissionEntry(
  pages: UiOraclePages,
  spec: { page: string; entry: string; role?: string },
  meta: OracleMeta
): Promise<void> {
  const admin = targetOf(pages, spec.page)
  await admin.goto()
  const adminHas = await admin.hasEntry(spec.entry)
  mustBeTruthy(adminHas, `${meta.id} 超管也看不到入口「${spec.entry}」，属于功能缺失而非权限问题`)

  mustBeTruthy(
    typeof pages.openViewer === 'function',
    `${meta.id} 未提供普通用户身份（VIEWER_TOKEN），权限断言无法执行`
  )
  const viewerPages = await pages.openViewer!()
  const viewer = targetOf(viewerPages, spec.page)
  await viewer.goto()
  const viewerHas = await viewer.hasEntry(spec.entry)

  mustBeTruthy(
    !viewerHas,
    `${meta.id} 普通用户（${spec.role || 'VIEWER'}）仍能看到「${spec.entry}」，需求要求该入口仅对超管/分管领导开放`
  )
}
