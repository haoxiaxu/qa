import type { ApiRole } from '../clients/api-client'
import { resolveAdminToken } from './auto-login'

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

/**
 * 异步取 token：admin 角色在 `.env` 未配置 TOKEN 且开启 AUTO_LOGIN=1 时实时登录换取。
 * 其他角色仍只认各自的 *_TOKEN——按角色自动登录需要对应账号口令，暂不提供，
 * 缺失时照旧由 api fixture 的 testInfo.skip 明确跳过，不会静默放行。
 */
export async function resolveRoleToken(role: ApiRole): Promise<string> {
  const explicit = roleToken(role)
  if (explicit) return explicit
  if (role === 'admin') return resolveAdminToken()
  return ''
}

export function hasRole(role: ApiRole): boolean {
  return Boolean(roleToken(role))
}

/** hasRole 的异步版：管理员 token 可能来自自动登录 */
export async function hasRoleAsync(role: ApiRole): Promise<boolean> {
  return Boolean(await resolveRoleToken(role))
}

export function roleAccount(role: ApiRole): string {
  return process.env[ROLE_ACCOUNT_ENV[role]] || ''
}
