/**
 * 将 WP4-C 的 32 个表单页结论写回全站覆盖矩阵。
 * 只更新 coverage.wp4c* 字段，不覆盖 WP4-A/WP4-B/旧链结论。
 */
import fs from 'node:fs'
import path from 'node:path'

const QA_ROOT = process.cwd()
const runId = process.env.WP4C_FORM_RUN_ID || process.argv[2]
if (!runId) {
  console.error('用法：WP4C_FORM_RUN_ID=<run-id> node scripts/site/update-wp4c-coverage.mjs')
  process.exit(1)
}

const reportRoot = path.join(QA_ROOT, 'reports/site/wp4c-form', runId)
const config = JSON.parse(fs.readFileSync(path.join(QA_ROOT, 'config/site/wp4c-form-pages.json'), 'utf8'))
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
  const evidence = `reports/site/wp4c-form/${runId}/${result.key}/chain.json`
  page.coverage = {
    ...(page.coverage || {}),
    wp4cStatus: result.status,
    wp4cReasonCode: result.reasonCode,
    wp4cEvidence: evidence,
    wp4c: {
      run: runId,
      status: result.status,
      reasonCode: result.reasonCode,
      reasons: result.reasons || [],
      formMode: result.formMode,
      entryMode: result.entry?.mode || '',
      parentPath: result.entry?.parentPath || '',
      finalUrl: result.open?.finalUrl || '',
      fields: {
        configured: result.labels?.fields?.length || 0,
        required: (result.labels?.fields || []).filter((field) => field.required).length,
        missing: result.labels?.missing?.length || 0,
        requiredMissing: result.labels?.requiredMissing?.length || 0,
        extra: result.labels?.extra?.length || 0
      },
      controls: result.controls || null,
      selectOptions: {
        applicable: Boolean(result.selectOptions?.required),
        checked: result.selectOptions?.checked || 0,
        loaded: Boolean(result.selectOptions?.loaded),
        optionCount: result.selectOptions?.optionCount || 0
      },
      api: {
        method: result.detail?.method || '',
        url: result.detail?.url || '',
        httpStatus: result.detail?.httpStatus ?? null,
        code: result.detail?.code ?? null
      },
      backfill: {
        compared: result.backfill?.compared ?? 0,
        mismatches: result.backfill?.mismatches?.length ?? 0,
        fields: result.backfill?.fields || []
      },
      jsErrors: result.jsErrors || [],
      writeCount: result.safety?.writeCount ?? 0,
      safety: result.safety || null,
      screenshots: result.screenshots || [],
      report: evidence,
      depth: result.formMode === 'el-form' || result.formMode === 'dynamic-form'
        ? (result.detail?.observed ? '结构与回填验证' : '结构验证（不提交）')
        : '核心内容与只读操作验证'
    }
  }
  if (result.status === 'PASS') {
    page.gaps = String(page.gaps || '').replace(/^WP4-C.*$/gm, '').trim()
  }
}

matrix.inputs = matrix.inputs || {}
matrix.inputs.wp4c = {
  run: runId,
  total: results.length,
  pass: counts.PASS,
  fail: counts.FAIL,
  blocked: counts.BLOCKED,
  notApplicable: counts.NOT_APPLICABLE,
  writeCount: results.reduce((sum, item) => sum + Number(item.safety?.writeCount || 0), 0),
  structureOnly: results.filter((item) => item.entry?.mode === 'direct' && !item.detail?.observed).length,
  editWithRealRecord: results.filter((item) => item.detail?.observed).length
}
matrix.totals = matrix.totals || {}
matrix.totals.wp4c = { ...matrix.inputs.wp4c }
matrix.generatedAt = new Date().toISOString()

fs.writeFileSync(matrixFile, `${JSON.stringify(matrix, null, 2)}\n`)

if (summary) {
  summary.coverageMatrix = { file: 'docs/site/coverage/coverage-matrix.json', updatedAt: matrix.generatedAt }
  fs.writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`)
}

console.log(`[wp4c] 覆盖矩阵已更新：${results.length} 条，PASS ${counts.PASS} / FAIL ${counts.FAIL} / BLOCKED ${counts.BLOCKED} / N/A ${counts.NOT_APPLICABLE}，写请求 ${matrix.inputs.wp4c.writeCount}`)