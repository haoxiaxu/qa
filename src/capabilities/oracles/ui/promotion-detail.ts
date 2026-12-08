import { expect } from '@playwright/test'
import { shouldEqual, shouldMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.promotionDetail —— 点击【进入活动】后的跳转（1.7-3.4.1）。
 *
 * 对应用例：PROMOTION-004（P0）
 * 用例预期：「URL 命中 /promotionManage/detail?recordId=...」/「recordId 与列表记录一致」/「详情页标题与活动标题一致」。
 *
 * 判据的关键在「recordId 与列表记录一致」：旧实现只判 URL 里有没有 recordId，
 * 参数传错（比如把活动序号当 recordId）也能通过。这里先从列表页记下第一条活动的
 * recordId 与标题，点击后再比对。
 */
export async function promotionDetail(
  pages: UiOraclePages,
  spec: { expectTitleMatch?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { promotion } = pages
  await promotion.goto()
  await promotion.activityCardText(0)

  const before = await promotion.firstActivityRecord()
  if (!before.recordId) {
    // 列表没暴露 recordId 时无法判「正确带参」—— 这是用例前提缺失，必须显式挂起而不是放开断言
    expect
      .soft(before.recordId, `${meta.id} 列表页未暴露 recordId（链接或 data 属性都没有），无法核对跳转参数`)
      .toBeTruthy()
    return
  }

  await promotion.openFirstActivity()
  await expect.poll(() => promotion.currentUrl(), { message: `${meta.id} 点击进入活动后未跳转`, timeout: 20_000 })
    .toContain('/promotionManage/detail')

  const url = promotion.currentUrl()
  shouldMatch(url, /recordId=\d+/, `${meta.id} 详情地址没有 recordId：${url}`)
  shouldEqual(new URL(url).searchParams.get('recordId'), before.recordId, `${meta.id} 详情 recordId 与列表记录不一致`)

  if (spec.expectTitleMatch && before.title) {
    const detailTitle = await promotion.pageText()
    shouldMatch(detailTitle, new RegExp(escapeRe(before.title.slice(0, 6))), `${meta.id} 详情页标题与列表活动标题不一致`)
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
