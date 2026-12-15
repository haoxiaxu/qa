/**
 * 将 WP4-D 的 21 个特殊页面结论写回全站覆盖矩阵。
 * 只更新 coverage.wp4d* 字段，不覆盖 WP4-A/WP4-B/WP4-C/旧链结论。
 */
import fs from 'node:fs'
import path from 'node:path'

const QA_ROOT = process.cwd()
const runId = process.env.WP4D_SPECIAL_RUN_ID || process.argv[2]
if (!runId) {
  console.error('用法：WP4D_SPECIAL_RUN_ID=<run-id> node scripts/site/update-wp4d-coverage.mjs')
  process.exit(1)
}

const reportRoot = path.join(QA_ROOT, 'reports/site/wp4d-special', runId)
const config = JSON.parse(fs.readFileSync(path.join(QA_ROOT, 'config/site/wp4d-special-pages.json'), 'utf8'))
const matrixFile = path.join(QA_ROOT, 'docs/site/coverage/coverage-matrix.json')
const before = JSON.parse(fs.readFileSync(matrixFile, 'utf8'))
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

const byRoute = new Map(before.pages.map((page) => [page.routeId, page]))
const missing = results.filter((item) => !byRoute.has(item.routeId)).map((item) => item.routeId)
if (missing.length) {
  console.error(`覆盖矩阵缺少路由：${missing.join(', ')}`)
  process.exit(1)
}

const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_APPLICABLE: 0 }
for (const result of results) {
  if (counts[result.status] !== undefined) counts[result.status] += 1
  const page = byRoute.get(result.routeId)
  const evidence = `reports/site/wp4d-special/${runId}/${result.key}/chain.json`
  page.coverage = {
    ...(page.coverage || {}),
    wp4dStatus: result.status,
    wp4dReasonCode: result.reasonCode,
    wp4dEvidence: evidence,
    wp4d: {
      run: runId,
      status: result.status,
      reasonCode: result.reasonCode,
      reasons: result.reasons || [],
      specialType: result.specialType,
      entryMode: result.entry?.mode || '',
      parentPath: result.entry?.parentPath || '',
      finalUrl: result.open?.finalUrl || '',
      textLength: result.open?.textLength ?? 0,
      apis: (result.apis?.results || []).map((item) => ({
        method: item.method,
        path: item.path,
        observed: item.observed,
        httpStatus: item.httpStatus,
        code: item.code,
        dataEmpty: item.dataEmpty
      })),
      api: (() => {
        const hit = (result.apis?.results || []).find((item) => item.observed)
        return hit ? { method: hit.method, url: hit.path, httpStatus: hit.httpStatus, code: hit.code } : null
      })(),
      charts: result.charts?.applicable
        ? { rendered: result.charts.rendered, chartCount: result.charts.chartCount, expected: result.charts.expected, ok: result.charts.ok }
        : null,
      visual: result.charts?.applicable
        ? { applicable: true, chartCount: result.charts.chartCount, rendered: result.charts.rendered }
        : { applicable: false },
      components: { checked: result.components?.checks || [] },
      metric: result.metric?.applicable ? { checked: result.metric.checked, matched: result.metric.matched } : null,
      flow: result.flow?.applicable
        ? {
            applicable: true,
            nodes: result.flow.nodeCount,
            nodeCount: result.flow.nodeCount,
            actions: (result.flow.actions || []).map((item) => ({ text: item.text, disabled: item.disabled })),
            actionCount: (result.flow.actions || []).length,
            ok: result.flow.ok
          }
        : { applicable: false },
      jsErrors: result.jsErrors || [],
      writeCount: result.safety?.writeCount ?? 0,
      screenshots: result.screenshots || [],
      report: evidence,
      depth: result.specialType === 'dashboard'
        ? (result.apis?.results?.length ? '统计接口 + 图表渲染验证' : '结构与入口验证（无统计接口）')
        : result.specialType === 'business'
          ? '真实业务流程只读验证'
          : (result.apis?.results?.length ? '核心内容 + 查询接口验证' : '结构与核心组件验证（无查询接口）')
    }
  }
  if (result.status === 'PASS') {
    page.gaps = String(page.gaps || '').replace(/^WP4-D.*$/gm, '').trim()
  }
}

// 更新前快照：确认 WP4-A/B/C 结果没有被本次写入破坏。
const preserved = {
  wp4a: before.pages.filter((page) => page.coverage?.wp4aStatus).length,
  wp4b: before.pages.filter((page) => page.coverage?.wp4bStatus).length,
  wp4c: before.pages.filter((page) => page.coverage?.wp4cStatus).length
}

before.inputs = before.inputs || {}
before.inputs.wp4d = {
  run: runId,
  total: results.length,
  pass: counts.PASS,
  fail: counts.FAIL,
  blocked: counts.BLOCKED,
  notApplicable: counts.NOT_APPLICABLE,
  writeCount: results.reduce((sum, item) => sum + Number(item.safety?.writeCount || 0), 0),
  byType: ['custom', 'dashboard', 'business'].reduce((acc, type) => {
    const rows = results.filter((item) => item.specialType === type)
    acc[type] = { total: rows.length, pass: rows.filter((item) => item.status === 'PASS').length, fail: rows.filter((item) => item.status === 'FAIL').length, blocked: rows.filter((item) => item.status === 'BLOCKED').length }
    return acc
  }, {})
}
before.totals = before.totals || {}
before.totals.wp4d = { ...before.inputs.wp4d }
before.generatedAt = new Date().toISOString()

const afterPreserved = {
  wp4a: before.pages.filter((page) => page.coverage?.wp4aStatus).length,
  wp4b: before.pages.filter((page) => page.coverage?.wp4bStatus).length,
  wp4c: before.pages.filter((page) => page.coverage?.wp4cStatus).length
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

console.log(`[wp4d] 覆盖矩阵已更新：${results.length} 条，PASS ${counts.PASS} / FAIL ${counts.FAIL} / BLOCKED ${counts.BLOCKED} / N/A ${counts.NOT_APPLICABLE}，写请求 ${before.inputs.wp4d.writeCount}`)
console.log(`[wp4d] 保留检查：WP4-A ${preserved.wp4a} 条、WP4-B ${preserved.wp4b} 条、WP4-C ${preserved.wp4c} 条`)