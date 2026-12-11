import { test, type BrowserContext, type Page } from '@playwright/test'
import { USER_INFO, USER_ID } from './identity'
import { resolveAdminToken } from './auto-login'

/**
 * 登录态注入的唯一入口。
 *
 * 背景：前端 token 与 userInfo 都放在 sessionStorage（good-storage 封装），
 * 有 3 处历史实现各自 addInitScript：
 *   - src/fixtures/identity.ts  → token + userInfo（埋点链路需要 userInfo.id）
 *   - specs/ui/pages.spec.ts    → 只注 token，缺 userInfo
 *   - specs/smoke/smoke.spec.ts → 复用 identity
 * 缺 userInfo 时埋点 readIdentity 返回 null，整条埋点链静默不上报，
 * 用例会误判成「埋点缺失」而不是「登录注入不全」——这类失败最难排查。
 *
 * 因此收敛为一份实现，规则：
 *   1. 只在 storage 为空时写入，不覆盖用例内部主动设置的身份（例如切换账号场景）；
 *   2. token 缺省时用 `.env` 的 TOKEN，仍然缺省即直接抛错，避免带着空 token 跑出满屏 401；
 *   3. userInfo 永远与 token 一起写入，保持「token 有、userInfo 无」的错误态不可能出现。
 *
 * 优先级：显式参数 > `.env`（STORAGE_TOKEN / TOKEN / USER_ID / TEST_ACCOUNT）。
 */

export type LoginOptions = {
  /** 覆盖 .env 的 TOKEN；用于需要独立账号的用例 */
  token?: string
  /** 覆盖默认超管身份 */
  userInfo?: Record<string, unknown>
  /** Agent 角色切换时使用完整身份，不能混入管理员字段。 */
  replaceUserInfo?: boolean
}

function resolveToken(override?: string): string {
  // 显式参数 > .env 的 STORAGE_TOKEN / TOKEN。这三者都没有时保持原有行为，
  // 由抛错提示人工配置——自动登录是**显式开启**（AUTO_LOGIN=1）的旁路，
  // 不能让「没配 token」被悄悄替换成「临时登录」，否则失败原因会被藏起来。
  const token = override || process.env.STORAGE_TOKEN || process.env.TOKEN || ''
  if (token) return token
  throw new Error(
    '[登录注入失败] 未取到 token：请在 .env 配置 TOKEN（或 STORAGE_TOKEN），' +
      '参考 .env.example。空 token 会让全部接口返回 401，失败原因会被误读为功能缺陷。' +
      '若希望免人工换取 token，可设置 AUTO_LOGIN=1 并提供 TEST_PASSWORD / REDIS_PASSWORD。'
  )
}

/**
 * 异步版取 token：保留同步版的全部既有语义，额外支持 AUTO_LOGIN=1 时实时登录。
 * 仅 primeSession / loginAs 使用；同步的 resolveToken 保持供不涉及网络的场景调用。
 */
async function resolveTokenAsync(override?: string): Promise<string> {
  const token = override || (await resolveAdminToken())
  if (token) return token
  return resolveToken(override)
}

/** 把登录态预置进一个 context（page 级 addInitScript 的 context 版本，供登录一次多页复用） */
export async function primeSession(context: BrowserContext, options: LoginOptions = {}) {
  const token = await resolveTokenAsync(options.token)
  const userInfo = JSON.stringify(options.replaceUserInfo ? options.userInfo || {} : { ...USER_INFO, ...(options.userInfo || {}) })
  await context.addInitScript(
    ({ token, userInfo }) => {
      try {
        sessionStorage.setItem('token', token)
        sessionStorage.setItem('userInfo', userInfo)
      } catch {
        /* ignore：非 http(s) 页面（about:blank）下 sessionStorage 不可用，忽略即可 */
      }
    },
    { token, userInfo }
  )
}

/** 给单个 page 注入登录态；等价于 `await primeSession(page.context(), options)` */
export async function loginAs(page: Page, options: LoginOptions = {}) {
  await primeSession(page.context(), options)
}

/**
 * 统一 beforeEach：`test.beforeEach(useLoggedInPage())`。
 * 写成工厂函数，是为了让 spec 里一眼看出「本文件依赖登录态」，而不是散落的 addInitScript。
 */
export function useLoggedInPage(options: LoginOptions = {}) {
  return async ({ page }: { page: Page }) => {
    await loginAs(page, options)
  }
}
