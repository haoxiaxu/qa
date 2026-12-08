import { expect } from '@playwright/test'
import { shouldBeEmpty } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.permissionGuard —— 无权限账号的越权拦截。
 *
 * 对应用例：MARKET-012（P1）
 * 用例预期：「提示“无权限访问”或跳转 403/首页」/「不展示商机创建表单」/「不泄露联系人/报价等内部字段」。
 *
 * 旧实现走 `runMarketCase` 的通用兜底：用 bigram 覆盖率判「无权限访问」，且完全没有验证
 * 「不泄露内部字段」——而后者才是这条用例真正的风险点（越权读取）。
 *
 * 前置条件：无权限账号的界面登录态。本仓库的角色 token 只有 VIEWER_TOKEN（src/fixtures/roles.ts），
 * 缺该变量时本条**显式跳过并登记**，不会静默通过 —— 用 admin 跑这条等于什么都没验。
 */
export async function permissionGuard(
  pages: UiOraclePages,
  spec: {
    outcome: 'normal' | 'crossCity'
    action: 'apply' | 'quote'
    expectDenied?: boolean
    forbidInternalFields?: string[]
  },
  meta: OracleMeta,
  testInfo?: { skip(cond: boolean, reason: string): void }
): Promise<void> {
  const { detail } = pages

  if (!process.env.VIEWER_TOKEN) {
    const reason = `${meta.id} 需要无权限账号的界面登录态（VIEWER_TOKEN），当前未配置；本条跳过，不计通过`
    if (testInfo) testInfo.skip(true, reason)
    throw new Error(reason)
  }

  await detail.goto(spec.outcome === 'crossCity' ? detail.crossCityPath : undefined)
  await detail.clickApplyQuietly()

  if (spec.expectDenied !== false) {
    const text = await detail.visibleText()
    const toast = await detail.toastText()
    const redirected = /login|403|no-?auth|homepage/i.test(detail.url())
    const denied = redirected || /无权限|没有权限|无权访问|403/.test(`${toast}${text}`)
    expect(denied, `${meta.id} 无权限账号未被拦截（无提示且未跳转，当前 ${detail.url()}）`).toBe(true)
  }

  // 「不展示商机创建表单」：拦截生效时弹窗不应出现
  expect.soft(await detail.dialogOpen(), `${meta.id} 无权限账号仍弹出了商机创建表单`).toBe(false)

  if (spec.forbidInternalFields?.length) {
    const text = await detail.visibleText()
    const leaked = spec.forbidInternalFields.filter((field) => text.includes(field))
    shouldBeEmpty(leaked, `${meta.id} 页面泄露内部字段`)
  }
}
