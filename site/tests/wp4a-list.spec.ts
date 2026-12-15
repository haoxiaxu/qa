import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import { aggregateListVerdict, failFacet } from '../../scripts/site/lib/wp4a-list.mjs'
import { runWp4aList, type Wp4aPageConfig, type Wp4aResult } from '../lib/wp4a-list'
import { primeSiteSession, tokenFor } from '../lib/session'

/**
 * WP4-A：30 条真实列表页的浏览器功能测试。
 * ProjectInputs 是项目投入详情页，已移入 WP4-B，不计入列表页。
 * 每个页面独立用例；单页失败不阻断其他页面。
 * 只读：不新增、不编辑、不删除、不撤回、不提交审批、不调用业务写接口。
 */

const QA_ROOT = process.cwd()
const CONFIG_FILE = path.join(QA_ROOT, 'config/site/wp4a-list-pages.json')
const CONFIG = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as { pages: Wp4aPageConfig[] }
const RUN_BUCKET = new Date().toISOString().slice(0, 13).replace(/[-T:]/g, '')
const RUN_ID = process.env.WP4A_RUN_ID?.trim() || `wp4a-list-${RUN_BUCKET}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site/wp4a-list', RUN_ID)

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

if (CONFIG.pages.length !== 30) {
  throw new Error(`WP4-A 配置应为 30 条真实列表页，实际 ${CONFIG.pages.length}`)
}

for (const cfg of CONFIG.pages) {
  test(`@site @wp4a ${cfg.name} 列表页功能验证`, async ({ context }) => {
    test.setTimeout(150_000)

    const pageDir = path.join(REPORT_DIR, cfg.key)
    fs.mkdirSync(pageDir, { recursive: true })
    let guard: any = null
    let result: Wp4aResult | null = null

    try {
      const baseUrl = String(process.env.BASE_URL || '')
      if (!baseUrl) throw new Error('.env 缺少 BASE_URL')
      const origin = new URL(baseUrl).origin
      const policy = loadPolicy(path.join(QA_ROOT, 'config/site/request-policy.json'))
      await primeSiteSession(context, cfg.role)
      guard = await installPolicyGuard(context, { policy, origin })
      if (context.serviceWorkers().length > 0) {
        throw new Error('检测到已注册 Service Worker：只读守卫无法覆盖其请求')
      }

      result = await runWp4aList(context, cfg, {
        origin,
        token: tokenFor(cfg.role),
        guard,
        reportDir: pageDir,
        timeoutMs: 60_000,
        queryWaitMs: 8_000
      })
    } catch (error) {
      // 初始化/执行器异常也必须落 chain.json，保证 summary 与 Playwright 覆盖同一批页面。
      const message = String((error as Error)?.message || error)
      const existing = path.join(pageDir, 'chain.json')
      if (!fs.existsSync(existing)) {
        writeJson(existing, {
          key: cfg.key,
          routeId: cfg.routeId,
          name: cfg.name,
          path: cfg.path,
          status: 'FAIL',
          reasonCode: 'execution-error',
          reasons: [message.slice(0, 300)],
          facets: { open: failFacet('execution-error', [message.slice(0, 300)]) },
          mainQuery: { observed: false },
          table: { headers: [], rowCount: 0, expected: cfg.columns || [] },
          query: { applicable: Boolean(cfg.query) },
          reset: { applicable: Boolean(cfg.query) },
          pagination: { applicable: Boolean(cfg.pagination) },
          rowAction: { applicable: Boolean((cfg as any).rowAction) },
          safety: { writeCount: 0, nonGetRequestCount: 0 },
          screenshots: [],
          executionError: message.slice(0, 300),
          startedAt: new Date().toISOString(),
          durationMs: 0
        })
      }
      if (guard) writeJson(path.join(pageDir, 'request-decisions.json'), guard.decisions)
      throw error
    }

    if (guard) writeJson(path.join(pageDir, 'request-decisions.json'), guard.decisions)
    console.log(`[wp4a] ${cfg.key} ${result.status} ${result.reasonCode} ${result.durationMs}ms`)
    console.log(`[wp4a] ${cfg.key} api=${result.mainQuery?.url || '-'} http=${result.mainQuery?.httpStatus ?? '-'} code=${result.mainQuery?.code ?? '-'} rows=${result.table?.rowCount ?? 0}`)
    console.log(`[wp4a] ${cfg.key} query=${result.query?.value || '-'} reset=${result.facets.reset?.status || '-'} page=${result.facets.pagination?.status || '-'} action=${result.facets.rowAction?.status || '-'}`)
    console.log(`[wp4a] ${cfg.key} writes=${result.safety?.writeCount ?? 0}`)

    if (result.status === 'BLOCKED' || result.status === 'NOT_APPLICABLE') {
      test.skip(true, `${result.status}/${result.reasonCode}: ${result.reasons.join('；')}`)
      return
    }

    expect(result.status, result.reasons.join('；')).toBe('PASS')
    expect(result.menuBootstrap?.outcome, '真实菜单接口必须成功').toBe('success')
    expect(result.facets.open?.status, '列表页必须真实打开').toBe('PASS')
    expect(result.facets.table?.status, '主查询与表格数据必须可用').toBe('PASS')
    expect(result.mainQuery?.httpStatus, '主查询 HTTP 应为 200').toBe(200)
    expect(result.mainQuery?.code, '主查询业务码应为 0').toBe(0)
    expect(result.table?.rowCount, '表格必须有真实数据行').toBeGreaterThan(0)
    expect(result.table?.rowCountConsistent, '表格实际行数必须与接口当前页记录数一致').toBe(true)
    for (const column of cfg.columns || []) {
      expect(result.table?.headers || [], `表格必须包含字段“${column}”`).toContain(column)
    }
    if (cfg.query) {
      expect(result.facets.query?.status, '查询必须同时核对接口与页面数据').toBe('PASS')
      expect(result.query?.uiMatched, '页面展示的查询结果必须包含查询值').toBe(true)
      expect(result.facets.reset?.status, '重置必须恢复基线列表').toBe('PASS')
      expect(result.reset?.restored, '重置后列表必须恢复原始行数与首行').toBe(true)
    } else {
      expect(result.facets.query?.status).toBe('NOT_APPLICABLE')
    }
    expect(['PASS', 'NOT_APPLICABLE', 'BLOCKED'].includes(result.facets.pagination?.status), '分页能力必须执行').toBe(true)
    expect(['PASS', 'NOT_APPLICABLE', 'BLOCKED'].includes(result.facets.rowAction?.status), '行操作能力必须执行').toBe(true)
    expect(result.safety.writeCount, '不得发起业务写请求').toBe(0)
  })
}

test.afterAll(async () => {
  const results: Wp4aResult[] = []
  const missing: string[] = []
  for (const cfg of CONFIG.pages) {
    const file = path.join(REPORT_DIR, cfg.key, 'chain.json')
    if (!fs.existsSync(file)) {
      missing.push(cfg.routeId)
      continue
    }
    try {
      results.push(JSON.parse(fs.readFileSync(file, 'utf8')) as Wp4aResult)
    } catch {
      missing.push(cfg.routeId)
    }
  }

  const aggregate: any = aggregateListVerdict(results)
  const summary = {
    run: RUN_ID,
    expectedPages: CONFIG.pages.length,
    coveredPages: results.length,
    missingPages: missing,
    coverageComplete: missing.length === 0 && results.length === CONFIG.pages.length,
    aggregate: {
      ...aggregate,
      total: results.length,
      expectedTotal: CONFIG.pages.length
    },
    results
  }
  writeJson(path.join(REPORT_DIR, 'summary.json'), summary)

  const lines = [
    '# WP4-A 全站列表页功能测试汇总',
    '',
    `- 运行：\`${RUN_ID}\``,
    `- 结论：**${aggregate.status}** / ${aggregate.reasonCode}`,
    `- 覆盖：${results.length} / ${CONFIG.pages.length} 条真实列表页${missing.length ? `；缺失 ${missing.join('、')}` : ''}`,
    `- PASS ${aggregate.counts.PASS} / FAIL ${aggregate.counts.FAIL} / BLOCKED ${aggregate.counts.BLOCKED} / NOT_APPLICABLE ${aggregate.counts.NOT_APPLICABLE}`,
    '- 说明：ProjectInputs 为项目投入详情页（需要 row 参数），已转入 WP4-B 详情页范围，不属于列表页。',
    '',
    '| 页面 | 结论 | 原因码 | 主查询 | HTTP/业务码 | 接口/页面行数 | 查询值 | 页面查询 | 重置恢复 | 分页 | 行操作 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  ]
  for (const item of results) {
    const queryValue = String(item.query?.value || '-').replace(/\|/g, '\\|')
    const cells = [
      `${item.name}（${item.routeId}）`,
      item.status,
      item.reasonCode,
      `\`${item.mainQuery?.method || '-'} ${item.mainQuery?.path || '-'}\``,
      `${item.mainQuery?.httpStatus ?? '-'} / ${item.mainQuery?.code ?? '-'}`,
      `${item.mainQuery?.resultCount ?? '-'} / ${item.table?.rowCount ?? '-'}`,
      queryValue,
      item.query?.applicable ? (item.query?.uiMatched ? '匹配' : '不匹配') : '-',
      item.reset?.applicable ? (item.reset?.restored ? '已恢复' : '未恢复') : '-',
      item.facets?.pagination?.status || '-',
      item.facets?.rowAction?.status || '-'
    ]
    lines.push(`| ${cells.join(' | ')} |`)
  }
  lines.push('', '## 逐页说明', '')
  for (const item of results) {
    lines.push(`### ${item.name}（${item.routeId}）`, '')
    lines.push(`- 结论：**${item.status}** / ${item.reasonCode}`)
    lines.push(`- 页面：\`${item.path}\``)
    lines.push(`- 主查询：\`${item.mainQuery?.method || '-'} ${item.mainQuery?.path || '-'}\`，HTTP ${item.mainQuery?.httpStatus ?? '-'} / code ${item.mainQuery?.code ?? '-'}，接口 ${item.mainQuery?.resultCount ?? 0} 条 / 页面 ${item.table?.rowCount ?? 0} 行`)
    lines.push(`- 查询：${item.query?.label || '-'} = ${item.query?.value || '-'}；请求 ${JSON.stringify(item.query?.request || {})}；接口 ${item.query?.resultCount ?? '-'} 条，页面 ${item.query?.uiRowCount ?? '-'} 行，接口匹配 ${item.query?.matched ? '是' : '否'}，页面匹配 ${item.query?.uiMatched ? '是' : '否'}`)
    if (item.reset?.applicable) {
      lines.push(`- 重置：基线 ${item.reset.baselineRowCount ?? '-'} 行 / 重置后 ${item.reset.afterRowCount ?? '-'} 行；请求 ${item.reset.requestCount ?? '-'} 次；重复提交 ${item.reset.duplicateSubmitCount ?? 0} 次；恢复 ${item.reset.restored ? '是' : '否'}`)
      if (item.reset.mismatches?.length) lines.push(`- 重置差异：${item.reset.mismatches.join('；')}`)
      if (item.reset.toast) lines.push(`- 前端提示：${item.reset.toast}`)
    }
    if (item.pagination?.applicable) {
      lines.push(`- 分页：总数 ${item.pagination.total ?? '-'}，页大小 ${item.pagination.pageSize ?? '-'}，第二页请求 page=${item.pagination.requestPage ?? '-'} / pageSize=${item.pagination.requestPageSize ?? '-'}，接口 ${item.pagination.secondPageCount ?? '-'} 条 / 页面 ${item.pagination.secondPageRowCount ?? '-'} 行，首行变化 ${item.pagination.firstRowChanged ? '是' : '否'}，重复行 ${item.pagination.overlapCount ?? '-'}`)
    }
    lines.push(`- 分页结论：${item.facets?.pagination?.status || '-'}；行操作：${item.facets?.rowAction?.status || '-'}`)
    if (item.reasons?.length) lines.push(`- 原因：${item.reasons.join('；')}`)
    if (item.screenshots?.length) lines.push(`- 截图：${item.screenshots.map((shot) => `\`${shot}\``).join('、')}`)
    lines.push('')
  }
  if (aggregate.failedPages?.length) {
    lines.push('## FAIL 页面', '', ...aggregate.failedPages.map((routeId: string) => `- ${routeId}`), '')
  }
  if (aggregate.blockedPages?.length) {
    lines.push('## BLOCKED 页面', '', ...aggregate.blockedPages.map((routeId: string) => `- ${routeId}`), '')
  }
  if (missing.length) {
    lines.push('## 缺失页面', '', ...missing.map((routeId) => `- ${routeId}`), '')
  }
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(path.join(REPORT_DIR, 'summary.md'), `${lines.join('\n')}\n`)

  if (summary.coverageComplete !== true && process.env.WP4A_ALLOW_PARTIAL !== '1') {
    throw new Error(`WP4-A 覆盖不完整：${results.length}/${CONFIG.pages.length}，缺失 ${missing.join('、') || '-'}`)
  }
})