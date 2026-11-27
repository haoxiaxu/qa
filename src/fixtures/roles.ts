import type { ApiRole } from '../clients/api-client'

/**
 * 测试角色与账号来源。
 *
 * admin：现有主账号，TOKEN 必填。
 * provider：成果提供方账号，PROVIDER_TOKEN 可选；没有时涉及该角色的用例应跳过。
 * viewer：非成果提供方账号，VIEWER_TOKEN 可选；KB-02 用它验“不支持”分支。
 *
 * 这里只负责取 token / 判断是否具备角色，不创建 HTTP context。
 * context 的创建与释放统一放在 fixtures/api.ts，避免 spec 自己管理连接。
 */
export const ROLE_TOKEN_ENV: Record<ApiRole, string> = {
  admin: 'TOKEN',
  provider: 'PROVIDER_TOKEN',
  viewer: 'VIEWER_TOKEN'
}

export const ROLE_ACCOUNT_ENV: Record<ApiRole, string> = {
  admin: 'TEST_ACCOUNT',
  provider: 'PROVIDER_ACCOUNT',
  viewer: 'VIEWER_ACCOUNT'
}

export function roleToken(role: ApiRole): string {
  return process.env[ROLE_TOKEN_ENV[role]] || ''
}

export function hasRole(role: ApiRole): boolean {
  return Boolean(roleToken(role))
}

export function roleAccount(role: ApiRole): string {
  return process.env[ROLE_ACCOUNT_ENV[role]] || ''
}
