import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext } from '@playwright/test'

/**
 * 巡检登录态注入。
 *
 * 与现有 `src/fixtures/session.ts` 的差别只有一个：userInfo 必须来自
 * `site:env` 抓到的**真实** `/api/auth/getUserInfo` 结果，不允许用硬编码的
 * 「超管123 / 超级管理员」字段顶上。原因是被测平台的管理员与普通用户
 * 菜单、公司归属都不同，伪造 userInfo 会把真实的权限差异抹平。
 *
 * 这里也不写 menuList：`Sider.vue` 的菜单只由登录/SSO 写入，巡检没有登录流程，
 * 注入假菜单会让「菜单缺失」这类真实问题看不见。页面通过 URL 直达，不依赖菜单渲染。
 */
export type SiteRole = 'admin' | 'viewer'

const QA_ROOT = path.resolve(process.cwd())
const CONFIG_DIR = path.join(QA_ROOT, 'config/site')

export function identityFile(role: SiteRole) {
  return path.join(CONFIG_DIR, `identity.${role}.json`)
}

export function readIdentity(role: SiteRole) {
  const file = identityFile(role)
  if (!fs.existsSync(file)) {
    throw new Error(`缺少 ${path.relative(QA_ROOT, file)}：请先运行 npm run site:env，用真实账号抓取身份后再巡检`)
  }
  const payload = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!payload.userInfo) throw new Error(`${role} 身份文件里没有 userInfo，拒绝用空身份继续巡检`)
  return payload as { userInfo: Record<string, unknown>; label: string }
}

export function tokenFor(role: SiteRole) {
  const token = String((role === 'admin' ? process.env.TOKEN : process.env.VIEWER_TOKEN) || '').trim()
  if (!token) throw new Error(`.env 缺少 ${role === 'admin' ? 'TOKEN' : 'VIEWER_TOKEN'}`)
  return token
}

export async function primeSiteSession(context: BrowserContext, role: SiteRole) {
  const { userInfo } = readIdentity(role)
  const token = tokenFor(role)
  await context.addInitScript(
    ({ token, userInfo }) => {
      try {
        sessionStorage.setItem('token', token)
        sessionStorage.setItem('userInfo', userInfo)
      } catch {
        /* about:blank 等非 http(s) 页面下 sessionStorage 不可用，忽略 */
      }
    },
    { token, userInfo: JSON.stringify(userInfo) }
  )
}
