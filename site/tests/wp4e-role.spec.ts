import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import { aggregateRoleVerdict } from '../../scripts/site/lib/wp4e-role.mjs'
import { runWp4eRole } from '../lib/wp4e-role'
import type { SiteRole } from '../lib/session'

/**
 * WP4-E：12 条代表路由 × admin/viewer 权限观测。
 *
 * - 每个身份都实时读取 /api/auth/getUserInfo 与 /api/auth/menu；
 * - 记录菜单数量、菜单与路由映射、直接访问、登录重定向、受保护接口；
 * - 不使用 admin Token 代替 viewer，不伪造 userInfo/menuList；
 * - 缺少角色预期矩阵时保留真实观测并记 BLOCKED。
 */

const QA_ROOT = process.cwd()
const RUN_BUCKET = new Date().toISOString().slice(0, 13).replace(/[-T:]/g, '')
const RUN_ID = process.env.WP4E_ROLE_RUN_ID?.trim() || `wp4e-role-${RUN_BUCKET}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site/wp4e-role', RUN_ID)
const CONFIG_FILE = path.join(QA_ROOT, 'config/site/wp4e-role-pages.json')

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
const roles: SiteRole[] = ['admin', 'viewer']

for (const profile of config.routes) {
  for (const role of roles) {
    test(`@site @wp4e-role ${profile.name} ${role} 权限观测`, async ({ context }) => {
      test.setTimeout(180_000)

      const baseUrl = String(process.env.BASE_URL || '')
      if (!baseUrl) throw new Error('.env 缺少 BASE_URL')
      const origin = new URL(baseUrl).origin

      const policy = loadPolicy(path.join(QA_ROOT, 'config/site/request-policy.json'))
      const guard = await installPolicyGuard(context, { policy, origin })
      if (context.serviceWorkers().length > 0) {
        throw new Error('检测到已注册 Service Worker：只读守卫无法覆盖其请求，请保持 serviceWorkers: "block"')
      }

      const routeDir = path.join(REPORT_DIR, `${profile.key}.${role}`)
      const result = await runWp4eRole(context, profile, {
        origin,
        role,
        guard,
        reportDir: routeDir,
        timeoutMs: 120_000
      })
      writeJson(path.join(routeDir, 'request-decisions.json'), guard.decisions)
      console.log(`[wp4e] ${profile.key}.${role} ${result.status} ${result.reasonCode} ${result.durationMs}ms`)
      console.log(`[wp4e] ${profile.key}.${role} identity=${result.identity?.ok} menu=${result.menu?.count ?? '-'} mapped=${result.menu?.mapped} access=${result.access?.finalUrl || '-'} redirect=${result.access?.loginRedirect}`)
      console.log(`[wp4e] ${profile.key}.${role} api=${result.protectedApi?.observed ? `${result.protectedApi.httpStatus}/${result.protectedApi.code}` : 'not-observed'} writes=${result.safety?.writeCount ?? 0}`)

      if (result.executionError || result.reasonCode === 'execution-error') {
        expect(result.status, `执行异常必须判 FAIL：${result.reasons.join('；')}`).toBe('PASS')
      }
      if (['BLOCKED', 'NOT_APPLICABLE'].includes(result.status)) {
        test.skip(true, `${result.reasonCode}: ${result.reasons.join('；')}`)
        return
      }
      // FAIL 是真实权限观测结论，必须让 Playwright 同步失败，保证三份结论一致。
      expect(result.status, `${profile.name}/${role} 未通过：${result.reasonCode} ${result.reasons.join('；')}`).toBe('PASS')
    })
  }
}

test.afterAll(async () => {
  const collected: any[] = []
  for (const profile of config.routes) {
    for (const role of roles) {
      const file = path.join(REPORT_DIR, `${profile.key}.${role}`, 'chain.json')
      if (fs.existsSync(file)) collected.push(JSON.parse(fs.readFileSync(file, 'utf8')))
    }
  }
  const aggregate = aggregateRoleVerdict(collected)
  const routeRows = config.routes.map((profile: any) => {
    const admin = collected.find((item) => item.key === profile.key && item.role === 'admin')
    const viewer = collected.find((item) => item.key === profile.key && item.role === 'viewer')
    const statuses = [admin?.status, viewer?.status].filter(Boolean)
    const status = statuses.includes('FAIL') ? 'FAIL' : (statuses.includes('BLOCKED') ? 'BLOCKED' : (statuses.length === 2 ? 'PASS' : 'MISSING'))
    return {
      key: profile.key,
      routeId: profile.routeId,
      name: profile.name,
      path: profile.path,
      adminStatus: admin?.status || null,
      viewerStatus: viewer?.status || null,
      status,
      admin: admin ? { menuMapped: admin.menu?.mapped, menuCount: admin.menu?.count, accessible: admin.access?.rendered, loginRedirect: admin.access?.loginRedirect, apiHttp: admin.protectedApi?.httpStatus, apiCode: admin.protectedApi?.code, reasonCode: admin.reasonCode } : null,
      viewer: viewer ? { menuMapped: viewer.menu?.mapped, menuCount: viewer.menu?.count, accessible: viewer.access?.rendered, loginRedirect: viewer.access?.loginRedirect, apiHttp: viewer.protectedApi?.httpStatus, apiCode: viewer.protectedApi?.code, reasonCode: viewer.reasonCode } : null
    }
  })
  const summary = {
    run: RUN_ID,
    generatedAt: new Date().toISOString(),
    scope: 'WP4-E 12 条代表路由 × admin/viewer 权限观测',
    total: collected.length,
    expectedTotal: config.routes.length * roles.length,
    coverageComplete: collected.length === config.routes.length * roles.length,
    aggregate,
    safety: { writeCount: collected.reduce((sum, item) => sum + Number(item.safety?.writeCount || 0), 0) },
    identities: roles.map((role) => {
      const rows = collected.filter((item) => item.role === role)
      return {
        role,
        identityOk: rows.filter((item) => item.identity?.ok).length,
        menuCount: rows[0]?.menu?.count ?? null,
        menuCode: rows[0]?.menu?.code ?? null,
        identityHttpStatus: rows[0]?.identity?.httpStatus ?? null,
        identityCode: rows[0]?.identity?.code ?? null
      }
    }),
    routes: routeRows,
    suspectedGuardGaps: collected
      .filter((item) => item.suspectedGuardGap)
      .map((item) => ({
        key: item.key,
        routeId: item.routeId,
        role: item.role,
        reason: '菜单无对应节点，但直接访问成功且受保护接口 HTTP 200/code 0；疑似菜单-路由守卫不一致，需权限定义确认'
      })),
    observations: collected.map((item) => ({
      key: item.key,
      routeId: item.routeId,
      role: item.role,
      status: item.status,
      reasonCode: item.reasonCode,
      reasons: item.reasons,
      identityOk: item.identity?.ok,
      menuCount: item.menu?.count,
      menuMapped: item.menu?.mapped,
      finalUrl: item.access?.finalUrl,
      loginRedirect: item.access?.loginRedirect,
      suspectedGuardGap: Boolean(item.suspectedGuardGap),
      protectedApi: item.protectedApi,
      durationMs: item.durationMs
    }))
  }
  writeJson(path.join(REPORT_DIR, 'summary.json'), summary)

  const byRole = aggregate.byRole as any
  const lines = [
    `# WP4-E 角色权限观测（${RUN_ID}）`,
    '',
    `- 生成时间：${summary.generatedAt}`,
    `- 范围：${summary.total}/${summary.expectedTotal} 组（12 路由 × admin/viewer）`,
    `- 汇总：**${aggregate.status}** / ${aggregate.reasonCode}`,
    `- PASS ${aggregate.counts.PASS}、FAIL ${aggregate.counts.FAIL}、BLOCKED ${aggregate.counts.BLOCKED}、N/A ${aggregate.counts.NOT_APPLICABLE}`,
    `- admin：PASS ${byRole.admin.PASS} / FAIL ${byRole.admin.FAIL} / BLOCKED ${byRole.admin.BLOCKED}`,
    `- viewer：PASS ${byRole.viewer.PASS} / FAIL ${byRole.viewer.FAIL} / BLOCKED ${byRole.viewer.BLOCKED}`,
    `- 业务写请求：${summary.safety.writeCount}`,
    '',
    '| 路由 | admin 菜单/访问 | admin 结论 | viewer 菜单/访问 | viewer 结论 | 路由结论 |',
    '| --- | --- | --- | --- | --- | --- |'
  ]
  for (const route of routeRows) {
    const cell = (value: any) => value ? `${value.menuMapped ? '有' : '无'}/${value.accessible ? '可访问' : (value.loginRedirect ? '登录重定向' : '不可访问')}` : '-'
    lines.push(`| \`${route.routeId}\` | ${cell(route.admin)} | **${route.adminStatus || '-'}** | ${cell(route.viewer)} | **${route.viewerStatus || '-'}** | **${route.status}** |`)
  }
  lines.push('', '## 结论说明', '')
  for (const item of summary.observations.filter((row) => row.status !== 'PASS')) {
    lines.push(`- \`${item.routeId}\` / ${item.role} ${item.status} / ${item.reasonCode}：${(item.reasons || []).join('；')}`)
  }
  if (summary.suspectedGuardGaps.length) {
    lines.push('', '## 疑似菜单-路由守卫缺口（保留观测，未冒充权限缺陷）', '')
    for (const item of summary.suspectedGuardGaps) {
      lines.push(`- \`${item.routeId}\` / ${item.role}：${item.reason}`)
    }
  }
  if (summary.identities.some((item) => !item.identityOk)) {
    lines.push('', '> 身份不可用的角色未继续做权限断言；其 12 组均记 BLOCKED，详见各路由 chain.json。')
  }
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(path.join(REPORT_DIR, 'summary.md'), `${lines.join('\n')}\n`)

  console.log(`[wp4e] summary ${aggregate.status} total=${summary.total}/${summary.expectedTotal} PASS=${aggregate.counts.PASS} FAIL=${aggregate.counts.FAIL} BLOCKED=${aggregate.counts.BLOCKED}`)
})