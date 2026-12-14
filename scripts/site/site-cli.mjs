import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { QA_ROOT, argValues, ensureDir, loadEnv, readJson, relative, runDir, runId, siteConfigDir, writeJson } from './lib/util.mjs'

const steps = {
  scanRoutes: ['scripts/site/scan-routes.mjs'],
  scanApis: ['scripts/site/scan-apis.mjs'],
  registry: ['scripts/site/registry.mjs'],
  audit: ['scripts/site/audit-writes.mjs'],
  env: ['scripts/site/env-check.mjs'],
  ai: ['scripts/site/ai-check.mjs']
}

const REQUIRED_STEPS = ['typecheck', 'scanRoutes', 'scanApis', 'registry', 'audit', 'env', 'ai']

function run(key, args = []) {
  const [file] = steps[key]
  const result = spawnSync(process.execPath, [file, ...args], { cwd: QA_ROOT, stdio: 'inherit' })
  return result.status ?? 1
}

function runTypecheck() {
  const result = spawnSync('npx', ['tsc', '--noEmit', '-p', 'tsconfig.site.json'], { cwd: QA_ROOT, stdio: 'inherit', shell: true })
  return result.status ?? 1
}

function inventoryWith({ id, only, limit, role = 'admin', fresh = false }) {
  ensureDir(runDir(id))
  const env = {
    ...process.env,
    ...loadEnv(),
    SITE_RUN_ID: id,
    SITE_ROLE: role,
    ...(limit ? { SITE_LIMIT: String(limit) } : {}),
    ...(only ? { SITE_ONLY: String(only) } : {}),
    ...(fresh ? { SITE_FRESH: '1' } : {})
  }
  console.log(`[site] 巡检 run=${id} role=${role} 路由=${only || (limit ? `前 ${limit} 条` : '全部')}`)
  const result = spawnSync('npx', ['playwright', 'test', '--config', 'playwright.site.config.ts', 'site/tests/inventory.spec.ts'], {
    cwd: QA_ROOT, stdio: 'inherit', shell: true, env
  })
  const summaryFile = path.join(runDir(id), 'summary.json')
  const hasSummary = fs.existsSync(summaryFile)
  console.log(`[site] 结果目录 ${relative(runDir(id))}${hasSummary ? '（已生成 summary.json）' : '（未生成 summary.json：巡检未进入路由循环，先看上面的失败原因）'}`)
  return result.status ?? 1
}

function inventory() {
  const flags = argValues()
  return inventoryWith({
    id: String(flags.get('run') || runId()),
    only: flags.get('only'),
    limit: flags.get('limit'),
    role: String(flags.get('role') || 'admin'),
    fresh: Boolean(flags.get('fresh'))
  })
}

/**
 * 冒烟只跑人工指定的代表路由，不用「前 N 条」代替。
 * 指定清单在 config/site/smoke-routes.json，新增/替换必须人工确认。
 */
function smoke() {
  const flags = argValues()
  const configFile = path.join(siteConfigDir(), 'smoke-routes.json')
  const config = readJson(configFile, null)
  const ids = Array.isArray(config?.routes) ? config.routes.filter((item) => typeof item === 'string' && item.trim()) : []
  if (!ids.length) {
    console.error(`[site:smoke] ${relative(configFile)} 没有指定路由；请人工挑选代表性路由后再跑`)
    return 1
  }
  const pages = readJson(path.join(siteConfigDir(), 'pages.json'), null)
  const known = new Set((pages?.pages || []).map((item) => item.id))
  const unknown = ids.filter((id) => !known.has(id))
  if (unknown.length) {
    console.error(`[site:smoke] 以下路由不在 pages.json 中：${unknown.join(', ')}`)
    return 1
  }
  return inventoryWith({
    id: String(flags.get('run') || runId()),
    only: ids.join(','),
    role: String(flags.get('role') || 'admin'),
    fresh: true
  })
}

function readIdentity(role) {
  return readJson(path.join(siteConfigDir(), `identity.${role}.json`), null)
}

function readMenu(role) {
  return readJson(path.join(siteConfigDir(), `menu.${role}.json`), null)
}

function day1() {
  const flags = argValues()
  const id = String(flags.get('run') || runId())
  const env = loadEnv()
  const report = { runAt: new Date().toISOString(), steps: {}, checks: {}, gate: { passed: false, reasons: [] } }

  report.steps.typecheck = runTypecheck()
  report.steps.scanRoutes = run('scanRoutes')
  report.steps.scanApis = run('scanApis')
  report.steps.registry = run('registry')
  report.steps.audit = run('audit')
  report.steps.env = run('env', ['--run', id])
  report.steps.ai = run('ai', ['--run', id])

  // 所有必需步骤都必须为 0；任何一步失败都写进 gate.reasons，不静默放过。
  for (const key of REQUIRED_STEPS) {
    if (report.steps[key] !== 0) report.gate.reasons.push(`${key} 退出码 ${report.steps[key]}`)
  }

  const routes = readJson(path.join(siteConfigDir(), 'routes.generated.json'), null)
  report.registry = routes?.summary || null
  const expected = { pages: 106, distinctComponents: 95, dynamic: 26 }
  const actual = {
    pages: routes?.summary?.pages,
    distinctComponents: routes?.summary?.distinctComponents,
    dynamic: routes?.summary?.dynamic
  }
  report.checks.routeBaseline = { expected, actual, ok: Object.keys(expected).every((key) => expected[key] === actual[key]) }
  if (!report.checks.routeBaseline.ok) {
    report.gate.reasons.push(`路由基线与 106/95/26 不一致：${JSON.stringify(actual)}`)
  }

  const admin = readIdentity('admin')
  const viewer = readIdentity('viewer')
  const viewerMenu = readMenu('viewer')
  report.checks.identities = {
    admin: { exists: Boolean(admin), hasUserInfo: Boolean(admin?.userInfo) },
    viewer: { exists: Boolean(viewer), hasUserInfo: Boolean(viewer?.userInfo) },
    viewerMenu: {
      exists: Boolean(viewerMenu),
      count: typeof viewerMenu?.menu?.count === 'number' ? viewerMenu.menu.count : null
    }
  }
  if (!admin?.userInfo) report.gate.reasons.push('admin 身份文件缺失或没有 userInfo（见 identity.admin.json）')
  if (!viewer?.userInfo) report.gate.reasons.push('普通用户身份文件缺失或没有 userInfo（见 identity.viewer.json）')
  if (typeof viewerMenu?.menu?.count !== 'number') report.gate.reasons.push('普通用户菜单数据缺失（menu.viewer.json 没有 count）')

  const envReport = readJson(path.join(runDir(id), 'env-check.json'), null)
  report.checks.roleDivergence = envReport?.roleDivergence || null
  report.checks.viewerMenuEmpty = viewerMenu?.menu?.count === 0
  if (!env.BASE_URL) report.gate.reasons.push('BASE_URL 缺失')

  report.gate.passed = report.gate.reasons.length === 0
  writeJson(path.join(runDir(id), 'day1-gate.json'), report)
  console.log(JSON.stringify(report.gate, null, 2))
  console.log(JSON.stringify(report.steps, null, 2))
  console.log(JSON.stringify(report.checks, null, 2))
  return report.gate.passed ? 0 : 2
}

const command = process.argv[2]
if (command === 'day1') process.exitCode = day1()
else if (command === 'inventory') process.exitCode = inventory()
else if (command === 'smoke') process.exitCode = smoke()
else if (command === 'scan') {
  const codes = [run('scanRoutes'), run('scanApis'), run('registry')]
  process.exitCode = codes.every((code) => code === 0) ? 0 : 1
} else if (command === 'audit') process.exitCode = run('audit')
else if (command === 'env') process.exitCode = run('env')
else if (command === 'ai') process.exitCode = run('ai')
else {
  console.error('用法：node scripts/site/site-cli.mjs <day1|inventory|smoke|scan|audit|env|ai>')
  process.exitCode = 1
}