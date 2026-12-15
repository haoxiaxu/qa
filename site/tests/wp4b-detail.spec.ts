import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import { aggregateDetailVerdict } from '../../scripts/site/lib/wp4b-detail.mjs'
import { runWp4bDetail, type Wp4bResult } from '../lib/wp4b-detail'
import { primeSiteSession, tokenFor } from '../lib/session'

/**
 * WP4-B：23 个详情页只读功能验证。
 *
 * - 10 个优先页从真实父级入口进入；
 * - 13 个已有 WP2/WP3 业务链的页面直接复用已验证 finalUrl，避免重写已有链；
 * - 只读：不保存、不提交审批、不删除/撤回；附件下载事件只取消不落盘。
 */

const QA_ROOT = process.cwd()
const RUN_BUCKET = new Date().toISOString().slice(0, 13).replace(/[-T:]/g, '')
const RUN_ID = process.env.WP4B_DETAIL_RUN_ID?.trim() || `wp4b-detail-${RUN_BUCKET}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site/wp4b-detail', RUN_ID)
const CONFIG_FILE = path.join(QA_ROOT, 'config/site/wp4b-detail-pages.json')

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function readConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
}

const config = readConfig()
const results: Wp4bResult[] = []

for (const profile of config.pages) {
  test(`@site @wp4b-detail ${profile.name} 只读详情验证`, async ({ context }) => {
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
    const result = await runWp4bDetail(context, profile, {
      origin,
      role,
      token: tokenFor(role),
      guard,
      reportDir: routeDir,
      timeoutMs: 150_000,
      queryWaitMs: 12_000
    })
    results.push(result)
    writeJson(path.join(routeDir, 'request-decisions.json'), guard.decisions)
    console.log(`[wp4b] ${profile.key} ${result.status} ${result.reasonCode} ${result.durationMs}ms`)
    console.log(`[wp4b] ${profile.key} url=${result.navigation?.finalUrl || '-'}`)
    console.log(`[wp4b] ${profile.key} api=${result.api?.url || '-'} http=${result.api?.httpStatus ?? '-'} code=${result.api?.code ?? '-'}`)
    console.log(`[wp4b] ${profile.key} fields=${result.fields?.mismatches?.length ?? 0}/${result.fields?.compared ?? 0} attach=${result.attachments?.actualCount ?? 0}/${result.attachments?.expectedCount ?? 0} writes=${result.safety?.writeCount ?? 0}`)

    if (result.executionError || result.reasonCode === 'execution-error') {
      expect(result.status, `执行异常必须判 FAIL：${result.reasons.join('；')}`).toBe('PASS')
    }
    if (['BLOCKED', 'NOT_APPLICABLE'].includes(result.status)) {
      test.skip(true, `${result.reasonCode}: ${result.reasons.join('；')}`)
      return
    }
    // 采集器口径：FAIL 也写出完整证据，不在用例内把缺陷吞掉。
    expect(['PASS', 'FAIL']).toContain(result.status)
  })
}

test.afterAll(async () => {
  const aggregate = aggregateDetailVerdict(results)
  const summary = {
    run: RUN_ID,
    generatedAt: new Date().toISOString(),
    scope: 'WP4-B 23 个详情页只读功能验证',
    total: results.length,
    expectedTotal: config.pages.length,
    coverageComplete: results.length === config.pages.length,
    aggregate,
    safety: {
      writeCount: results.reduce((sum, item) => sum + Number(item.safety?.writeCount || 0), 0),
      blockedDetailRequests: results.reduce((sum, item) => sum + Number(item.safety?.blockedDetailRequests || 0), 0)
    },
    pages: results.map((item) => ({
      key: item.key,
      routeId: item.routeId,
      name: item.name,
      status: item.status,
      reasonCode: item.reasonCode,
      reasons: item.reasons,
      entryMode: item.entry?.mode,
      parentPath: item.entry?.parentPath,
      finalUrl: item.navigation?.finalUrl,
      api: item.api?.url,
      apiStatus: item.api?.httpStatus,
      apiCode: item.api?.code,
      fieldsCompared: item.fields?.compared || 0,
      fieldMismatches: item.fields?.mismatches?.length || 0,
      attachmentsExpected: item.attachments?.expectedCount || 0,
      attachmentsActual: item.attachments?.actualCount || 0,
      tabs: item.tabs?.clicked?.length || 0,
      writeCount: item.safety?.writeCount || 0,
      durationMs: item.durationMs
    }))
  }
  writeJson(path.join(REPORT_DIR, 'summary.json'), summary)

  const lines = [
    `# WP4-B 详情页只读验证（${RUN_ID}）`,
    '',
    `- 生成时间：${summary.generatedAt}`,
    `- 范围：${summary.total}/${summary.expectedTotal} 个详情页`,
    `- 汇总：**${aggregate.status}** / ${aggregate.reasonCode}`,
    `- PASS ${aggregate.counts.PASS}、FAIL ${aggregate.counts.FAIL}、BLOCKED ${aggregate.counts.BLOCKED}、N/A ${aggregate.counts.NOT_APPLICABLE}`,
    `- 业务写请求：${summary.safety.writeCount}`,
    '',
    '| 页面 | 入口 | 详情接口 | 字段 | 附件 | Tab | 结论 | 原因 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |'
  ]
  for (const item of summary.pages) {
    lines.push(`| \`${item.routeId}\` | ${item.entryMode || '-'} | ${item.apiStatus ?? '-'}/${item.apiCode ?? '-'} | ${item.fieldsCompared - item.fieldMismatches}/${item.fieldsCompared} | ${item.attachmentsActual}/${item.attachmentsExpected} | ${item.tabs} | **${item.status}** | ${String(item.reasonCode).replace(/\|/g, '\\|')} |`)
  }
  lines.push('', '## 结论说明', '')
  for (const item of summary.pages.filter((page) => page.status !== 'PASS')) {
    lines.push(`- \`${item.routeId}\` ${item.status} / ${item.reasonCode}：${(item.reasons || []).join('；')}`)
  }
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(path.join(REPORT_DIR, 'summary.md'), `${lines.join('\n')}\n`)

  console.log(`[wp4b] summary ${aggregate.status} total=${summary.total}/${summary.expectedTotal} PASS=${aggregate.counts.PASS} FAIL=${aggregate.counts.FAIL} BLOCKED=${aggregate.counts.BLOCKED}`)
  if (!summary.coverageComplete) throw new Error(`WP4-B 覆盖不完整：${summary.total}/${summary.expectedTotal}`)
})