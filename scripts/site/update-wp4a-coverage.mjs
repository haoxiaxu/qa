/**
 * 将 WP4-A 的 30 条真实列表页功能测试结论写回全站覆盖矩阵。
 * ProjectInputs 是详情页，不在这里更新；只更新 coverage.wp4a* 字段，
 * 不覆盖既有 day2/chain/basic 结论。
 */
import fs from 'node:fs'
import path from 'node:path'

const QA_ROOT = process.cwd()
const runId = process.env.WP4A_RUN_ID || process.argv[2]
if (!runId) {
  console.error('用法：WP4A_RUN_ID=<run-id> node scripts/site/update-wp4a-coverage.mjs')
  process.exit(1)
}

const reportRoot = path.join(QA_ROOT, 'reports/site/wp4a-list', runId)
const config = JSON.parse(fs.readFileSync(path.join(QA_ROOT, 'config/site/wp4a-list-pages.json'), 'utf8'))
const matrixFile = path.join(QA_ROOT, 'docs/site/coverage/coverage-matrix.json')
const matrix = JSON.parse(fs.readFileSync(matrixFile, 'utf8'))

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

// 清理历史残留：ProjectInputs 已转为详情页，不能再保留 wp4a 缓存。
const currentRoutes = new Set(results.map((item) => item.routeId))
for (const page of matrix.pages) {
  if (page.coverage?.wp4a && !currentRoutes.has(page.routeId)) {
    delete page.coverage.wp4a
    delete page.coverage.wp4aStatus
    delete page.coverage.wp4aReasonCode
    delete page.coverage.wp4aEvidence
  }
}

const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_APPLICABLE: 0 }
for (const result of results) {
  if (counts[result.status] !== undefined) counts[result.status] += 1
  const page = byRoute.get(result.routeId)
  const evidence = `reports/site/wp4a-list/${runId}/${result.key}/chain.json`
  page.coverage = {
    ...(page.coverage || {}),
    wp4aStatus: result.status,
    wp4aReasonCode: result.reasonCode,
    wp4aEvidence: evidence,
    wp4a: {
      run: runId,
      status: result.status,
      reasonCode: result.reasonCode,
      mainQuery: {
        method: result.mainQuery?.method || '',
        path: result.mainQuery?.path || '',
        httpStatus: result.mainQuery?.httpStatus ?? null,
        code: result.mainQuery?.code ?? null,
        resultCount: result.mainQuery?.resultCount ?? null,
        total: result.mainQuery?.total ?? null
      },
      query: result.query?.applicable
        ? {
            label: result.query.label,
            value: result.query.value ?? '',
            request: result.query.request ?? null,
            resultCount: result.query.resultCount ?? null,
            matched: Boolean(result.query.matched),
            uiColumn: result.query.uiColumn ?? '',
            uiRowCount: result.query.uiRowCount ?? null,
            uiMatched: Boolean(result.query.uiMatched)
          }
        : { applicable: false },
      reset: result.reset?.applicable
        ? {
            status: result.facets?.reset?.status || '',
            requestCount: result.reset.requestCount ?? 0,
            duplicateSubmitCount: result.reset.duplicateSubmitCount ?? 0,
            baselineRowCount: result.reset.baselineRowCount ?? null,
            afterRowCount: result.reset.afterRowCount ?? null,
            restored: Boolean(result.reset.restored),
            mismatches: result.reset.mismatches || [],
            responses: result.reset.responses || [],
            toast: result.reset.toast || ''
          }
        : { status: result.facets?.reset?.status || '' },
      pagination: {
        status: result.facets?.pagination?.status || '',
        total: result.pagination?.total ?? null,
        pageSize: result.pagination?.pageSize ?? null,
        requestPage: result.pagination?.requestPage ?? null,
        requestPageSize: result.pagination?.requestPageSize ?? null,
        secondPageCount: result.pagination?.secondPageCount ?? null,
        secondPageRowCount: result.pagination?.secondPageRowCount ?? null,
        expectedSecondPageCount: result.pagination?.expectedSecondPageCount ?? null,
        countMatches: Boolean(result.pagination?.countMatches),
        firstRowChanged: Boolean(result.pagination?.firstRowChanged),
        overlapCount: result.pagination?.overlapCount ?? null,
        activePage: result.pagination?.activePage ?? ''
      },
      rowAction: {
        status: result.facets?.rowAction?.status || '',
        label: config.pages.find((item) => item.key === result.key)?.rowAction?.label || ''
      },
      tableRowCount: result.table?.rowCount ?? 0,
      apiRecordCount: result.mainQuery?.resultCount ?? null,
      rowCountConsistent: Boolean(result.table?.rowCountConsistent),
      baseline: result.baseline || null,
      safety: result.safety || null,
      screenshots: result.screenshots || [],
      reasons: result.reasons || [],
      report: evidence
    }
  }
  if (result.status === 'PASS') {
    page.gaps = String(page.gaps || '').replace(/^WP4-A.*$/gm, '').trim()
  }
}

matrix.inputs = matrix.inputs || {}
matrix.inputs.wp4a = {
  run: runId,
  total: results.length,
  pass: counts.PASS,
  fail: counts.FAIL,
  blocked: counts.BLOCKED,
  notApplicable: counts.NOT_APPLICABLE
}
matrix.totals = matrix.totals || {}
matrix.totals.wp4a = { ...matrix.inputs.wp4a }
matrix.generatedAt = new Date().toISOString()

fs.writeFileSync(matrixFile, `${JSON.stringify(matrix, null, 2)}\n`)
console.log(`[wp4a] 覆盖矩阵已更新：${results.length} 条，PASS ${counts.PASS} / FAIL ${counts.FAIL} / BLOCKED ${counts.BLOCKED} / N/A ${counts.NOT_APPLICABLE}`)

const summaryFile = path.join(reportRoot, 'summary.json')
if (fs.existsSync(summaryFile)) {
  const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'))
  summary.coverageMatrix = {
    file: 'docs/site/coverage/coverage-matrix.json',
    updatedAt: matrix.generatedAt
  }
  fs.writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`)
}