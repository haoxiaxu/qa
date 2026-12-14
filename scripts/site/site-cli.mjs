import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { QA_ROOT, argValues, ensureDir, loadEnv, relative, runDir, runId, siteConfigDir, writeJson } from './lib/util.mjs'

const steps = {
  scanRoutes: ['scripts/site/scan-routes.mjs'],
  scanApis: ['scripts/site/scan-apis.mjs'],
  registry: ['scripts/site/registry.mjs'],
  audit: ['scripts/site/audit-writes.mjs'],
  env: ['scripts/site/env-check.mjs'],
  ai: ['scripts/site/ai-check.mjs']
}

function run(key, args = []) {
  const [file] = steps[key]
  const result = spawnSync(process.execPath, [file, ...args], { cwd: QA_ROOT, stdio: 'inherit' })
  return result.status ?? 1
}

function inventory() {
  const flags = argValues()
  const id = String(flags.get('run') || runId())
  const limit = flags.get('limit')
  const only = flags.get('only')
  const role = flags.get('role') || 'admin'
  const fresh = flags.get('fresh')
  ensureDir(runDir(id))
  const env = {
    ...process.env,
    ...loadEnv(),
    SITE_RUN_ID: id,
    ...(limit ? { SITE_LIMIT: String(limit) } : {}),
    ...(only ? { SITE_ONLY: String(only) } : {}),
    ...(role ? { SITE_ROLE: String(role) } : {}),
    ...(fresh ? { SITE_FRESH: '1' } : {})
  }
  console.log(`[site] 巡检 run=${id} role=${role} limit=${limit || '全部'}`)
  const result = spawnSync('npx', ['playwright', 'test', '--config', 'playwright.site.config.ts', 'site/tests/inventory.spec.ts'], {
    cwd: QA_ROOT, stdio: 'inherit', shell: true, env
  })
  const summaryFile = path.join(runDir(id), 'summary.json')
  const hasSummary = fs.existsSync(summaryFile)
  console.log(`[site] 结果目录 ${relative(runDir(id))}${hasSummary ? '（已生成 summary.json）' : '（未生成 summary.json：巡检未进入路由循环，先看上面的失败原因）'}`)
  return result.status ?? 1
}

function day1() {
  const flags = argValues()
  const id = String(flags.get('run') || runId())
  const env = loadEnv()
  const report = { runAt: new Date().toISOString(), steps: {}, gate: { passed: false, reasons: [] } }
  report.steps.scanRoutes = run('scanRoutes')
  report.steps.scanApis = run('scanApis')
  report.steps.registry = run('registry')
  report.steps.audit = run('audit')
  report.steps.env = run('env', ['--run', id])
  report.steps.ai = run('ai', ['--run', id])

  const routes = JSON.parse(fs.readFileSync(path.join(siteConfigDir(), 'routes.generated.json'), 'utf8'))
  report.registry = routes.summary
  if (!env.BASE_URL) report.gate.reasons.push('BASE_URL 缺失')
  if (report.steps.env !== 0) report.gate.reasons.push('测试环境或账号验证未通过（见 reports/site 下 env-check.json）')
  if (report.steps.ai !== 0) report.gate.reasons.push('AI 网关不可用（见 ai-check.json），Agent 试点需降级')
  report.gate.passed = report.gate.reasons.length === 0
  writeJson(path.join(runDir(id), 'day1-gate.json'), report)
  console.log(JSON.stringify(report.gate, null, 2))
  console.log(JSON.stringify(report.steps, null, 2))
  return report.gate.passed ? 0 : 2
}

const command = process.argv[2]
if (command === 'day1') process.exitCode = day1()
else if (command === 'inventory') process.exitCode = inventory()
else if (command === 'scan') { run('scanRoutes'); run('scanApis'); run('registry') }
else if (command === 'audit') process.exitCode = run('audit')
else if (command === 'env') process.exitCode = run('env')
else if (command === 'ai') process.exitCode = run('ai')
else {
  console.error('用法：node scripts/site/site-cli.mjs <day1|inventory|scan|audit|env|ai>')
  process.exitCode = 1
}
