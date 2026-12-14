import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import {
  isSkippablePatentResult,
  renderPatentChainMarkdown
} from '../../scripts/site/lib/patent-chain.mjs'
import { runPatentChain, type PatentChainResult } from '../lib/patent-chain'
import { primeSiteSession, tokenFor } from '../lib/session'

/**
 * Day 4 动态业务链：PatentManage -> PatentDetail -> PatentEdit。
 *
 * 详情链是必达验收项；编辑链仅在真实存在 draft/rejected 且按钮可用时执行。
 * BLOCKED（无记录/无权限/无合格状态/策略拦截/搜索不可达）是有效结论，
 * 不通过伪造 ID、放宽守卫或写入造数把它变成 PASS。
 */

const QA_ROOT = process.cwd()
const RUN_ID = process.env.PATENT_CHAIN_RUN_ID?.trim()
  || `patent-chain-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site/patent-chain', RUN_ID)

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

test('@site @patent-chain PatentManage 真实详情链，并在有草稿/退回数据时验证编辑回填', async ({ context }) => {
  test.setTimeout(150_000)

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

  const result: PatentChainResult = await runPatentChain(context, {
    origin,
    role,
    token: tokenFor(role),
    guard,
    reportDir: REPORT_DIR,
    timeoutMs: 110_000,
    queryWaitMs: 10_000
  })

  fs.mkdirSync(REPORT_DIR, { recursive: true })
  writeJson(path.join(REPORT_DIR, 'chain.json'), result)
  writeJson(path.join(REPORT_DIR, 'request-decisions.json'), guard.decisions)
  fs.writeFileSync(path.join(REPORT_DIR, 'chain.md'), renderPatentChainMarkdown(result))

  const editCode = result.editVerdict?.reasonCode || 'not-run'
  console.log(`[patent-chain] overall=${result.status} ${result.reasonCode} ${result.durationMs}ms`)
  console.log(`[patent-chain] detail=${result.detailVerdict?.status || '-'} ${result.detailVerdict?.reasonCode || '-'}`)
  console.log(`[patent-chain] edit=${result.editVerdict?.status || '-'} ${editCode}`)
  console.log(`[patent-chain] writes=${result.safety?.patentWriteCount ?? 0} report=${path.relative(QA_ROOT, REPORT_DIR)}`)

  // 执行异常是 FAIL/execution-error：绝不允许走 test.skip 分支被包装成“阻塞跳过”。
  if (result.executionError || result.reasonCode === 'execution-error') {
    expect(
      result.status,
      `链路执行异常必须判 FAIL 且不得跳过：${result.reasons.join('；')}`
    ).toBe('PASS')
  }

  // 真正的前置 BLOCKED（无记录/无权限/策略拦截/菜单初始化失败/探测失败等）：
  // 与 Day 3 一致，作为有效阻塞结论跳过 Playwright 失败。
  if (isSkippablePatentResult(result)) {
    test.skip(true, `${result.reasonCode}: ${result.reasons.join('；')}`)
    return
  }

  // 任何 FAIL（含编辑链、请求体 ID 不一致/未证实、控件缺失）都让用例失败。
  expect(result.status, result.reasons.join('；')).toBe('PASS')

  // ---- 详情链硬断言（验收必达） ----
  const detail = result.detail
  expect(detail, '必须执行详情链').toBeTruthy()
  expect(detail.navigation.idMatch, '详情页 URL ID 必须与列表记录一致').toBe(true)
  expect(detail.response.observed, '必须观察到真实 patent/detail 响应').toBe(true)
  expect(detail.response.httpStatus, '详情接口 HTTP 应为 200').toBe(200)
  expect(detail.response.code, '详情接口业务码应为 0').toBe(0)
  expect(detail.request.bodyIdMatch, '详情请求体 id 必须等于列表记录 ID').toBe(true)
  expect(detail.mismatches, '详情描述字段应与接口一致').toEqual([])

  // ---- 编辑链：PASS 则硬断言；BLOCKED 仅记录跳过原因（详情已 PASS） ----
  const edit = result.edit
  if (edit?.verdict?.status === 'PASS') {
    expect(edit.navigation.idMatch, '编辑页 URL ID 必须与列表记录一致').toBe(true)
    expect(edit.response.observed, '必须观察到编辑页 patent/detail 响应').toBe(true)
    expect(edit.response.httpStatus, '编辑详情 HTTP 应为 200').toBe(200)
    expect(edit.response.code, '编辑详情业务码应为 0').toBe(0)
    expect(edit.request.bodyIdMatch, '编辑详情请求体 id 必须正确').toBe(true)
    expect(edit.mismatches, '编辑表单回填字段应与接口一致').toEqual([])
  } else if (edit?.verdict?.status === 'BLOCKED') {
    test.info().annotations.push({
      type: 'edit-chain-skipped',
      description: `${edit.verdict.reasonCode}: ${edit.verdict.reasons.join('；')}`
    })
  }

  // 任何情况下都不得出现专利写请求；守卫放行的写请求同样为 0。
  expect(result.safety.patentWriteCount, '不得发起 add/edit/delete/revoke 写请求').toBe(0)
  expect(result.safety.allowedWriteCount, '不得放行任何专利业务写请求').toBe(0)
})
