import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import { aggregateListVerdict } from '../../scripts/site/lib/wp4a-list.mjs'
import { runWp4aList, type Wp4aPageConfig, type Wp4aResult } from '../lib/wp4a-list'
import { primeSiteSession, tokenFor } from '../lib/session'

/**
 * WP4-A：31 条列表页的真实浏览器功能测试。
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

if (CONFIG.pages.length !== 31) {
  throw new Error(`WP4-A 配置应为 31 条列表页，实际 ${CONFIG.pages.length}`)
}

for (const cfg of CONFIG.pages) {
  test(`@site @wp4a ${cfg.name} 列表页功能验证`, async ({ context }) => {
    test.setTimeout(150_000)

    const baseUrl = String(process.env.BASE_URL || '')
    if (!baseUrl) throw new Error('.env 缺少 BASE_URL')
    const origin = new URL(baseUrl).origin
    const policy = loadPolicy(path.join(QA_ROOT, 'config/site/request-policy.json'))
    await primeSiteSession(context, cfg.role)
    const guard = await installPolicyGuard(context, { policy, origin })
    if (context.serviceWorkers().length > 0) {
      throw new Error('检测到已注册 Service Worker：只读守卫无法覆盖其请求')
    }

    const pageDir = path.join(REPORT_DIR, cfg.key)
    const result: Wp4aResult = await runWp4aList(context, cfg, {
      origin,
      token: tokenFor(cfg.role),
      guard,
      reportDir: pageDir,
      timeoutMs: 60_000,
      queryWaitMs: 8_000
    })

    writeJson(path.join(pageDir, 'request-decisions.json'), guard.decisions)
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
    for (const column of cfg.columns || []) {
      expect(result.table?.headers || [], `表格必须包含字段“${column}”`).toContain(column)
    }
    if (cfg.query) {
      expect(['PASS', 'BLOCKED'].includes(result.facets.query?.status), '查询能力必须执行').toBe(true)
      expect(['PASS', 'BLOCKED'].includes(result.facets.reset?.status), '重置能力必须执行').toBe(true)
    } else {
      expect(result.facets.query?.status).toBe('NOT_APPLICABLE')
    }
    expect(['PASS', 'NOT_APPLICABLE', 'BLOCKED'].includes(result.facets.pagination?.status), '分页能力必须执行').toBe(true)
    expect(['PASS', 'NOT_APPLICABLE', 'BLOCKED'].includes(result.facets.rowAction?.status), '行操作能力必须执行').toBe(true)
    expect(result.safety.writeCount, '不得发起业务写请求').toBe(0)
  })
}

test.afterAll(async () => {
  const results: Wp4aResult[] = CONFIG.pages
    .map((cfg) => {
      const file = path.join(REPORT_DIR, cfg.key, 'chain.json')
      if (!fs.existsSync(file)) return null
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8')) as Wp4aResult
      } catch {
        return null
      }
    })
    .filter(Boolean) as Wp4aResult[]

  if (!results.length) return
  const aggregate: any = aggregateListVerdict(results)
  writeJson(path.join(REPORT_DIR, 'summary.json'), { run: RUN_ID, aggregate, results })

  const lines = [
    '# WP4-A 全站列表页功能测试汇总',
    '',
    `- 运行：\`${RUN_ID}\``,
    `- 结论：**${aggregate.status}** / ${aggregate.reasonCode}`,
    `- 覆盖：${aggregate.total} / 31 条列表页`,
    `- PASS ${aggregate.counts.PASS} / FAIL ${aggregate.counts.FAIL} / BLOCKED ${aggregate.counts.BLOCKED} / NOT_APPLICABLE ${aggregate.counts.NOT_APPLICABLE}`,
    '',
    '| 页面 | 结论 | 原因码 | 主查询 | HTTP/业务码 | 查询值 | 查询结果 | 重置 | 分页 | 行操作 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  ]
  for (const item of results) {
    const queryValue = String(item.query?.value || '-').replace(/\|/g, '\\|')
    const cells = [
      `${item.name}（${item.routeId}）`,
      item.status,
      item.reasonCode,
      `\`${item.mainQuery?.method || '-'} ${item.mainQuery?.path || '-'}\``,
      `${item.mainQuery?.httpStatus ?? '-'} / ${item.mainQuery?.code ?? '-'}`,
      queryValue,
      String(item.query?.resultCount ?? '-'),
      item.facets?.reset?.status || '-',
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
    lines.push(`- 主查询：\`${item.mainQuery?.method || '-'} ${item.mainQuery?.path || '-'}\`，HTTP ${item.mainQuery?.httpStatus ?? '-'} / code ${item.mainQuery?.code ?? '-'}，${item.mainQuery?.resultCount ?? 0} 条`)
    lines.push(`- 查询：${item.query?.label || '-'} = ${item.query?.value || '-'}；请求 ${JSON.stringify(item.query?.request || {})}；结果 ${item.query?.resultCount ?? '-'} 条，匹配 ${item.query?.matched ? '是' : '否'}`)
    lines.push(`- 重置：${item.facets?.reset?.status || '-'}；分页：${item.facets?.pagination?.status || '-'}；行操作：${item.facets?.rowAction?.status || '-'}`)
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
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(path.join(REPORT_DIR, 'summary.md'), `${lines.join('\n')}\n`)
})