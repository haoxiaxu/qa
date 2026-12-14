import type { ApiRole } from '../clients/api-client'
import { request } from '@playwright/test'
import { resolveAdminToken } from './auto-login'
import { BUSINESS_ROLES } from '../../config/roles.mjs'
import { baseURL } from '../config/env'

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

/**
 * 业务角色（U3）的认证会话。
 *
 * 关键点：businessRole 不是「再写一个 identity 别名」，而是必须真的换账号：
 *   businessRole → roles.mjs 的 tokenEnv/storageEnv → 真实登录用户 → getUserInfo 核对 → dataScope。
 * 任何一步缺失都直接抛错，绝不回退到管理员 TOKEN——那会把「测了分公司管理员」
 * 悄悄变成「测了超管」，权限用例假通过。
 */
export type BusinessRoleKey = keyof typeof BUSINESS_ROLES

export function businessRoleOf(key: string) {
  const name = String(key || '').trim()
  if (!name) return null
  return (BUSINESS_ROLES as Record<string, any>)[name] ? { key: name, ...(BUSINESS_ROLES as Record<string, any>)[name] } : null
}

function parseUserInfo(value: string, label: string): Record<string, unknown> | null {
  if (!value) return null
  let parsed: unknown
  try { parsed = JSON.parse(value) } catch (error: any) {
    throw new Error(`${label} 不是合法 JSON：${error?.message || error}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} 必须是 JSON 对象`)
  return parsed as Record<string, unknown>
}

export interface BusinessRoleSession {
  key: string
  label: string
  identity: ApiRole
  dataScope: string
  token: string
  storage: string
  userInfo: Record<string, unknown>
  /** 真实登录用户（getUserInfo 返回）；storage 模式下无法核对时为 null */
  actualUser: Record<string, unknown> | null
  identityVerified: boolean
  dataScopeVerified: boolean
  evidence: Record<string, unknown>
}

/**
 * 解析并核对业务角色会话。
 * - kec：token 必填，调用 /api/auth/getUserInfo 核对 account/id，并把服务端返回的 userInfo 注入页面；
 * - storage：登录态文件必填，userInfoEnv 必填；不能核对真实账号时 identityVerified=false，由报告显式暴露。
 */
export async function resolveBusinessRoleSession(key: string, env: NodeJS.ProcessEnv = process.env): Promise<BusinessRoleSession> {
  const role = businessRoleOf(key)
  if (!role) throw new Error(`业务角色 ${key} 未定义`)
  const auth = env.QA_AGENT_AUTH_MODE || 'kec'
  const token = String(env[role.tokenEnv] || '').trim()
  const storage = String(env[role.storageEnv] || '').trim()
  const configured = parseUserInfo(String(env[role.userInfoEnv] || '').trim(), role.userInfoEnv)

  if (auth === 'storage') {
    if (!storage) throw new Error(`业务角色「${role.label}」缺少登录态：${role.storageEnv}（不回退管理员登录态）`)
    if (!configured) throw new Error(`业务角色「${role.label}」在 storage 模式下必须提供 ${role.userInfoEnv}，否则无法确认页面身份`)
    return { key: role.key, label: role.label, identity: role.identity as ApiRole, dataScope: role.dataScope,
      token: '', storage, userInfo: configured, actualUser: null, identityVerified: false,
      dataScopeVerified: configured.dataScope !== undefined && String(configured.dataScope) === role.dataScope,
      evidence: { role: role.key, authMode: auth, storage: role.storageEnv, identityVerified: false,
        reason: 'storage 模式未调用 getUserInfo，身份由登录态文件决定' } }
  }

  if (!token) throw new Error(`业务角色「${role.label}」缺少账号：${role.tokenEnv}（不回退 TOKEN）`)
  const ctx = await request.newContext({ baseURL: baseURL(), extraHTTPHeaders: { token }, ignoreHTTPSErrors: true })
  try {
    const response = await ctx.get('/api/auth/getUserInfo')
    if (!response.ok()) throw new Error(`业务角色「${role.label}」的 ${role.tokenEnv} 无法获取用户信息：HTTP ${response.status()}`)
    const payload = await response.json().catch(() => null)
    const actual = (payload && typeof payload === 'object' ? (payload.data ?? payload) : null) as Record<string, unknown> | null
    if (!actual || typeof actual !== 'object') throw new Error(`业务角色「${role.label}」的 getUserInfo 返回不是用户对象`)
    if (configured) {
      for (const field of ['id', 'userId', 'account']) {
        if (configured[field] !== undefined && actual[field] !== undefined
          && String(configured[field]) !== String(actual[field])) {
          throw new Error(`业务角色「${role.label}」账号不一致：${role.userInfoEnv}.${field}=${configured[field]}，实际 ${actual[field]}；不能当成同一账号执行权限用例`)
        }
      }
    }
    const actualScope = actual.dataScope ?? actual.dataScopeType ?? null
    if (actualScope !== null && String(actualScope) !== role.dataScope) {
      throw new Error(`业务角色「${role.label}」的数据范围不一致：账号返回 ${actualScope}，角色要求 ${role.dataScope}`)
    }
    const userInfo = { ...(configured || {}), ...actual }
    return { key: role.key, label: role.label, identity: role.identity as ApiRole, dataScope: role.dataScope,
      token, storage, userInfo, actualUser: actual, identityVerified: true,
      dataScopeVerified: actualScope !== null,
      evidence: { role: role.key, authMode: auth, account: actual.account ?? null, userId: actual.id ?? actual.userId ?? null,
        dataScope: actualScope, identityVerified: true, dataScopeVerified: actualScope !== null } }
  } finally {
    await ctx.dispose()
  }
}
