/**
 * WP4-E：12 条代表路由 × admin/viewer 的权限观测纯判定层。
 *
 * 只消费真实身份、真实菜单、直接访问与受保护接口结果。没有角色预期矩阵时，
 * 菜单缺失或访问差异只记录为观测，不冒充“权限正确/缺陷”结论。
 */
import { blocked, failed, passed } from './chain-kit.mjs'

export function normalizeMenuPath(value) {
  return String(value ?? '')
    .trim()
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase()
}

export function flattenMenu(nodes, depth = 0, out = []) {
  for (const node of nodes || []) {
    const name = String(node?.name || node?.menuName || node?.title || '').trim()
    const menuPath = String(node?.path || node?.url || '').trim()
    out.push({ name, path: menuPath, type: node?.type ?? null, depth })
    if (Array.isArray(node?.children) && node.children.length) flattenMenu(node.children, depth + 1, out)
  }
  return out
}

/** 只按菜单 path 与路由 menuPath 映射；名称相同不作为权限映射依据，避免把“展示名”当权限。 */
export function mapRouteToMenu(menuNodes, route) {
  const expected = normalizeMenuPath(route.menuPath || route.routeId?.split('.').pop())
  const matches = (menuNodes || []).filter((node) => {
    const nodePath = normalizeMenuPath(node.path)
    if (!nodePath) return false
    return nodePath === expected || nodePath.endsWith(`/${expected}`)
  })
  return {
    mapped: matches.length > 0,
    expected,
    matches: matches.map((node) => ({ name: node.name, path: node.path, type: node.type, depth: node.depth }))
  }
}

export function checkProtectedApi(expected, observed = []) {
  if (!expected) return { configured: false, observed: false, method: '', path: '', httpStatus: null, code: null }
  const hit = (observed || []).find((item) => {
    if (String(item.method || '').toUpperCase() !== String(expected.method || 'GET').toUpperCase()) return false
    const url = String(item.url || '').replace(/\/+/g, '/')
    const expectedPath = String(expected.path || '').replace(/\/+/g, '/')
    return expected.match === 'prefix' ? url.includes(expectedPath) : url.split('?')[0].endsWith(expectedPath)
  })
  return {
    configured: true,
    observed: Boolean(hit),
    method: expected.method,
    path: expected.path,
    httpStatus: hit?.httpStatus ?? null,
    code: hit?.code ?? null
  }
}

export function classifyRoleObservation(route, obs = {}) {
  const expected = [
    '使用真实账号身份，不复制其他角色 Token',
    '获取真实 /api/auth/menu 菜单并记录数量',
    '将菜单与实际路由进行映射',
    '直接访问指定路由并记录是否登录重定向',
    '捕获受保护接口的请求与响应',
    '菜单权限与直接访问权限一致'
  ]
  const identity = obs.identity || {}
  if (!identity.ok) {
    return blocked('identity-unavailable', [
      `${obs.role} 实时身份不可用：GET /api/auth/getUserInfo HTTP ${identity.httpStatus ?? '-'} / code ${identity.code ?? '-'}${identity.msg ? `（${identity.msg}）` : ''}`,
      '未用失效身份继续断言页面权限；需更新该角色 Token 后重跑'
    ], expected)
  }
  const menu = obs.menu || {}
  if (!menu.ok) {
    return blocked('menu-unavailable', [
      `${obs.role} 菜单接口不可用：HTTP ${menu.httpStatus ?? '-'} / code ${menu.code ?? '-'}${menu.msg ? `（${menu.msg}）` : ''}`,
      '没有真实菜单数据，无法判断菜单权限与直接访问是否一致'
    ], expected)
  }
  if (!menu.mapped) {
    const suspectedGuardGap = Boolean(
      obs.access?.rendered
      && !obs.access?.loginRedirect
      && obs.protectedApi?.configured
      && obs.protectedApi?.observed
      && obs.protectedApi?.httpStatus === 200
      && obs.protectedApi?.code === 0
    )
    const verdict = blocked('menu-unmapped', [
      `菜单树没有与路由 ${route.routeId}（${route.path}）对应的 path=${route.menuPath} 节点`,
      `直接访问${obs.access?.loginRedirect ? '被重定向到登录页' : (obs.access?.rendered ? '成功' : '未正常渲染')}${obs.protectedApi?.configured ? `，受保护接口 ${obs.protectedApi.observed ? `HTTP ${obs.protectedApi.httpStatus}/code ${obs.protectedApi.code}` : '未观测到'}` : ''}`,
      '缺少角色权限预期矩阵，保留真实观测并记 BLOCKED，不把观测当作权限正确性验收'
    ], expected)
    return { ...verdict, suspectedGuardGap }
  }
  if (obs.access?.loginRedirect) {
    return failed('menu-allowed-login-redirect', ['菜单中存在该路由，但直接访问被重定向到登录页'], expected)
  }
  if (!obs.access?.rendered) {
    return failed('menu-allowed-page-abnormal', [`菜单中存在该路由，但页面未正常渲染（正文 ${obs.access?.textLength ?? 0} 字）`], expected)
  }
  if (obs.authFailures?.length) {
    return failed('protected-api-auth-failed', obs.authFailures.map((item) => `${item.method} ${item.path} HTTP ${item.httpStatus}/code ${item.code}`), expected)
  }
  if (obs.protectedApi?.configured) {
    if (!obs.protectedApi.observed) return failed('protected-api-not-observed', [`未捕获受保护接口 ${obs.protectedApi.method} ${obs.protectedApi.path}`], expected)
    if (obs.protectedApi.httpStatus !== 200) return failed('protected-api-http', [`${obs.protectedApi.path} HTTP ${obs.protectedApi.httpStatus}`], expected)
    if (obs.protectedApi.code !== 0) return failed('protected-api-biz', [`${obs.protectedApi.path} code ${obs.protectedApi.code}`], expected)
  }
  return passed('menu-route-consistent', expected)
}

export function aggregateRoleVerdict(results = []) {
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_APPLICABLE: 0 }
  for (const item of results) if (counts[item.status] !== undefined) counts[item.status] += 1
  const byRole = ['admin', 'viewer'].reduce((acc, role) => {
    const rows = results.filter((item) => item.role === role)
    acc[role] = {
      total: rows.length,
      PASS: rows.filter((item) => item.status === 'PASS').length,
      FAIL: rows.filter((item) => item.status === 'FAIL').length,
      BLOCKED: rows.filter((item) => item.status === 'BLOCKED').length,
      NOT_APPLICABLE: rows.filter((item) => item.status === 'NOT_APPLICABLE').length
    }
    return acc
  }, {})
  const status = counts.FAIL > 0 ? 'FAIL' : (counts.BLOCKED > 0 ? 'BLOCKED' : (counts.PASS > 0 ? 'PASS' : 'NOT_APPLICABLE'))
  return {
    status,
    reasonCode: status === 'PASS' ? 'role-observations-consistent' : `${status.toLowerCase()}-present`,
    total: results.length,
    counts,
    byRole
  }
}

export function renderRoleMarkdown(result) {
  const lines = [
    `# ${result.name}（${result.routeId}）/ ${result.role} 权限观测`,
    '',
    `- 结论：**${result.status}** / ${result.reasonCode}`,
    `- 身份：${result.identity?.ok ? '有效' : '不可用'}（HTTP ${result.identity?.httpStatus ?? '-'} / code ${result.identity?.code ?? '-'}）`,
    `- 账号：${result.identity?.accountMasked || '-'}；whetherAdmin：${result.identity?.whetherAdmin ?? '-'}`,
    `- 菜单数量：${result.menu?.count ?? '-'}；路由映射：${result.menu?.mapped ? '有' : '无'}`,
    `- 直接访问：${result.access?.finalUrl || '-'}${result.access?.loginRedirect ? '（登录重定向）' : ''}`,
    `- 受保护接口：${result.protectedApi?.configured ? `${result.protectedApi.method} ${result.protectedApi.path} → ${result.protectedApi.observed ? `HTTP ${result.protectedApi.httpStatus}/code ${result.protectedApi.code}` : '未观测到'}` : '未配置'}`,
    `- 业务写请求：${result.safety?.writeCount ?? 0}`,
    `- 耗时：${result.durationMs} ms`,
    ''
  ]
  if (result.reasons?.length) lines.push('## 原因', '', ...result.reasons.map((item) => `- ${item}`), '')
  if (result.menu?.matches?.length) {
    lines.push('## 命中菜单', '', ...result.menu.matches.map((item) => `- ${item.name}（path=${item.path}，type=${item.type}）`), '')
  }
  if (result.safety?.writeRequests?.length) {
    lines.push('## 写请求', '', ...result.safety.writeRequests.map((item) => `- ${item.method} ${item.url}（${item.action}）`), '')
  }
  return `${lines.join('\n')}\n`
}