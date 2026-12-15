import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import {
  WP3_ROUTES,
  aggregateWp3Verdict,
  isSkippableWp3Result,
  renderWp3Markdown
} from '../../scripts/site/lib/wp3-chain.mjs'
import { runWp3Chain, type Wp3Result } from '../lib/wp3-chain'
import { primeSiteSession, tokenFor } from '../lib/session'

/**
 * Day 5 / WP3：9 条剩余动态路由，全部从真实父级页面进入。
 *
 * 只读：不点保存/发布/结项提交/取消/删除；FlowTrack 只有存在真实效益记录时才进入。
 * 每个路由独立用例、独立报告；BLOCKED 只跳过该路由，不影响其他路由。
 */

const QA_ROOT = process.cwd()
const RUN_BUCKET = new Date().toISOString().slice(0, 13).replace(/[-T:]/g, '')
const RUN_ID = process.env.WP3_CHAIN_RUN_ID?.trim() || `wp3-chain-${RUN_BUCKET}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site/wp3-chain', RUN_ID)

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

for (const profile of WP3_ROUTES) {
  test(`@site @wp3-chain ${profile.name} 真实入口与只读详情`, async ({ context }) => {
    test.setTimeout(profile.mode === 'profit-track' ? 600_000 : 240_000)

    const role = 'admin' as const
    const baseUrl = String(process.env.BASE_URL || '')
    if (!baseUrl) throw new Error('.env 缺少 BASE_URL')
    const origin = new URL(baseUrl).origin

    const policy = loadPolicy(path.join(QA_ROOT, 'config/site/request-policy.json'))
    await primeSiteSession(context, role)
    const guard = await installPolicyGuard(context, { policy, origin })

    if (context.serviceWorkers().length > 0) {
      throw new Error('检测到已注册 Service Worker：只读守卫无法覆盖其请求，请保持 serviceWorkers: "block"')
    }

    const routeDir = path.join(REPORT_DIR, profile.key)
    const result: Wp3Result = await runWp3Chain(context, profile as any, {
      origin,
      role,
      token: tokenFor(role),
      guard,
      reportDir: routeDir,
      timeoutMs: 140_000,
      queryWaitMs: 10_000
    })

    writeJson(path.join(routeDir, 'request-decisions.json'), guard.decisions)
    console.log(`[wp3] ${profile.key} ${result.status} ${result.reasonCode} ${result.durationMs}ms`)
    console.log(`[wp3] ${profile.key} url=${result.navigation?.finalUrl || '-'}`)
    console.log(`[wp3] ${profile.key} api=${result.response?.url || '-'} http=${result.response?.httpStatus ?? '-'} code=${result.response?.code ?? '-'}`)
    console.log(`[wp3] ${profile.key} writes=${result.safety?.writeCount ?? 0} block=${result.blocked?.reasonCode || '-'}`)

    if (result.executionError || result.reasonCode === 'execution-error') {
      expect(result.status, `执行异常必须判 FAIL：${result.reasons.join('；')}`).toBe('PASS')
    }

    if (isSkippableWp3Result(result)) {
      test.skip(true, `${result.reasonCode}: ${result.reasons.join('；')}`)
      return
    }

    expect(result.status, result.reasons.join('；')).toBe('PASS')
    expect(result.menuBootstrap?.outcome, '真实菜单接口必须成功，按钮权限才可信').toBe('success')
    expect(result.entry.observed, '父级页面必须有可操作内容').toBe(true)
    expect(result.navigation.patternMatched, '必须通过真实父级操作进入目标路由').toBe(true)
    expect(result.navigation.idMatch, 'URL/记录 ID 必须与详情接口 ID 一致；无法确认应为 BLOCKED').toBe(true)
    expect(result.response.httpStatus, '详情接口 HTTP 应为 200').toBe(200)
    expect(result.response.code, '详情接口业务码应为 0').toBe(0)
    for (const item of result.page.requiredTexts) {
      expect(item.present, `页面必须展示“${item.text}”`).toBe(true)
    }
    if (profile.requireSubTableRows) {
      expect(result.page.subTableRows, '子产品列表必须有真实数据行').toBeGreaterThan(0)
    }
    expect(result.page.failedChecks, '页面参数检查不应失败').toEqual([])
    expect(result.safety.writeCount, '不得发起业务写请求').toBe(0)
  })
}

test.afterAll(async () => {
  const results: Wp3Result[] = WP3_ROUTES
    .map((profile) => {
      const file = path.join(REPORT_DIR, profile.key, 'chain.json')
      if (!fs.existsSync(file)) return null
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8')) as Wp3Result
      } catch {
        return null
      }
    })
    .filter(Boolean) as Wp3Result[]

  if (!results.length) return
  const aggregate: any = aggregateWp3Verdict(results)
  writeJson(path.join(REPORT_DIR, 'summary.json'), { run: RUN_ID, aggregate, results })
  const lines = [
    '# WP3 动态路由只读验证汇总',
    '',
    `- 运行：\`${RUN_ID}\``,
    `- 结论：**${aggregate.status}** / ${aggregate.reasonCode}`,
    `- PASS ${aggregate.passed || 0} / BLOCKED ${aggregate.blocked || 0} / FAIL ${aggregate.failed || 0}`,
    '',
    '| 路由 | 结果 | 原因码 | 入口 | 页面 |',
    '| --- | --- | --- | --- | --- |'
  ]
  for (const item of results) {
    lines.push(`| ${item.routeId} | ${item.status} | ${item.reasonCode} | ${item.entry?.url || '-'} | ${item.navigation?.finalUrl || '-'} |`)
  }
  if (aggregate.reasons?.length) lines.push('', '## 说明', '', ...aggregate.reasons.map((item: string) => `- ${item}`))
  fs.writeFileSync(path.join(REPORT_DIR, 'summary.md'), `${lines.join('\n')}\n`)
})