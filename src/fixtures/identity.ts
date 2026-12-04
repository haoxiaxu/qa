import type { Page } from '@playwright/test'
import { testAccount, userId } from '../config/env'

/**
 * 埋点身份常量 + 兼容入口。
 *
 * 登录态注入的唯一实现在 src/fixtures/session.ts（token 与 userInfo 必须同时写）。
 * 本文件只保留 USER_ID / USER_INFO 供埋点断言核对「谁在操作」，
 * injectIdentity 作为历史入口保留，内部改为委托 loginAs，避免两份 addInitScript 漂移。
 *
 * 埋点口径：analytics 的 readIdentity 要求 sessionStorage 同时存在 token 与 userInfo(id)。
 * 只注入 token 会导致整条埋点链静默不发送，用例会全部误判为「埋点缺失」。
 *
 * 取值统一经 src/config/env.ts：原先是裸读 process.env 并各自兜底默认值，
 * 换环境时若漏配会静默用 admin / '1' 跑出「能过但验错了人」的结果。
 */
export const USER_ID = userId()

export const USER_INFO = {
  id: USER_ID,
  account: testAccount(),
  nickName: '超管123',
  roles: [{ id: '1', roleName: '超级管理员' }],
  whetherAdmin: true
}

/** @deprecated 新代码请用 `session.ts` 的 loginAs / useLoggedInPage；此处仅为兼容保留 */
export async function injectIdentity(page: Page) {
  const { loginAs } = await import('./session')
  await loginAs(page)
}
