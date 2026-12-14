import { createMatcher } from './request-policy.mjs'

/**
 * 只读巡检的请求守卫。
 *
 * 必须注册在 createBrowserTools **之后**、同一个 context 上：
 * Playwright 同作用域内后注册的路由优先执行，命中后 `route.fallback()` 才交给下一层。
 * 因此本层先裁决，允许的请求再交给 Agent Runtime 原有的守卫复核（纵深防御）。
 *
 * 通道覆盖：
 * - HTTP(S)：context.route 全覆盖（含 document 导航）；
 * - WebSocket：route 拦不到，用 context.routeWebSocket 显式关闭并记录；
 * - Service Worker：route 也拦不到，必须由浏览器上下文 `serviceWorkers: 'block'`，
 *   本函数只负责把「已禁用」这件事记进运行期统计。
 */
export async function installPolicyGuard(context, { policy, origin, limit = 3000, blockWebSockets = true }) {
  const matcher = createMatcher(policy, { origin })
  const decisions = []
  // 拦截 URL 不能只保存在有条数上限的 decisions 中；否则请求失败监听器会把
  // 决策日志截断后的主动 abort 误判成真实 requestfailed。
  const blockedUrls = new Set()
  const push = (decision) => {
    if (decisions.length < limit) decisions.push(decision)
  }

  const handler = async (route) => {
    const request = route.request()
    // 只有顶层导航才算「页面本身」；iframe/子frame 的 document 不能借静态资源放行。
    let isTopLevelNavigation = false
    try {
      const frame = request.frame()
      isTopLevelNavigation = request.isNavigationRequest() && frame === frame.page().mainFrame()
    } catch {
      isTopLevelNavigation = false
    }
    const decision = matcher.match({
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
      isNavigation: isTopLevelNavigation
    })
    push({
      at: new Date().toISOString(),
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
      isNavigation: isTopLevelNavigation,
      ...decision
    })
    if (decision.action === 'block') {
      blockedUrls.add(request.url())
      await route.abort('blockedbyclient').catch(() => {})
      return
    }
    await route.fallback()
  }
  await context.route('**/*', handler)

  let websocketRoutes = 0
  if (blockWebSockets && typeof context.routeWebSocket === 'function') {
    await context.routeWebSocket(/.*/, async (socket) => {
      websocketRoutes += 1
      const decision = matcher.noteBlocked({ method: 'WS', url: socket.url(), resourceType: 'websocket' }, 'websocket-blocked')
      blockedUrls.add(socket.url())
      push({ at: new Date().toISOString(), method: 'WS', url: socket.url(), resourceType: 'websocket', isNavigation: false, ...decision })
      await socket.close().catch(() => {})
    })
  }

  return {
    matcher,
    decisions,
    blockedUrls,
    stats: matcher.stats,
    websocketRoutes,
    serviceWorkersBlocked: true,
    dispose: () => context.unroute('**/*', handler)
  }
}