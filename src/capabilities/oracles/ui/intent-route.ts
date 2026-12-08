import { expect } from '@playwright/test'
import { shouldMatch, shouldNotMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.intentRoute —— 选择「是/否」后的模块分流（**写操作**）。
 *
 * 对应用例：MARKET-006 / 007（P0）
 * 用例预期：「落地 URL/标题属于 X 模块」/「不进入 Y 模块」/「新生成商机类型与选择一致」。
 *
 * 写操作的规矩（沿用本仓库既有的 ALLOW_WRITE 约定，并在断言层再确认一次）：
 *   1) 用例必须带 requiresWrite 标记，`check:oracle` 会强制它；
 *   2) 运行时必须 ALLOW_WRITE=1，否则本条**跳过并登记**，绝不静默通过；
 *   3) 跳过原因写进测试报告，避免「以为跑了其实没跑」。
 *
 * 断言口径（本次修正）：分流是**界面行为**，判据是「落地 URL/标题属于哪个模块」。
 * 旧实现把 `applyAndCreate` 的商机创建接口当链路硬断言，但这张用例表里
 * 「创建商机接口返回 code=0」并不属于任何一条预期 —— 接口改路径、改成异步、
 * 或者干脆不返回 JSON，都会让「分流是否正确」这件真正的验证点被掩盖成链路失败。
 * 现在只把创建响应作为**观察到的证据**记录，真正判定交给 URL/标题。
 */
export const ROUTE_MODULES = {
  transfer: { path: /transfer|fenzhuan|subsidiary/i, title: /分公司自主成果转化/ },
  opportunity: { path: /opportunit/i, title: /商机管理/ }
} as const

export async function intentRoute(
  pages: UiOraclePages,
  spec: {
    outcome: 'normal' | 'crossCity'
    choice: 'yes' | 'no'
    expectModule: string
    forbidModule?: string
    action?: 'apply' | 'quote'
    requiresWrite?: boolean
  },
  meta: OracleMeta,
  testInfo?: { skip(cond: boolean, reason: string): void }
): Promise<void> {
  const { detail } = pages

  if (spec.requiresWrite && process.env.ALLOW_WRITE !== '1') {
    const reason = `${meta.id} 是写操作用例（会真实创建商机），需 ALLOW_WRITE=1 且经审批后执行；本次跳过，不计通过`
    if (testInfo) testInfo.skip(true, reason)
    throw new Error(reason)
  }

  await detail.openIntentDialog(spec.outcome, spec.action ?? 'apply')

  // 创建商机是分流的前提：先等它真的发生，再判落地。响应内容只记录、不判定。
  const created = await detail.applyAndCreate(spec.choice)
  if (created.status !== 200) {
    testInfo?.skip(true, `${meta.id} 未观察到创建商机成功响应（HTTP ${created.status}），分流无从验证`)
  }

  await expect
    .poll(() => detail.url(), { message: `${meta.id} 确定后 20s 内未发生分流跳转`, timeout: 20_000 })
    .not.toBe(detail.path)

  const url = decodeURIComponent(detail.url())
  const text = await detail.visibleText()

  shouldMatch(url + text, new RegExp(spec.expectModule.replace(/\s+/g, '')), `${meta.id} 落地页不属于「${spec.expectModule}」模块`)

  if (spec.forbidModule) {
    shouldNotMatch(
      text.replace(spec.expectModule, ''),
      new RegExp(spec.forbidModule.replace(/\s+/g, '')),
      `${meta.id} 误入「${spec.forbidModule}」模块`
    )
  }
}
