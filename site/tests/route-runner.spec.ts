import http from 'node:http'
import { test, expect } from '@playwright/test'
import { inspectRoute, type RouteRecord } from '../lib/inspect-route'

/**
 * 巡检执行器的离线集成测试（本机 HTTP 服务，不依赖被测平台）：
 *   1. 主查询在导航期间发出，仍能被捕获（监听先于 page.goto）；
 *   2. 登录重定向不能被判成 PASS；
 *   3. 单路由超时后页面被关闭，下一条路由独立执行、不继承上一页的失败；
 *   4. 「未配置主查询」与「配置了但没观察到」是两个不同状态。
 */

const HTML = (title: string, withApi: string) => `<!doctype html>
<html><head><title>${title}</title></head>
<body>
  <div>${'巡检页面正文'.repeat(30)}</div>
  <table><tbody><tr><td>1</td></tr></tbody></table>
  <form class="search-form"><input name="q" /></form>
  ${withApi ? `<script>fetch('${withApi}')</script>` : ''}
</body></html>`

function startServer() {
  const sockets = new Set<any>()
  const server = http.createServer((req, res) => {
    const url = (req.url || '').split('?')[0]
    res.on('error', () => {})
    if (url === '/protected') {
      res.writeHead(302, { location: '/login' })
      res.end()
      return
    }
    if (url === '/login') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(HTML('登录', ''))
      return
    }
    if (url === '/slow') {
      setTimeout(() => {
        if (res.writableEnded || res.destroyed) return
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(HTML('慢页面', '/api/late'))
      }, 3000).unref?.()
      return
    }
    if (url.startsWith('/api/')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 0, msg: 'ok', data: {} }))
      return
    }
    if (url === '/stable') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(HTML('稳定页', '/api/stable'))
      return
    }
    if (url === '/page-with-query') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(HTML('查询页', '/api/main-query'))
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(HTML('普通页', ''))
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  return new Promise<{ origin: string; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => {
          for (const socket of sockets) socket.destroy()
          server.close(() => done())
        })
      })
    })
  })
}

const route = (patch: Partial<RouteRecord>): RouteRecord => ({
  id: 'test.route',
  path: '/plain',
  title: '测试页',
  pageType: 'list',
  mainQuery: null,
  params: [],
  sample: null,
  ...patch
})

test('主查询在导航期间发出时仍能捕获响应', async ({ context }) => {
  const server = await startServer()
  try {
    const result = await inspectRoute(context, route({
      id: 'nav.main-query',
      path: '/page-with-query',
      pageType: 'list',
      mainQuery: { name: 'main', url: '/api/main-query', method: 'get' }
    }), {
      origin: server.origin,
      role: 'admin',
      guard: { decisions: [], stats: {} },
      timeoutMs: 10_000,
      queryWaitMs: 3000,
      screenshotDir: 'test-results/route-runner/shots',
      reportDir: 'test-results/route-runner'
    })
    expect(result.mainQueryState).toBe('observed')
    expect(result.observation.mainQuery?.status).toBe(200)
    expect(result.observation.mainQuery?.code).toBe(0)
    expect(result.status).toBe('PASS')
  } finally {
    await server.close()
  }
})

test('登录重定向不能判 PASS', async ({ context }) => {
  const server = await startServer()
  try {
    const result = await inspectRoute(context, route({
      id: 'login.redirect',
      path: '/protected',
      pageType: 'custom',
      mainQuery: null
    }), {
      origin: server.origin,
      role: 'admin',
      guard: { decisions: [], stats: {} },
      timeoutMs: 10_000,
      screenshotDir: 'test-results/route-runner/shots',
      reportDir: 'test-results/route-runner'
    })
    expect(result.loginRedirect).toBe(true)
    expect(result.finalUrl).toContain('/login')
    expect(result.status).toBe('BLOCKED')
    expect(result.reasons.join('；')).toContain('登录页')
  } finally {
    await server.close()
  }
})

test('路由超时后下一条路由独立执行，不被上一页异步操作污染', async ({ context }) => {
  const server = await startServer()
  try {
    const slow = await inspectRoute(context, route({
      id: 'timeout.slow',
      path: '/slow',
      pageType: 'custom',
      mainQuery: null
    }), {
      origin: server.origin,
      role: 'admin',
      guard: { decisions: [], stats: {} },
      timeoutMs: 900,
      screenshotDir: 'test-results/route-runner/shots',
      reportDir: 'test-results/route-runner'
    })
    expect(slow.status).toBe('BLOCKED')
    expect(slow.observation.navError).toContain('超时')

    const stable = await inspectRoute(context, route({
      id: 'timeout.stable',
      path: '/stable',
      pageType: 'list',
      mainQuery: { name: 'stable', url: '/api/stable', method: 'get' }
    }), {
      origin: server.origin,
      role: 'admin',
      guard: { decisions: [], stats: {} },
      timeoutMs: 8000,
      queryWaitMs: 3000,
      screenshotDir: 'test-results/route-runner/shots',
      reportDir: 'test-results/route-runner'
    })
    expect(stable.status).toBe('PASS')
    expect(stable.finalUrl).toContain('/stable')
    expect(stable.consoleErrors).toHaveLength(0)
    expect(stable.requestFailures).toHaveLength(0)
  } finally {
    await server.close()
  }
})

test('未配置主查询与未观察到主查询是两种状态，都不能 PASS', async ({ context }) => {
  const server = await startServer()
  try {
    const plain = await inspectRoute(context, route({
      id: 'query.not-configured',
      path: '/plain',
      pageType: 'custom',
      mainQuery: null
    }), {
      origin: server.origin,
      role: 'admin',
      guard: { decisions: [], stats: {} },
      timeoutMs: 8000,
      screenshotDir: 'test-results/route-runner/shots',
      reportDir: 'test-results/route-runner'
    })
    expect(plain.mainQueryState).toBe('not-configured')
    expect(plain.status).toBe('WARN')

    const missing = await inspectRoute(context, route({
      id: 'query.not-observed',
      path: '/plain',
      pageType: 'custom',
      mainQuery: { name: 'never', url: '/api/never-called', method: 'get' }
    }), {
      origin: server.origin,
      role: 'admin',
      guard: { decisions: [], stats: {} },
      timeoutMs: 8000,
      queryWaitMs: 600,
      screenshotDir: 'test-results/route-runner/shots',
      reportDir: 'test-results/route-runner'
    })
    expect(missing.mainQueryState).toBe('not-observed')
    expect(missing.observation.mainQuery?.observed).toBe(false)
    expect(missing.status).toBe('WARN')
    expect(missing.reasons.join('；')).toContain('未观察到')
  } finally {
    await server.close()
  }
})