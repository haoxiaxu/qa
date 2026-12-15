import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy } from '../../scripts/site/lib/request-policy.mjs'
import {
  BASIC_MODULES,
  isSkippableBasicResult,
  renderBasicChainMarkdown
} from '../../scripts/site/lib/basic-chain.mjs'
import { runBasicChain, type BasicChainResult } from '../lib/basic-chain'
import { primeSiteSession, tokenFor } from '../lib/session'

/**
 * Day 5 / WP2：基础资料模块（论文/标准/软著/获奖/三首/转化清单/研发项目）
 * 批量只读业务链。每个模块独立一条 Playwright 用例、独立报告目录；
 * 一个模块 FAIL 不阻断后续模块。
 *
 * 只做详情链与编辑回填链：
 * - 详情取列表第一条真实记录；
 * - 编辑只取 draft/rejected，且必须能在真实名称搜索中定位；
 * - 不点保存/确定/删除/撤回，不发起任何业务写请求。
 */

const QA_ROOT = process.cwd()
const RUN_ID = process.env.BASIC_CHAIN_RUN_ID?.trim()
  || `basic-chain-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')}`
const REPORT_DIR = path.join(QA_ROOT, 'reports/site/basic-chain', RUN_ID)

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

for (const profile of BASIC_MODULES) {
  test(`@site @basic-chain ${profile.name} 真实详情链与编辑回填链`, async ({ context }) => {
    test.setTimeout(180_000)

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

    const moduleDir = path.join(REPORT_DIR, profile.key)
    const result: BasicChainResult = await runBasicChain(context, profile, {
      origin,
      role,
      token: tokenFor(role),
      guard,
      reportDir: moduleDir,
      timeoutMs: 140_000,
      queryWaitMs: 10_000
    })

    fs.mkdirSync(moduleDir, { recursive: true })
    writeJson(path.join(moduleDir, 'chain.json'), result)
    writeJson(path.join(moduleDir, 'request-decisions.json'), guard.decisions)
    fs.writeFileSync(path.join(moduleDir, 'chain.md'), renderBasicChainMarkdown(result))

    console.log(`[basic-chain] ${profile.key} overall=${result.status} ${result.reasonCode} ${result.durationMs}ms`)
    console.log(`[basic-chain] ${profile.key} detail=${result.detailVerdict?.status || '-'} ${result.detailVerdict?.reasonCode || '-'}`)
    console.log(`[basic-chain] ${profile.key} edit=${result.editVerdict?.status || '-'} ${result.editVerdict?.reasonCode || '-'}`)
    console.log(`[basic-chain] ${profile.key} writes=${result.safety?.writeCount ?? 0} report=${path.relative(QA_ROOT, moduleDir)}`)

    if (result.executionError || result.reasonCode === 'execution-error') {
      expect(result.status, `链路执行异常必须判 FAIL 且不得跳过：${result.reasons.join('；')}`).toBe('PASS')
    }

    if (isSkippableBasicResult(result)) {
      test.skip(true, `${result.reasonCode}: ${result.reasons.join('；')}`)
      return
    }

    expect(result.status, result.reasons.join('；')).toBe('PASS')

    const detail = result.detail
    expect(detail, '必须执行详情链').toBeTruthy()
    expect(detail.navigation.idMatch, '详情页 URL ID 必须与列表记录一致').toBe(true)
    expect(detail.response.observed, `必须观察到真实 ${profile.api.detail} 响应`).toBe(true)
    expect(detail.response.httpStatus, '详情接口 HTTP 应为 200').toBe(200)
    expect(detail.response.code, '详情接口业务码应为 0').toBe(0)
    expect(detail.request.bodyIdMatch, '详情请求体 id 必须等于列表记录 ID').toBe(true)
    expect(detail.mismatches, '详情描述字段应与接口一致').toEqual([])
    expect(detail.missingFields, '详情必需字段不应缺失').toEqual([])

    const edit = result.edit
    if (edit?.verdict?.status === 'PASS') {
      expect(edit.navigation.idMatch, '编辑页 URL ID 必须与列表记录一致').toBe(true)
      expect(edit.response.observed, '必须观察到编辑页详情响应').toBe(true)
      expect(edit.response.httpStatus, '编辑详情 HTTP 应为 200').toBe(200)
      expect(edit.response.code, '编辑详情业务码应为 0').toBe(0)
      expect(edit.request.bodyIdMatch, '编辑详情请求体 id 必须正确').toBe(true)
      expect(edit.mismatches, '编辑表单回填字段应与接口一致').toEqual([])
      expect(edit.missingFields, '编辑表单必需控件不应缺失').toEqual([])
    } else if (edit?.verdict?.status === 'BLOCKED') {
      test.info().annotations.push({
        type: 'edit-chain-skipped',
        description: `${edit.verdict.reasonCode}: ${edit.verdict.reasons.join('；')}`
      })
    }

    expect(result.safety.writeCount, '不得发起 add/edit/delete/revoke 写请求').toBe(0)
    expect(result.safety.allowedWriteCount, '不得放行任何业务写请求').toBe(0)
  })
}