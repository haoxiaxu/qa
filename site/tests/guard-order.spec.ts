import http from 'node:http'
import { test, expect } from '@playwright/test'
import { createBrowserTools } from '../../scripts/workflow/browser-tools.mjs'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'

/**
 * 守卫顺序的离线集成测试：不依赖被测平台，用本机 HTTP 服务模拟写入通道。
 *
 * 验证四件事（对应评审修正意见 #2）：
 *   1. 明确危险 GET 被站点守卫拦截，服务端收不到；
 *   2. 只读 POST 在「站点守卫 + 原 Agent 守卫」两层都放行；
 *   3. 未知请求被拦截，且不会因为原有守卫先放行 GET 而漏过去；
 *   4. 站点守卫放行、但原守卫拒绝的写请求仍被原守卫拦下（纵深防御没被短路）。
 */

const ALLOWED = ['/api/read', '/api/allow']
const SERVICE = { hits: [] as { method: string; path: string }[] }

function startServer() {
  return new Promise<{ origin: string; close: () => Promise<void> }>((resolve) => {
    const server = http.createServer((req, res) => {
      SERVICE.hits.push({ method: req.method || '', path: req.url || '' })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 0, msg: 'ok', data: { path: req.url } }))
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done()))
      })
    })
  })
}

const POLICY = {
  allow: { get: ['/api/allow'], post: ['/api/read', '/api/allowed-but-inner-denies'] },
  deny: { get: ['/api/danger'] }
}

test('站点守卫注册于 Agent 守卫之后：拦截优先、放行回退、纵深仍在', async ({ page }) => {
  const server = await startServer()
  const origin = server.origin
  try {
    // 先装原有 Agent 守卫（它只认 GET/HEAD/OPTIONS + readPostPaths）
    await page.context().addInitScript(() => {})
    const tools = createBrowserTools({
      page,
      testCase: { id: 'guard-order', title: 'guard order' },
      baseUrl: origin,
      evidenceDir: 'test-results/guard-order',
      readPostPaths: ['/api/read']
    })
    // 后装站点守卫：同作用域后注册 → 先执行
    const guard = installPolicyGuard(page.context(), { policy: POLICY, origin })

    await page.goto(`${origin}/`)

    const call = (method: string, path: string) => page.evaluate(async ({ method: m, path: p }) => {
      try {
        const response = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: m === 'POST' ? '{}' : undefined })
        return { ok: true, status: response.status }
      } catch (error) {
        return { ok: false, error: String(error) }
      }
    }, { method, path })

    const read = await call('POST', '/api/read')
    expect(read.ok).toBe(true)
    expect(SERVICE.hits.some((hit) => hit.path === '/api/read')).toBe(true)

    const danger = await call('GET', '/api/danger')
    expect(danger.ok).toBe(false)
    expect(SERVICE.hits.some((hit) => hit.path === '/api/danger')).toBe(false)

    const unknownGet = await call('GET', '/api/unknown/query')
    expect(unknownGet.ok).toBe(false)
    expect(SERVICE.hits.some((hit) => hit.path === '/api/unknown/query')).toBe(false)

    const unknownPost = await call('POST', '/api/unknown/add')
    expect(unknownPost.ok).toBe(false)
    expect(SERVICE.hits.some((hit) => hit.path === '/api/unknown/add')).toBe(false)

    // 站点守卫放行，但原 Agent 守卫不认这个写接口 → 仍须被拦下
    const innerDenied = await call('POST', '/api/allowed-but-inner-denies')
    expect(innerDenied.ok).toBe(false)
    expect(SERVICE.hits.some((hit) => hit.path === '/api/allowed-but-inner-denies')).toBe(false)

    const allowGet = await call('GET', '/api/allow')
    expect(allowGet.ok).toBe(true)

    const reasons = guard.decisions.map((item) => item.reason)
    expect(reasons).toContain('deny-list')
    expect(reasons).toContain('unknown-post')
    // 纵深：这一条是「站点守卫放行、原 Agent 守卫拒绝」，必须能在原守卫的动作日志里看到
    expect(tools.actions.some((action) => action.name === 'requestBlocked' && String(action.url).includes('allowed-but-inner-denies'))).toBe(true)
  } finally {
    await server.close()
  }
})
