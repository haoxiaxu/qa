import test from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregateRoleVerdict,
  checkProtectedApi,
  classifyRoleObservation,
  flattenMenu,
  mapRouteToMenu,
  normalizeMenuPath,
  renderRoleMarkdown
} from '../site/lib/wp4e-role.mjs'

const route = { routeId: 'platform.UserManage', name: '用户管理', path: '/userManage', menuPath: 'UserManage' }

function obs(overrides = {}) {
  return {
    role: 'admin',
    identity: { ok: true, httpStatus: 200, code: 0, accountMasked: 'ad***n', whetherAdmin: true },
    menu: { ok: true, count: 9, code: 0, mapped: true, matches: [{ name: '用户管理', path: 'UserManage', type: 1 }] },
    access: { finalUrl: 'http://x/userManage', rendered: true, loginRedirect: false, textLength: 900 },
    protectedApi: { configured: true, observed: true, method: 'POST', path: '/api/sys/user/page', httpStatus: 200, code: 0 },
    authFailures: [],
    safety: { writeCount: 0 },
    ...overrides
  }
}

test('normalizeMenuPath：去协议、query、首尾斜杠并折叠重复斜杠', () => {
  assert.equal(normalizeMenuPath('http://x/UserManage/?a=1'), 'usermanage')
  assert.equal(normalizeMenuPath('/api//sys/menu/tree'), 'api/sys/menu/tree')
})

test('flattenMenu：递归保留层级与 path/type', () => {
  const flat = flattenMenu([{ name: '成果转化', type: 0, children: [{ name: '商机管理', path: 'BusinessManage', type: 1, children: [{ name: '结项', path: 'BusinessFinish', type: 2 }] }] }])
  assert.equal(flat.length, 3)
  assert.equal(flat[1].path, 'BusinessManage')
  assert.equal(flat[2].depth, 2)
})

test('mapRouteToMenu：按 path 映射，不做名称模糊匹配', () => {
  const menu = flattenMenu([{ name: '用户管理', path: 'UserManage', type: 1 }, { name: '数据看板', path: 'DataBoard', type: 1 }])
  assert.equal(mapRouteToMenu(menu, route).mapped, true)
  const dataGovernance = { routeId: 'web.DataGovernance', menuPath: 'DataGovernance', path: '/dataGovernance' }
  const result = mapRouteToMenu(menu, dataGovernance)
  assert.equal(result.mapped, false)
  assert.deepEqual(result.matches, [])
})

test('mapRouteToMenu：菜单为空时不把空集合当有权限', () => {
  assert.equal(mapRouteToMenu([], route).mapped, false)
})

test('checkProtectedApi：精确匹配路径并保留 HTTP/code', () => {
  const hit = checkProtectedApi({ method: 'POST', path: '/api/sys/user/page' }, [
    { method: 'POST', url: '/api/sys/user/page', httpStatus: 200, code: 0 }
  ])
  assert.equal(hit.observed, true)
  assert.equal(hit.httpStatus, 200)
})

test('checkProtectedApi：容忍菜单接口的双斜杠路径', () => {
  const hit = checkProtectedApi({ method: 'GET', path: '/api/sys/menu/tree' }, [
    { method: 'GET', url: '/api//sys/menu/tree', httpStatus: 200, code: 0 }
  ])
  assert.equal(hit.observed, true)
})

test('classifyRoleObservation：身份不可用 → BLOCKED，不再断言页面权限', () => {
  const verdict = classifyRoleObservation(route, obs({
    role: 'viewer',
    identity: { ok: false, httpStatus: 200, code: 401, msg: '登录过期，请重新登录' },
    menu: { ok: false, count: null, code: 401, mapped: false },
    access: { loginRedirect: true, rendered: false, finalUrl: 'http://x/login' }
  }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'identity-unavailable')
  assert.match(verdict.reasons[0], /code 401/)
})

test('classifyRoleObservation：菜单接口失败 → BLOCKED', () => {
  const verdict = classifyRoleObservation(route, obs({ menu: { ok: false, count: null, code: 500, mapped: false } }))
  assert.equal(verdict.reasonCode, 'menu-unavailable')
})

test('classifyRoleObservation：菜单无映射但直访成功 → BLOCKED，保留疑似守卫缺口观测', () => {
  const verdict = classifyRoleObservation({ ...route, routeId: 'web.DataGovernance', path: '/dataGovernance', menuPath: 'DataGovernance' }, obs({
    menu: { ok: true, count: 9, mapped: false, matches: [] },
    protectedApi: { configured: true, observed: true, method: 'POST', path: '/api/sys/data-governance/dashboard/core', httpStatus: 200, code: 0 }
  }))
  assert.equal(verdict.status, 'BLOCKED')
  assert.equal(verdict.reasonCode, 'menu-unmapped')
  assert.ok(verdict.reasons.some((item) => item.includes('直接访问成功')))
  assert.ok(verdict.reasons.some((item) => item.includes('HTTP 200/code 0')))
  assert.equal(verdict.suspectedGuardGap, true)
  const denied = classifyRoleObservation({ ...route, routeId: 'platform.RoleManage', path: '/roleManage', menuPath: 'RoleManage' }, obs({
    menu: { ok: true, count: 8, mapped: false, matches: [] },
    access: { loginRedirect: true, rendered: false, finalUrl: 'http://x/login' },
    protectedApi: { configured: true, observed: true, method: 'GET', path: '/api/sys/role/page', httpStatus: 200, code: 403 }
  }))
  assert.equal(denied.status, 'BLOCKED')
  assert.equal(denied.suspectedGuardGap, false)
})

test('classifyRoleObservation：菜单有权限但登录重定向/页面异常 → FAIL', () => {
  assert.equal(classifyRoleObservation(route, obs({ access: { loginRedirect: true, rendered: false, finalUrl: 'http://x/login' } })).reasonCode, 'menu-allowed-login-redirect')
  assert.equal(classifyRoleObservation(route, obs({ access: { loginRedirect: false, rendered: false, textLength: 10, finalUrl: 'http://x/userManage' } })).reasonCode, 'menu-allowed-page-abnormal')
})

test('classifyRoleObservation：受保护接口 401 或 code 异常 → FAIL', () => {
  const auth = classifyRoleObservation(route, obs({ authFailures: [{ method: 'POST', path: '/api/sys/user/page', httpStatus: 200, code: 401 }] }))
  assert.equal(auth.reasonCode, 'protected-api-auth-failed')
  const http = classifyRoleObservation(route, obs({ protectedApi: { configured: true, observed: true, method: 'POST', path: '/api/sys/user/page', httpStatus: 500, code: 500 } }))
  assert.equal(http.reasonCode, 'protected-api-http')
  const biz = classifyRoleObservation(route, obs({ protectedApi: { configured: true, observed: true, method: 'POST', path: '/api/sys/user/page', httpStatus: 200, code: 7 } }))
  assert.equal(biz.reasonCode, 'protected-api-biz')
})

test('classifyRoleObservation：菜单与访问一致且接口成功 → PASS', () => {
  const verdict = classifyRoleObservation(route, obs())
  assert.equal(verdict.status, 'PASS')
  assert.equal(verdict.reasonCode, 'menu-route-consistent')
})

test('aggregateRoleVerdict：按角色统计，BLOCKED 优先于 PASS', () => {
  const result = aggregateRoleVerdict([
    { role: 'admin', status: 'PASS' },
    { role: 'admin', status: 'PASS' },
    { role: 'viewer', status: 'BLOCKED' },
    { role: 'viewer', status: 'BLOCKED' }
  ])
  assert.equal(result.status, 'BLOCKED')
  assert.equal(result.byRole.admin.PASS, 2)
  assert.equal(result.byRole.viewer.BLOCKED, 2)
})

test('renderRoleMarkdown：写入身份、菜单、访问与原因', () => {
  const md = renderRoleMarkdown({
    name: '用户管理', routeId: 'platform.UserManage', role: 'admin', status: 'PASS', reasonCode: 'menu-route-consistent',
    identity: { ok: true, httpStatus: 200, code: 0, accountMasked: 'ad***n', whetherAdmin: true },
    menu: { count: 9, mapped: true, matches: [{ name: '用户管理', path: 'UserManage', type: 1 }] },
    access: { finalUrl: 'http://x/userManage', loginRedirect: false },
    protectedApi: { configured: true, method: 'POST', path: '/api/sys/user/page', observed: true, httpStatus: 200, code: 0 },
    safety: { writeCount: 0 }, durationMs: 10, reasons: []
  })
  assert.match(md, /结论：\*\*PASS\*\*/)
  assert.match(md, /路由映射：有/)
  assert.match(md, /命中菜单/)
})