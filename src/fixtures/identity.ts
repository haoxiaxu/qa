import type { Page } from '@playwright/test'

/**
 * 埋点身份注入：analytics 的 readIdentity 要求 sessionStorage 同时存在 token 与 userInfo(id)。
 * 只注入 token 会导致整条埋点链静默不发送，用例会全部误判为「埋点缺失」。
 */
export const USER_ID = process.env.USER_ID || '1'

export const USER_INFO = {
  id: USER_ID,
  account: process.env.TEST_ACCOUNT || 'admin',
  nickName: '超管123',
  roles: [{ id: '1', roleName: '超级管理员' }],
  whetherAdmin: true
}

export async function injectIdentity(page: Page) {
  await page.addInitScript(
    ({ token, userInfo }) => {
      try {
        sessionStorage.setItem('token', token)
        sessionStorage.setItem('userInfo', userInfo)
      } catch {
        /* ignore */
      }
    },
    { token: process.env.TOKEN || '', userInfo: JSON.stringify(USER_INFO) }
  )
}
