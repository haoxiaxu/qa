import { expect } from '@playwright/test'
import { shouldContain } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.intentCancel —— 弹窗取消/关闭后回到详情页且不产生业务动作。
 *
 * 对应用例：MARKET-005（P1）/ MARKET-009（P2）
 * 用例预期：「弹窗关闭，停留原详情页」/「URL 未跳转」/「商机列表数量不变」/「再次点击可重新弹出」。
 *
 * 旧实现（MARKET-005）在 spec 里写死 `goto(crossCityDetailPath)`、`chooseCrossCity('yes')`、
 * `cancelApply()` 三步，再判 URL 正则；MARKET-009 则整条落到 `runMarketCase` 的兜底分支。
 * 两条用例的动作相同，代码却一分为二 —— 现在是一个解释器 + choice/expectReopen 字段。
 */
export async function intentCancel(
  pages: UiOraclePages,
  spec: {
    outcome: 'normal' | 'crossCity'
    action: 'apply' | 'quote'
    choice?: 'yes' | 'no'
    expectStayOnDetail?: boolean
    expectReopen?: boolean
  },
  meta: OracleMeta
): Promise<void> {
  const { detail } = pages
  await detail.openIntentDialog(spec.outcome, spec.action)
  const urlBefore = detail.url()

  if (spec.choice) await detail.chooseCrossCity(spec.choice)

  let createdRequest = false
  const onRequest = (req: { method(): string; url(): string }) => {
    if (req.method() === 'POST' && /opportunit/i.test(req.url())) createdRequest = true
  }
  await detail.watchRequests(onRequest)

  try {
    await detail.cancelApply()
    await expect.soft(detail.dialog, `${meta.id} 取消后弹窗未关闭`).toBeHidden({ timeout: 8_000 })
    expect(createdRequest, `${meta.id} 取消后仍发出了创建商机请求`).toBe(false)

    if (spec.expectStayOnDetail !== false) {
      shouldContain([detail.url()], urlBefore, `${meta.id} 取消后页面发生跳转（应停留原详情页）`)
    }
  } finally {
    detail.unwatchRequests()
  }

  if (spec.expectReopen) {
    await detail.openIntentDialog(spec.outcome, spec.action)
    await expect(detail.dialog, `${meta.id} 取消后再次点击无法重新弹出意向确认`).toBeVisible({ timeout: 8_000 })
  }
}

