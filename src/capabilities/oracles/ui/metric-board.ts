import { mustBeTruthy, shouldContainAll, shouldMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

/**
 * ui.metricBoard —— 指标看板（1.6-3.3.1 活动数据看板）。
 *
 * 需求口径：活动宣传数（已发布活动数）、总浏览量、本周新增浏览量、总回复数。
 * 断言看「指标名是否在页面上有值」，不看具体数值——数值随数据变化，写死会变成
 * 每周都要改用例的假失败。
 */
export async function metricBoard(
  pages: UiOraclePages,
  spec: { page: string; metrics: string[]; requireNumeric?: boolean },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  await target.goto()

  const values = await target.boardMetrics()
  const labels = Object.keys(values)

  shouldContainAll(labels, spec.metrics, `${meta.id} 数据看板缺少指标`)

  if (spec.requireNumeric !== false) {
    const withoutValue = spec.metrics.filter((name) => {
      const hit = Object.keys(values).find((label) => label.includes(name) || name.includes(label))
      return !hit || !/\d/.test(values[hit])
    })
    mustBeTruthy(
      withoutValue.length === 0,
      `${meta.id} 以下指标没有数值：${withoutValue.join('、')}（页面取到：${labels.join('、') || '(无)'}）`
    )
  }

  // 指标值必须是纯数字+单位，出现「--」或「暂无」说明数据没取到
  const text = await target.pageText()
  for (const name of spec.metrics) {
    const hit = Object.keys(values).find((label) => label.includes(name) || name.includes(label))
    if (hit) shouldMatch(values[hit], /^[\d.,]/, `${meta.id} 指标「${name}」的取值不是数字`)
  }
  mustBeTruthy(text.length > 0, `${meta.id} 页面没有渲染任何文本`)
}
