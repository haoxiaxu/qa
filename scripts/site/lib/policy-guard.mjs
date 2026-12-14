import { createMatcher } from './request-policy.mjs'

/**
 * 只读巡检的请求守卫。
 *
 * 必须注册在 createBrowserTools **之后**、同一个 context 上：
 * Playwright 同作用域内后注册的路由优先执行，命中后 `route.fallback()` 才交给下一层。
 * 因此本层先裁决，允许的请求再交给 Agent Runtime 原有的守卫复核（纵深防御）。
 *
 * 已知边界：route 拦截不覆盖 Service Worker 接管的请求，浏览器上下文必须显式
 * `serviceWorkers: 'block'`；WebSocket 无法用 route 拦截，只能事后审计。
 */
export function installPolicyGuard(context, { policy, origin, limit = 3000 }) {
  const matcher = createMatcher(policy, { origin })
  const decisions = []
  const handler = async (route) => {
    const request = route.request()
    const decision = matcher.match({ method: request.method(), url: request.url(), resourceType: request.resourceType() })
    if (decisions.length < limit) {
      decisions.push({ at: new Date().toISOString(), method: request.method(), url: request.url(), resourceType: request.resourceType(), ...decision })
    }
    if (decision.action === 'block') {
      await route.abort('blockedbyclient').catch(() => {})
      return
    }
    await route.fallback()
  }
  context.route('**/*', handler)
  return { matcher, decisions, dispose: () => context.unroute('**/*', handler) }
}
