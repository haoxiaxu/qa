import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import { aggregateFormVerdict } from '../../scripts/site/lib/wp4c-form.mjs'
import { runWp4cForm, type Wp4cResult } from '../lib/wp4c-form'
import { primeSiteSession, tokenFor } from '../lib/session'

/**
 * WP4-C：32 个表单页只读功能验证。
 *
 * - 编辑页：真实列表行入口 → 真实 ID → 详情接口 → 字段/回填比对；
 * - 新增页：结构验证（表单、字段、必填、控件、下拉），不提交；
 * - 自定义/列表型表单页：按核心区块与表格验证；
 * - 全程只读：不保存、不提交、不上传真实附件。
 */

const QA_ROOT = process.cwd()
const RUN_BUCKET = new Date().toISOString().slice(0, 13).replace(/[-T:]/g, '')
const RUN_ID = process.env.WP4C_FORM_RUN_ID?.trim() || `wp4c-form-${RUN_BUCKET}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site/wp4c-form', RUN_ID)
const CONFIG_FILE = path.join(QA_ROOT, 'config/site/wp4c-form-pages.json')

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))

for (const profile of config.pages) {
  test(`@site @wp4c-form ${profile.name} 只读表单验证`, async ({ context }) => {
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
    const result = await runWp4cForm(context, profile, {
      origin,
      role,
      token: tokenFor(role),
      guard,
      reportDir: routeDir,
      timeoutMs: 120_000,
      queryWaitMs: 10_000
    })
    writeJson(path.join(routeDir, 'request-decisions.json'), guard.decisions)
    console.log(`[wp4c] ${profile.key} ${result.status} ${result.reasonCode} ${result.durationMs}ms`)
    console.log(`[wp4c] ${profile.key} url=${result.open?.finalUrl || '-'}`)
    console.log(`[wp4c] ${profile.key} fields=${result.labels?.fields?.length ?? 0} missing=${result.labels?.missing?.length ?? 0} requiredMissing=${result.labels?.requiredMissing?.length ?? 0}`)
    console.log(`[wp4c] ${profile.key} api=${result.detail?.url || '-'} http=${result.detail?.httpStatus ?? '-'} code=${result.detail?.code ?? '-'} mismatches=${result.backfill?.mismatches?.length ?? 0}`)
    console.log(`[wp4c] ${profile.key} writes=${result.safety?.writeCount ?? 0} jsErrors=${result.jsErrors?.length ?? 0}`)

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
  // Playwright 在串行模式下遇到失败用例会重建 worker，模块内 results 会丢；
  // 因此汇总一律从磁盘上的 chain.json 重建，保证 32 页无论成败都进同一份 summary。
  const collected = []
  for (const profile of config.pages) {
    const file = path.join(REPORT_DIR, profile.key, 'chain.json')
    if (fs.existsSync(file)) collected.push(JSON.parse(fs.readFileSync(file, 'utf8')))
  }
  const aggregate = aggregateFormVerdict(collected)
  const summary = {
    run: RUN_ID,
    generatedAt: new Date().toISOString(),
    scope: 'WP4-C 32 个表单页只读功能验证',
    total: collected.length,
    expectedTotal: config.pages.length,
    coverageComplete: collected.length === config.pages.length,
    aggregate,
    safety: {
      writeCount: collected.reduce((sum, item) => sum + Number(item.safety?.writeCount || 0), 0),
      blockedRequests: collected.reduce((sum, item) => sum + Number(item.safety?.blockedWriteCount || 0), 0)
    },
    pages: collected.map((item) => ({
      key: item.key,
      routeId: item.routeId,
      name: item.name,
      formMode: item.formMode,
      status: item.status,
      reasonCode: item.reasonCode,
      reasons: item.reasons,
      entryMode: item.entry?.mode,
      parentPath: item.entry?.parentPath,
      finalUrl: item.open?.finalUrl,
      formPresent: Boolean(item.open?.formPresent),
      fields: item.labels?.fields?.length || 0,
      requiredFields: (item.labels?.fields || []).filter((field: any) => field.required).length,
      fieldsMissing: item.labels?.missing?.length || 0,
      detailApi: item.detail?.url || '',
      detailStatus: item.detail?.httpStatus ?? null,
      detailCode: item.detail?.code ?? null,
      backfillCompared: item.backfill?.compared || 0,
      backfillMismatches: item.backfill?.mismatches?.length || 0,
      jsErrors: item.jsErrors?.length || 0,
      writeCount: item.safety?.writeCount || 0,
      durationMs: item.durationMs
    }))
  }
  writeJson(path.join(REPORT_DIR, 'summary.json'), summary)

  const lines = [
    `# WP4-C 表单页只读验证（${RUN_ID}）`,
    '',
    `- 生成时间：${summary.generatedAt}`,
    `- 范围：${summary.total}/${summary.expectedTotal} 个表单页`,
    `- 汇总：**${aggregate.status}** / ${aggregate.reasonCode}`,
    `- PASS ${aggregate.counts.PASS}、FAIL ${aggregate.counts.FAIL}、BLOCKED ${aggregate.counts.BLOCKED}、N/A ${aggregate.counts.NOT_APPLICABLE}`,
    `- 业务写请求：${summary.safety.writeCount}`,
    '',
    '| 页面 | 模式 | 入口 | 字段 | 缺失 | 详情接口 | 回填 | 结论 | 原因 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  ]
  for (const item of summary.pages) {
    const api = item.detailStatus ? `${item.detailStatus}/${item.detailCode}` : '-'
    lines.push(`| \`${item.routeId}\` | ${item.formMode} | ${item.entryMode || '-'} | ${item.fields} | ${item.fieldsMissing} | ${api} | ${item.backfillCompared - item.backfillMismatches}/${item.backfillCompared} | **${item.status}** | ${String(item.reasonCode).replace(/\|/g, '\\|')} |`)
  }
  lines.push('', '## 结论说明', '')
  for (const item of summary.pages.filter((page) => page.status !== 'PASS')) {
    lines.push(`- \`${item.routeId}\` ${item.status} / ${item.reasonCode}：${(item.reasons || []).join('；')}`)
  }
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(path.join(REPORT_DIR, 'summary.md'), `${lines.join('\n')}\n`)

  console.log(`[wp4c] summary ${aggregate.status} total=${summary.total}/${summary.expectedTotal} PASS=${aggregate.counts.PASS} FAIL=${aggregate.counts.FAIL} BLOCKED=${aggregate.counts.BLOCKED}`)
})