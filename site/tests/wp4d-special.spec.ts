import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import { aggregateSpecialVerdict } from '../../scripts/site/lib/wp4d-special.mjs'
import { runWp4dSpecial } from '../lib/wp4d-special'
import { primeSiteSession, tokenFor } from '../lib/session'

/**
 * WP4-D：21 个特殊页面只读验证。
 *
 * - 自定义页：核心区块、主要组件、查询接口与页面内容；
 * - 看板页：统计接口、HTTP/code、图表渲染与指标对应；
 * - 业务流程页：真实入口、流程节点、状态与操作按钮；不执行审批/发布/结项/分润/激活。
 */

const QA_ROOT = process.cwd()
const RUN_BUCKET = new Date().toISOString().slice(0, 13).replace(/[-T:]/g, '')
const RUN_ID = process.env.WP4D_SPECIAL_RUN_ID?.trim() || `wp4d-special-${RUN_BUCKET}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site/wp4d-special', RUN_ID)
const CONFIG_FILE = path.join(QA_ROOT, 'config/site/wp4d-special-pages.json')

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))

for (const profile of config.pages) {
  test(`@site @wp4d-special ${profile.name} 只读特殊页面验证`, async ({ context }) => {
    test.setTimeout(240_000)

    const baseUrl = String(process.env.BASE_URL || '')
    if (!baseUrl) throw new Error('.env 缺少 BASE_URL')
    const origin = new URL(baseUrl).origin
    const role = 'admin' as const

    const policy = loadPolicy(path.join(QA_ROOT, 'config/site/request-policy.json'))
    await primeSiteSession(context, role)
    const guard = await installPolicyGuard(context, { policy, origin })
    if (context.serviceWorkers().length > 0) {
      throw new Error('检测到已注册 Service Worker：只读守卫无法覆盖其请求，请保持 serviceWorkers: "block"')
    }

    const routeDir = path.join(REPORT_DIR, profile.key)
    const result = await runWp4dSpecial(context, profile, {
      origin,
      role,
      token: tokenFor(role),
      guard,
      reportDir: routeDir,
      timeoutMs: 120_000
    })
    writeJson(path.join(routeDir, 'request-decisions.json'), guard.decisions)
    console.log(`[wp4d] ${profile.key} ${result.specialType} ${result.status} ${result.reasonCode} ${result.durationMs}ms`)
    console.log(`[wp4d] ${profile.key} url=${result.open?.finalUrl || '-'}`)
    console.log(`[wp4d] ${profile.key} apis=${(result.apis?.results || []).filter((item: any) => item.observed).length}/${(result.apis?.results || []).length} charts=${result.charts?.rendered ?? '-'}/${result.charts?.chartCount ?? '-'} flow=${result.flow?.nodeCount ?? '-'}`)
    console.log(`[wp4d] ${profile.key} writes=${result.safety?.writeCount ?? 0} jsErrors=${result.jsErrors?.length ?? 0}`)

    if (result.executionError || result.reasonCode === 'execution-error') {
      expect(result.status, `执行异常必须判 FAIL：${result.reasons.join('；')}`).toBe('PASS')
    }
    if (['BLOCKED', 'NOT_APPLICABLE'].includes(result.status)) {
      test.skip(true, `${result.reasonCode}: ${result.reasons.join('；')}`)
      return
    }
    // FAIL 是真实页面结论，必须让 Playwright 同步失败，保证 summary/chain/playwright 三份结论一致。
    expect(result.status, `${profile.name} 未通过：${result.reasonCode} ${result.reasons.join('；')}`).toBe('PASS')
  })
}

test.afterAll(async () => {
  // 串行模式下失败会重建 worker，汇总一律从磁盘 chain.json 重建。
  const collected = []
  for (const profile of config.pages) {
    const file = path.join(REPORT_DIR, profile.key, 'chain.json')
    if (fs.existsSync(file)) collected.push(JSON.parse(fs.readFileSync(file, 'utf8')))
  }
  const aggregate = aggregateSpecialVerdict(collected)
  const summary = {
    run: RUN_ID,
    generatedAt: new Date().toISOString(),
    scope: 'WP4-D 21 个特殊页面只读验证（12 自定义 + 3 看板 + 6 业务流程）',
    total: collected.length,
    expectedTotal: config.pages.length,
    coverageComplete: collected.length === config.pages.length,
    aggregate,
    safety: {
      writeCount: collected.reduce((sum, item) => sum + Number(item.safety?.writeCount || 0), 0)
    },
    pages: collected.map((item) => ({
      key: item.key,
      routeId: item.routeId,
      name: item.name,
      specialType: item.specialType,
      status: item.status,
      reasonCode: item.reasonCode,
      reasons: item.reasons,
      entryMode: item.entry?.mode,
      parentPath: item.entry?.parentPath,
      finalUrl: item.open?.finalUrl,
      textLength: item.open?.textLength,
      apisObserved: (item.apis?.results || []).filter((api: any) => api.observed).length,
      apisExpected: (item.apis?.results || []).length,
      chartsRendered: item.charts?.applicable ? item.charts.rendered : null,
      chartsExpected: item.charts?.applicable ? item.charts.expected : null,
      metricMatched: item.metric?.applicable ? `${item.metric.matched}/${item.metric.checked}` : null,
      flowNodes: item.flow?.applicable ? item.flow.nodeCount : null,
      flowActions: item.flow?.applicable ? item.flow.actionCount : null,
      jsErrors: item.jsErrors?.length || 0,
      writeCount: item.safety?.writeCount || 0,
      durationMs: item.durationMs
    }))
  }
  writeJson(path.join(REPORT_DIR, 'summary.json'), summary)

  const lines = [
    `# WP4-D 特殊页面只读验证（${RUN_ID}）`,
    '',
    `- 生成时间：${summary.generatedAt}`,
    `- 范围：${summary.total}/${summary.expectedTotal} 个特殊页面（自定义 12 / 看板 3 / 业务流程 6）`,
    `- 汇总：**${aggregate.status}** / ${aggregate.reasonCode}`,
    `- PASS ${aggregate.counts.PASS}、FAIL ${aggregate.counts.FAIL}、BLOCKED ${aggregate.counts.BLOCKED}、N/A ${aggregate.counts.NOT_APPLICABLE}`,
    `- 业务写请求：${summary.safety.writeCount}`,
    '',
    '| 页面 | 类型 | 入口 | 接口 | 图表 | 流程节点/动作 | 结论 | 原因 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |'
  ]
  for (const item of summary.pages) {
    const charts = item.chartsExpected ? `${item.chartsRendered}/${item.chartsExpected}` : '-'
    const flow = item.flowNodes === null ? '-' : `${item.flowNodes}/${item.flowActions}`
    lines.push(`| \`${item.routeId}\` | ${item.specialType} | ${item.entryMode || '-'} | ${item.apisObserved}/${item.apisExpected} | ${charts} | ${flow} | **${item.status}** | ${String(item.reasonCode).replace(/\|/g, '\\|')} |`)
  }
  lines.push('', '## 结论说明', '')
  for (const item of summary.pages.filter((page) => page.status !== 'PASS')) {
    lines.push(`- \`${item.routeId}\` ${item.status} / ${item.reasonCode}：${(item.reasons || []).join('；')}`)
  }
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(path.join(REPORT_DIR, 'summary.md'), `${lines.join('\n')}\n`)

  console.log(`[wp4d] summary ${aggregate.status} total=${summary.total}/${summary.expectedTotal} PASS=${aggregate.counts.PASS} FAIL=${aggregate.counts.FAIL} BLOCKED=${aggregate.counts.BLOCKED}`)
})