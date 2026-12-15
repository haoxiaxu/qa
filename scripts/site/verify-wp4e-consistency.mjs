#!/usr/bin/env node
/**
 * 校验 WP4-E 三份结论一致：
 * 1. 24 份 chain.json 的 status；
 * 2. summary.json 的逐组结果与聚合；
 * 3. Playwright JSON reporter 的 passed/failed/skipped。
 *
 * 映射固定：PASS→passed，FAIL→failed，BLOCKED/NOT_APPLICABLE→skipped。
 */
import fs from 'node:fs'
import path from 'node:path'

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name)
  return index >= 0 ? String(process.argv[index + 1] || '') : fallback
}

const QA_ROOT = process.cwd()
const RUN_ID = arg('--run', process.env.WP4E_ROLE_RUN_ID?.trim() || '')
if (!RUN_ID) {
  console.error('缺少 --run 或 WP4E_ROLE_RUN_ID')
  process.exit(2)
}
const RUN_DIR = path.join(QA_ROOT, 'reports/site/wp4e-role', RUN_ID)
const SUMMARY_FILE = path.join(RUN_DIR, 'summary.json')
const PLAYWRIGHT_FILE = path.resolve(arg('--playwright', path.join(QA_ROOT, 'reports/site', RUN_ID, 'playwright.json')))
const CONFIG_FILE = path.join(QA_ROOT, 'config/site/wp4e-role-pages.json')

for (const file of [SUMMARY_FILE, PLAYWRIGHT_FILE, CONFIG_FILE]) {
  if (!fs.existsSync(file)) {
    console.error(`缺少文件：${file}`)
    process.exit(2)
  }
}

const summary = JSON.parse(fs.readFileSync(SUMMARY_FILE, 'utf8'))
const playwright = JSON.parse(fs.readFileSync(PLAYWRIGHT_FILE, 'utf8'))
const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))

function collectSpecs(suite, out = []) {
  for (const spec of suite.specs || []) out.push(spec)
  for (const child of suite.suites || []) collectSpecs(child, out)
  return out
}
const specs = (playwright.suites || []).flatMap((suite) => collectSpecs(suite))
const specByTitle = new Map(specs.map((spec) => [spec.title, spec]))

const expectedTestStatus = { PASS: 'passed', FAIL: 'failed', BLOCKED: 'skipped', NOT_APPLICABLE: 'skipped' }
const actualStatus = (spec) => {
  const tests = spec.tests || []
  const results = tests.flatMap((item) => item.results || [])
  return results.length ? results[results.length - 1].status : 'missing'
}

const observations = summary.observations || []
const mismatches = []
const rows = []

for (const route of config.routes) {
  for (const role of ['admin', 'viewer']) {
    const dir = path.join(RUN_DIR, `${route.key}.${role}`)
    const chainFile = path.join(dir, 'chain.json')
    const chain = fs.existsSync(chainFile) ? JSON.parse(fs.readFileSync(chainFile, 'utf8')) : null
    const summarized = observations.find((item) => item.key === route.key && item.role === role) || null
    const title = `@site @wp4e-role ${route.name} ${role} 权限观测`
    const spec = specByTitle.get(title) || null
    const pwStatus = spec ? actualStatus(spec) : 'missing'
    const expected = chain ? expectedTestStatus[chain.status] : 'missing'
    const ok = Boolean(chain && summarized && spec && pwStatus === expected && summarized.status === chain.status)
    if (!ok) {
      mismatches.push({
        key: `${route.key}.${role}`,
        routeId: route.routeId,
        role,
        chainStatus: chain?.status || null,
        summaryStatus: summarized?.status || null,
        playwrightStatus: pwStatus,
        expectedPlaywrightStatus: expected,
        testFound: Boolean(spec)
      })
    }
    rows.push({ key: `${route.key}.${role}`, routeId: route.routeId, role, chainStatus: chain?.status || null, summaryStatus: summarized?.status || null, playwrightStatus: pwStatus, expectedPlaywrightStatus: expected, ok })
  }
}

const counts = rows.reduce((acc, row) => {
  acc.chain[row.chainStatus || 'MISSING'] = (acc.chain[row.chainStatus || 'MISSING'] || 0) + 1
  acc.playwright[row.playwrightStatus || 'MISSING'] = (acc.playwright[row.playwrightStatus || 'MISSING'] || 0) + 1
  return acc
}, { chain: {}, playwright: {} })

const result = {
  run: RUN_ID,
  checkedAt: new Date().toISOString(),
  configRoutes: config.routes.length,
  expectedObservations: config.routes.length * 2,
  summaryObservations: observations.length,
  playwrightSpecs: specs.length,
  coverageComplete: summary.coverageComplete === true,
  aggregateStatus: summary.aggregate?.status || null,
  counts,
  mismatchCount: mismatches.length,
  mismatches,
  rows,
  ok: mismatches.length === 0
    && summary.coverageComplete === true
    && observations.length === config.routes.length * 2
}

fs.writeFileSync(path.join(RUN_DIR, 'consistency.json'), `${JSON.stringify(result, null, 2)}\n`)
summary.playwright = {
  source: path.relative(QA_ROOT, PLAYWRIGHT_FILE).replace(/\\/g, '/'),
  total: specs.length,
  passed: counts.playwright.passed || 0,
  failed: counts.playwright.failed || 0,
  skipped: counts.playwright.skipped || 0,
  consistent: result.ok
}
fs.writeFileSync(SUMMARY_FILE, `${JSON.stringify(summary, null, 2)}\n`)

console.log(JSON.stringify({ run: RUN_ID, ok: result.ok, chain: counts.chain, playwright: counts.playwright, mismatchCount: mismatches.length, mismatches: mismatches.slice(0, 10) }, null, 2))
if (!result.ok) process.exit(1)