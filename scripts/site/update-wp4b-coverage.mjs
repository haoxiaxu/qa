/**
 * 将 WP4-B 的 23 个详情页结论写回全站覆盖矩阵。
 * 只更新 coverage.wp4b* 字段，不覆盖 WP4-A/旧链结论。
 */
import fs from 'node:fs'
import path from 'node:path'

const QA_ROOT = process.cwd()
const runId = process.env.WP4B_DETAIL_RUN_ID || process.argv[2]
if (!runId) {
  console.error('用法：WP4B_DETAIL_RUN_ID=<run-id> node scripts/site/update-wp4b-coverage.mjs')
  process.exit(1)
}

const reportRoot = path.join(QA_ROOT, 'reports/site/wp4b-detail', runId)
const config = JSON.parse(fs.readFileSync(path.join(QA_ROOT, 'config/site/wp4b-detail-pages.json'), 'utf8'))
const matrixFile = path.join(QA_ROOT, 'docs/site/coverage/coverage-matrix.json')
const matrix = JSON.parse(fs.readFileSync(matrixFile, 'utf8'))
const summaryFile = path.join(reportRoot, 'summary.json')
const summary = fs.existsSync(summaryFile) ? JSON.parse(fs.readFileSync(summaryFile, 'utf8')) : null

const results = []
for (const page of config.pages) {
  const file = path.join(reportRoot, page.key, 'chain.json')
  if (!fs.existsSync(file)) {
    console.error(`缺少结果：${file}`)
    process.exit(1)
  }
  results.push(JSON.parse(fs.readFileSync(file, 'utf8')))
}

const byRoute = new Map(matrix.pages.map((page) => [page.routeId, page]))
const missing = results.filter((item) => !byRoute.has(item.routeId)).map((item) => item.routeId)
if (missing.length) {
  console.error(`覆盖矩阵缺少路由：${missing.join(', ')}`)
  process.exit(1)
}

const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_APPLICABLE: 0 }
for (const result of results) {
  if (counts[result.status] !== undefined) counts[result.status] += 1
  const page = byRoute.get(result.routeId)
  const evidence = `reports/site/wp4b-detail/${runId}/${result.key}/chain.json`
  page.coverage = {
    ...(page.coverage || {}),
    wp4bStatus: result.status,
    wp4bReasonCode: result.reasonCode,
    wp4bEvidence: evidence,
    wp4b: {
      run: runId,
      status: result.status,
      reasonCode: result.reasonCode,
      reasons: result.reasons || [],
      entryMode: result.entry?.mode || '',
      parentPath: result.entry?.parentPath || '',
      finalUrl: result.navigation?.finalUrl || '',
      api: {
        method: result.api?.method || '',
        url: result.api?.url || '',
        httpStatus: result.api?.httpStatus ?? null,
        code: result.api?.code ?? null
      },
      id: {
        url: result.navigation?.id || '',
        request: result.api?.id || '',
        match: result.navigation?.idMatch !== false && result.api?.idMatch !== false
      },
      fields: {
        compared: result.fields?.compared ?? 0,
        mismatches: result.fields?.mismatches?.length ?? 0,
        missing: result.fields?.missingFields?.length ?? 0
      },
      attachments: {
        applicable: Boolean(result.attachments?.applicable),
        expected: result.attachments?.expectedCount ?? 0,
        actual: result.attachments?.actualCount ?? 0,
        matched: Boolean(result.attachments?.matched),
        downloadStatus: result.attachments?.downloadStatus || 'NOT_APPLICABLE'
      },
      tabs: {
        applicable: Boolean(result.tabs?.applicable),
        expected: result.tabs?.expected || [],
        clicked: result.tabs?.clicked || [],
        failures: result.tabs?.failures || []
      },
      tables: {
        applicable: Boolean(result.tables?.applicable),
        results: result.tables?.results || [],
        failures: result.tables?.failures || []
      },
      safety: result.safety || null,
      screenshots: result.screenshots || [],
      report: evidence
    }
  }
  if (result.status === 'PASS') {
    page.gaps = String(page.gaps || '').replace(/^WP4-B.*$/gm, '').trim()
  }
}

matrix.inputs = matrix.inputs || {}
matrix.inputs.wp4b = {
  run: runId,
  total: results.length,
  pass: counts.PASS,
  fail: counts.FAIL,
  blocked: counts.BLOCKED,
  notApplicable: counts.NOT_APPLICABLE,
  writeCount: results.reduce((sum, item) => sum + Number(item.safety?.writeCount || 0), 0)
}
matrix.totals = matrix.totals || {}
matrix.totals.wp4b = { ...matrix.inputs.wp4b }
matrix.generatedAt = new Date().toISOString()

fs.writeFileSync(matrixFile, `${JSON.stringify(matrix, null, 2)}\n`)

if (summary) {
  summary.coverageMatrix = { file: 'docs/site/coverage/coverage-matrix.json', updatedAt: matrix.generatedAt }
  fs.writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`)
}

console.log(`[wp4b] 覆盖矩阵已更新：${results.length} 条，PASS ${counts.PASS} / FAIL ${counts.FAIL} / BLOCKED ${counts.BLOCKED} / N/A ${counts.NOT_APPLICABLE}，写请求 ${matrix.inputs.wp4b.writeCount}`)