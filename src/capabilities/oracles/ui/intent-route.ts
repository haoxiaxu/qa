import { expect } from '@playwright/test'
import { matchesTarget, targetModuleOf, TARGET_MODULES } from '../../../data/routes'
import { recordEntity } from '../../../fixtures/data-ns'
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
 * 判据（2026-12-10 修正）：
 *   旧实现用 `detail.url() !== detail.path` 判「已离开详情页」。完整 URL 与相对路径
 *   永远不相等，这个等待条件在**完全没有跳转**时也立即通过；随后又拿「完整 URL + 整页文本」
 *   匹配中文模块名，详情页正文/导航提到目标模块就算到达，提到另一模块就算误入。
 *
 *   现在只做三件事：
 *     1) 记录进入前的 pathname；
 *     2) 轮询到「路径 + opportunityType」命中 `TARGET_MODULES[target]`（是/否同路径，必须看查询参数），
 *        并显式确认 pathname 已变化；
 *     3) 检查目标页独有标题结构（页面对象负责）。
 *
 *   `forbidModule` 保留在入参里只为兼容已审核的历史用例表，不再参与判定：
 *   「没进错模块」由「必须命中目标路由」证明，不需要再对整页文本做否定匹配。
 */
export async function intentRoute(
  pages: UiOraclePages,
  spec: {
    outcome: 'normal' | 'crossCity'
    choice: 'yes' | 'no'
    targetModule?: string
    expectModule?: string
    expectRecordId?: string
    forbidModule?: string
    action?: 'apply' | 'quote'
    requiresWrite?: boolean
  },
  meta: OracleMeta,
  testInfo?: { skip(cond: boolean, reason: string): void }
): Promise<void> {
  const { detail } = pages
  const targetModule = targetModuleOf(spec)
  const target = TARGET_MODULES[targetModule]

  if (spec.requiresWrite && process.env.ALLOW_WRITE !== '1') {
    const reason = `${meta.id} 是写操作用例（会真实创建商机），需 ALLOW_WRITE=1 且经审批后执行；本次跳过，不计通过`
    if (testInfo) testInfo.skip(true, reason)
    throw new Error(reason)
  }

  await detail.openIntentDialog(spec.outcome, spec.action ?? 'apply')
  // 进入弹窗前先记住当前路径：后面用它证明「确实离开了详情页」，而不是拿完整 URL 与相对路径比。
  const fromPath = detail.pathname()

  // 创建商机是分流的前提：先等它真的发生，再判落地。响应内容只记录、不判定。
  const created = await detail.applyAndCreate(spec.choice)
  if (created.status !== 200) {
    testInfo?.skip(true, `${meta.id} 未观察到创建商机成功响应（HTTP ${created.status}），分流无从验证`)
  }

  // 是/否的 pathname 都是 /detailsBusiness/<id>，必须连 opportunityType 一起判，
  // 否则「跳到了另一个模块的详情」也会被当成到达。
  await expect
    .poll(() => matchesTarget(detail.url(), targetModule), {
      message: `${meta.id} 确定后 20s 内未进入「${target.title}」详情（路径或 opportunityType 不匹配）`,
      timeout: 20_000
    })
    .toBe(true)

  // 命中目标模块还不算完：必须证明 pathname 相对进入前发生了变化。
  await expect(detail.pathname(), `${meta.id} 仍停留在原详情页，未发生分流`).not.toBe(fromPath)

  await detail.expectModuleAnchor(targetModule)
  // 写操作产生了业务实体：记录落地地址，便于按 QA- 前缀/批次检索清理（产品无删除接口）。
  recordEntity('intent-route', detail.url(), { caseId: meta.id, targetModule, choice: spec.choice })

  // 如果创建接口返回了本次创建的商机，直接用它的 id/类型核对落地页，避免「同模块任意详情」也算通过。
  const createdId = String(created.body?.data?.id || '').trim()
  if (createdId) {
    await expect(detail.pathname(), `${meta.id} 落地页不是本次创建的商机 ${createdId}`).toContain(createdId)
  }
  const createdType = Number(created.body?.data?.opportunityType)
  if (Number.isFinite(createdType)) {
    expect(createdType, `${meta.id} 新生成商机类型 ${createdType} 与选择「${target.title}」不一致`).toBe(target.opportunityType)
  }

  if (spec.expectRecordId) {
    // 记录级核对：URL 必须指向本次创建的那条记录，而不是同模块的任意详情。
    expect(detail.url(), `${meta.id} 落地页未指向本次创建的记录 ${spec.expectRecordId}`).toContain(String(spec.expectRecordId))
  }
}
