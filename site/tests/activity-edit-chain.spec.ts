import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import { renderActivityChainMarkdown } from '../../scripts/site/lib/activity-chain.mjs'
import { runActivityEditChain, type ActivityChainResult } from '../lib/activity-edit-chain'
import { primeSiteSession, tokenFor } from '../lib/session'

/**
 * Day 3 单条动态业务链：ActivityList -> ActivityListEdit。
 *
 * 与全站巡检一致：BLOCKED 是有效测试结论（无数据/无权限/策略拦截），
 * 不通过伪造 ID、放宽守卫或写入造数把它变成 PASS；只有产品行为断言失败时
 * 才让 Playwright 用例失败。
 */

const QA_ROOT = process.cwd()
const RUN_ID = process.env.ACTIVITY_CHAIN_RUN_ID?.trim() || `activity-edit-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site/activity-edit-chain', RUN_ID)

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

test('@site @activity-chain ActivityList 真实编辑入口进入 ActivityListEdit 并验证回填', async ({ context }) => {
  test.setTimeout(120_000)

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

  const result: ActivityChainResult = await runActivityEditChain(context, {
    origin,
    role,
    token: tokenFor(role),
    guard,
    reportDir: REPORT_DIR,
    timeoutMs: 75_000,
    queryWaitMs: 10_000
  })

  writeJson(path.join(REPORT_DIR, 'chain.json'), result)
  writeJson(path.join(REPORT_DIR, 'request-decisions.json'), guard.decisions)
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(path.join(REPORT_DIR, 'chain.md'), renderActivityChainMarkdown(result))

  console.log(`[activity-chain] ${result.status} ${result.reasonCode} ${result.durationMs}ms ${result.reasons.join('；')}`)
  console.log(`[activity-chain] report=${path.relative(QA_ROOT, REPORT_DIR)}`)

  if (result.status === 'BLOCKED') {
    test.skip(true, `${result.reasonCode}: ${result.reasons.join('；')}`)
    return
  }

  expect(result.status, result.reasons.join('；')).toBe('PASS')
  expect(result.navigation.idMatch, '编辑页 URL ID 必须与列表记录一致').toBe(true)
  expect(result.detail.observed, '必须观察到真实 queryActivityDetail 响应').toBe(true)
  expect(result.detail.httpStatus, '详情接口 HTTP 状态应为 200').toBe(200)
  expect(result.detail.code, '详情接口业务码应为 0').toBe(0)
  expect(result.form.mismatches, '表单回填字段应与详情接口一致').toEqual([])
  expect(result.safety.allowedMutationCount, '不得放行任何业务变更请求').toBe(0)
})
