/**
 * 将 WP4-E 的 12 条代表路由 × admin/viewer 观测写回全站覆盖矩阵。
 * 只更新 coverage.wp4e* 字段，不覆盖 WP1/WP4-A/B/C/D 及旧链结论。
 */
import fs from 'node:fs'
import path from 'node:path'

const QA_ROOT = process.cwd()
const runId = process.env.WP4E_ROLE_RUN_ID || process.argv[2]
if (!runId) {
  console.error('用法：WP4E_ROLE_RUN_ID=<run-id> node scripts/site/update-wp4e-coverage.mjs')
  process.exit(1)
}

const reportRoot = path.join(QA_ROOT, 'reports/site/wp4e-role', runId)
const config = JSON.parse(fs.readFileSync(path.join(QA_ROOT, 'config/site/wp4e-role-pages.json'), 'utf8'))
const matrixFile = path.join(QA_ROOT, 'docs/site/coverage/coverage-matrix.json')
const before = JSON.parse(fs.readFileSync(matrixFile, 'utf8'))
const summaryFile = path.join(reportRoot, 'summary.json')
const summary = fs.existsSync(summaryFile) ? JSON.parse(fs.readFileSync(summaryFile, 'utf8')) : null

const observations = []
for (const route of config.routes) {
  for (const role of ['admin', 'viewer']) {
    const file = path.join(reportRoot, `${route.key}.${role}`, 'chain.json')
    if (!fs.existsSync(file)) {
      console.error(`缺少结果：${file}`)
      process.exit(1)
    }
    observations.push(JSON.parse(fs.readFileSync(file, 'utf8')))
  }
}

const byRoute = new Map(before.pages.map((page) => [page.routeId, page]))
const missing = config.routes.filter((route) => !byRoute.has(route.routeId)).map((route) => route.routeId)
if (missing.length) {
  console.error(`覆盖矩阵缺少路由：${missing.join(', ')}`)
  process.exit(1)
}

const preserved = {
  wp4a: before.pages.filter((page) => page.coverage?.wp4aStatus).length,
  wp4b: before.pages.filter((page) => page.coverage?.wp4bStatus).length,
  wp4c: before.pages.filter((page) => page.coverage?.wp4cStatus).length,
  wp4d: before.pages.filter((page) => page.coverage?.wp4dStatus).length
}

const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_APPLICABLE: 0 }
for (const route of config.routes) {
  const admin = observations.find((item) => item.key === route.key && item.role === 'admin')
  const viewer = observations.find((item) => item.key === route.key && item.role === 'viewer')
  const rows = [admin, viewer].filter(Boolean)
  for (const row of rows) if (counts[row.status] !== undefined) counts[row.status] += 1
  const status = rows.some((row) => row.status === 'FAIL')
    ? 'FAIL'
    : (rows.some((row) => row.status === 'BLOCKED') ? 'BLOCKED' : (rows.length === 2 ? 'PASS' : 'MISSING'))
  const reasonCode = status === 'PASS'
    ? 'role-observations-consistent'
    : rows.filter((row) => row.status !== 'PASS').map((row) => `${row.role}:${row.reasonCode}`).join('；')
  const consistency = rows.map((row) => `${row.role}:${row.reasonCode}`).join('；')
  const cell = (row) => row ? {
    status: row.status,
    reasonCode: row.reasonCode,
    identityOk: Boolean(row.identity?.ok),
    identityHttpStatus: row.identity?.httpStatus ?? null,
    identityCode: row.identity?.code ?? null,
    menuCount: row.menu?.count ?? null,
    menuMapped: Boolean(row.menu?.mapped),
    menuMatches: row.menu?.matches || [],
    accessible: Boolean(row.access?.rendered),
    loginRedirect: Boolean(row.access?.loginRedirect),
    suspectedGuardGap: Boolean(row.suspectedGuardGap),
    finalUrl: row.access?.finalUrl || '',
    protectedApi: row.protectedApi || null
  } : null
  const page = byRoute.get(route.routeId)
  const evidence = `reports/site/wp4e-role/${runId}/${route.key}.admin/chain.json`
  page.coverage = {
    ...(page.coverage || {}),
    wp4eStatus: status,
    wp4eReasonCode: reasonCode,
    wp4eEvidence: evidence,
    wp4e: {
      run: runId,
      status,
      reasonCode,
      consistency,
      suspectedGuardGap: rows.some((row) => row.suspectedGuardGap),
      admin: cell(admin),
      viewer: cell(viewer),
      report: evidence
    }
  }
  if (status === 'PASS') page.gaps = String(page.gaps || '').replace(/^WP4-E.*$/gm, '').trim()
}

const adminRows = observations.filter((item) => item.role === 'admin')
const viewerRows = observations.filter((item) => item.role === 'viewer')
before.inputs = before.inputs || {}
before.inputs.wp4e = {
  run: runId,
  total: observations.length,
  routes: config.routes.length,
  pass: counts.PASS,
  fail: counts.FAIL,
  blocked: counts.BLOCKED,
  notApplicable: counts.NOT_APPLICABLE,
  writeCount: observations.reduce((sum, item) => sum + Number(item.safety?.writeCount || 0), 0),
  admin: { pass: adminRows.filter((item) => item.status === 'PASS').length, fail: adminRows.filter((item) => item.status === 'FAIL').length, blocked: adminRows.filter((item) => item.status === 'BLOCKED').length },
  viewer: { pass: viewerRows.filter((item) => item.status === 'PASS').length, fail: viewerRows.filter((item) => item.status === 'FAIL').length, blocked: viewerRows.filter((item) => item.status === 'BLOCKED').length },
  suspectedGuardGaps: observations.filter((item) => item.suspectedGuardGap).map((item) => ({ routeId: item.routeId, role: item.role, key: item.key }))
}
before.totals = before.totals || {}
before.totals.wp4e = { ...before.inputs.wp4e }
before.generatedAt = new Date().toISOString()

const afterPreserved = {
  wp4a: before.pages.filter((page) => page.coverage?.wp4aStatus).length,
  wp4b: before.pages.filter((page) => page.coverage?.wp4bStatus).length,
  wp4c: before.pages.filter((page) => page.coverage?.wp4cStatus).length,
  wp4d: before.pages.filter((page) => page.coverage?.wp4dStatus).length
}
if (JSON.stringify(preserved) !== JSON.stringify(afterPreserved)) {
  console.error(`原有覆盖数据被破坏：before=${JSON.stringify(preserved)} after=${JSON.stringify(afterPreserved)}`)
  process.exit(1)
}

fs.writeFileSync(matrixFile, `${JSON.stringify(before, null, 2)}\n`)
if (summary) {
  summary.coverageMatrix = { file: 'docs/site/coverage/coverage-matrix.json', updatedAt: before.generatedAt }
  fs.writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`)
}

console.log(`[wp4e] 覆盖矩阵已更新：${config.routes.length} 条路由 / ${observations.length} 组观测，PASS ${counts.PASS} / FAIL ${counts.FAIL} / BLOCKED ${counts.BLOCKED} / N/A ${counts.NOT_APPLICABLE}`)
console.log(`[wp4e] 保留检查：WP4-A ${preserved.wp4a}、WP4-B ${preserved.wp4b}、WP4-C ${preserved.wp4c}、WP4-D ${preserved.wp4d}`)