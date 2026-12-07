import { expect } from '@playwright/test'
import type { KecApiClient } from '../clients/api-client'
import type { UiBundle } from '../fixtures/ui'
import { shouldAtLeast, shouldMatch, shouldNotMatch } from './assert-strength'

/**
 * 可执行基线探针。
 *
 * 背景：`gen-specs` 生成的用例体是 `test.fixme` 骨架，只能标记“待实现”，
 * 用 `playwright test` 跑会全部 skipped。这里给尚未写语义断言的用例一个
 * **真实执行**的最小契约：真的打开页面 / 真的发一次 AI run / 真的调一次接口，
 * 并断言链路可用、返回非空、页面没有明显错误占位符。
 *
 * 注意：这是基线，不等于需求验收。语义级断言仍应在对应 spec 里逐条补齐；
 * 标了 `@baseline` 的用例通过只能说明链路通，不能说明业务规则全部正确。
 */

export async function probeAiApi(api: KecApiClient, prompt: string): Promise<void> {
  const run = await api.run(prompt, { timeoutMs: 120_000 })
  expect(['COMPLETED', 'PARTIAL'], `AI run 未完成：status=${run.status} code=${run.errorCode || '-'}`).toContain(run.status)
  const text = `${run.answer}\n${run.blocks.map((b) => JSON.stringify(b.data ?? {})).join('\n')}`
  shouldAtLeast(text.trim().length, 1, 'AI 返回正文/结构化块')
  expect(run.blocks.some((b) => b.kind === 'error'), 'AI 返回了 error 块').toBe(false)
}

export async function probeAiUi(ui: UiBundle, page: import('@playwright/test').Page): Promise<void> {
  await ui.assistant.goto()
  await expect(ui.assistant.composer, 'AI 助手输入区不可用').toBeVisible({ timeout: 20_000 })
  const text = await page.locator('body').innerText()
  shouldAtLeast(text.trim().length, 50, 'AI 助手页面正文')
  shouldNotMatch(text, /页面不存在|404|系统异常|加载失败/, 'AI 助手页面错误提示')
}

export async function probeMarketUi(ui: UiBundle, page: import('@playwright/test').Page): Promise<void> {
  await ui.market.goto()
  const text = await page.locator('body').innerText()
  shouldMatch(text, /成果/, '成果集市页面主体')
  shouldNotMatch(text, /页面不存在|404|系统异常|加载失败/, '成果集市页面错误提示')
}

export async function probePromotionUi(ui: UiBundle, page: import('@playwright/test').Page): Promise<void> {
  await ui.promotion.goto()
  const text = await page.locator('body').innerText()
  shouldMatch(text, /活动|推广/, '成果推广页面主体')
  shouldNotMatch(text, /页面不存在|404|系统异常|加载失败/, '成果推广页面错误提示')
}

export async function probeMarketApi(api: KecApiClient): Promise<void> {
  const resp = await api.homepage.queryNumber()
  expect(resp.status, `首页统计接口 HTTP ${resp.status}`).toBe(200)
  expect(resp.body?.code, `首页统计接口业务码：${JSON.stringify(resp.body).slice(0, 200)}`).toBe(0)
}

export async function probePromotionApi(api: KecApiClient): Promise<void> {
  const resp = await api.promotion.navigationTree()
  expect(resp.status, `推广导航接口 HTTP ${resp.status}`).toBe(200)
  expect(resp.body?.code, `推广导航接口业务码：${JSON.stringify(resp.body).slice(0, 200)}`).toBe(0)
}
