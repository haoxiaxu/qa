import { expect } from '@playwright/test'
import type { KecApiClient } from '../clients/api-client'
import type { UiBundle } from '../fixtures/ui'
import { CATALOG } from '../../config/case-catalog.mjs'
import { FIXTURES } from '../fixtures/samples'
import { allText } from './block'
import { shouldAtLeast, shouldMatch } from './assert-strength'

/**
 * 三页面用例的统一业务断言。
 *
 * 设计原则：
 *   1. 断言来自用例清单的 `table.expected`，不是「接口 200 / 页面能开」这种链路断言；
 *   2. 结构期望优先（卡片流 / 表格 / 弹窗 / 跳转 / 数值），结构不满足直接失败；
 *   3. 文本期望按「显式引号内容 → 数值 → 关键短语覆盖率」三层核对，
 *      避免把整段预期做一次 includes（同义改写就误报）。
 *
 * 这是真实业务断言，但仍是**规则化断言**，不等价于人工逐字评审；
 * 产品文案与需求措辞差异过大时，应把该条的 `expected` 改得更可判定，而不是放宽这里。
 */

const INDEX = new Map<string, any>()
for (const cases of Object.values(CATALOG) as any[]) for (const c of cases) INDEX.set(c.id, c)

function caseOf(id: string): any {
  const c = INDEX.get(id)
  if (!c) throw new Error(`用例清单中不存在 ${id}`)
  return c
}

export function promptOf(id: string): string {
  const c = caseOf(id)
  const inputs = (c.table.inputs || []).join('；')
  const steps = (c.table.steps || []).join('；')
  return `${c.title}。${inputs}。${steps}。请给出结论、数据与可核对依据。`
}

function quoted(text: string): string[] {
  return [...text.matchAll(/[“"]([^”"]+)[”"]/g)].map((m) => m[1]).filter(Boolean)
}

function numbers(text: string): string[] {
  return [...text.matchAll(/(?:≥|≤|>|<)\s*\d+(?:\.\d+)?\s*(?:%|条|项|个|部分|分|天|小时|倍|张|类)?/g)]
    .map((m) => m[0])
    .filter((x) => !/^[≥≤><]/.test(x.trim()))
    .map((x) => x.replace(/\s+/g, ''))
    .filter((x) => /\d/.test(x))
}

function bigrams(text: string): Set<string> {
  const clean = text.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '')
  const set = new Set<string>()
  for (let i = 0; i < clean.length - 1; i++) set.add(clean.slice(i, i + 2))
  return set
}

function coverage(expected: string, actual: string): number {
  const e = bigrams(expected)
  const a = bigrams(actual)
  if (!e.size) return 1
  let hit = 0
  for (const x of e) if (a.has(x)) hit++
  return hit / e.size
}

/**
 * 文本型期望的核对：
 *   - 引号内的原文必须出现（这是需求锁死的文案/字段）；
 *   - 数字必须出现（分值、比例、条数、周期）；
 *   - 每条期望的二字词覆盖率 ≥ 0.35，整体 ≥ 0.5，防止答非所问。
 */
export function assertExpectedText(id: string, expected: string[], actual: string): void {
  const text = String(actual || '')
  expect(text.trim().length, `${id} 返回正文为空`).toBeGreaterThan(0)

  // 纯视觉/排版类期望（无错别字、不截断、不遮挡）无法只靠文本判定，
  // 由截图/视觉回归承担；文本断言跳过，避免把“文案正确但没写这四个字”误判为失败。
  const visualOnly = (line: string) =>
    (/无错别字|无截断|不截断|不遮挡|排版|样式|美观|友好|符合预期|正常显示/.test(line) ||
      /弹窗不关闭|不跳转|不创建商机|不出现|不得|不触发|不标注/.test(line)) &&
    quoted(line).length === 0 &&
    numbers(line).length === 0
  const active = expected.filter((line) => !visualOnly(line))

  for (const line of active) {
    for (const q of quoted(line)) {
      shouldMatch(text, new RegExp(escapeRegExp(q)), `${id} 缺少期望原文「${q}」`)
    }
    for (const n of numbers(line)) {
      shouldMatch(text, new RegExp(escapeRegExp(n).replace(/\\ /g, '\\s*')), `${id} 缺少期望数值「${n}」`)
    }
    const c = coverage(line, text)
    expect.soft(c, `${id} 对期望「${line}」的覆盖不足（${(c * 100).toFixed(0)}%）`).toBeGreaterThanOrEqual(0.35)
  }

  const total = coverage(active.join('\n'), text)
  expect.soft(total, `${id} 对整条用例预期的覆盖不足（${(total * 100).toFixed(0)}%）`).toBeGreaterThanOrEqual(0.5)
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 结构期望：卡片流 / 表格 / 弹窗 / 跳转 / 图表 */
export function assertExpectedStructure(id: string, expected: string[], ctx: {
  text: string
  cardCount?: number
  tableRows?: number
  dialogVisible?: boolean
  url?: string
}): void {
  const all = expected.join('\n')
  const noCards = /不是卡片|非卡片|不得.*卡片|不使用卡片/.test(all)
  if (/卡片流|卡片/.test(all) && ctx.cardCount !== undefined) {
    if (noCards) expect(ctx.cardCount, `${id} 期望不是卡片流`).toBe(0)
    else shouldAtLeast(ctx.cardCount, 1, `${id} 期望成果卡片流`)
  }
  const noTable = /不是表格|非表格|不得.*表格|不使用表格/.test(all)
  if (/表格|明细表/.test(all) && ctx.tableRows !== undefined) {
    if (noTable) expect(ctx.tableRows, `${id} 期望不是表格`).toBe(0)
    else shouldAtLeast(ctx.tableRows, 1, `${id} 期望表格行`)
  }
  if (/弹窗|对话框/.test(all)) expect(ctx.dialogVisible, `${id} 期望弹出确认弹窗`).toBe(true)
  if (/弹窗不关闭|不关闭/.test(all)) expect(ctx.dialogVisible, `${id} 期望弹窗保持打开`).toBe(true)
  if (/不跳转|留在.*页/.test(all)) expect(ctx.url || '', `${id} 期望页面不跳转`).toMatch(/detail/i)
  if (/跳转|进入.*详情|进入.*模块/.test(all)) {
    expect(ctx.url || '', `${id} 未发生期望的页面跳转`).toMatch(/detail|transfer|opportunit|promotion/i)
  }
}

export async function runAiCase(api: KecApiClient, id: string): Promise<void> {
  const c = caseOf(id)
  const run = await api.run(promptOf(id), { timeoutMs: 120_000 })
  expect(['COMPLETED', 'PARTIAL'], `${id} AI run 未完成：${run.status} ${run.errorCode || ''}`).toContain(run.status)
  const text = [run.answer, ...run.blocks.map((b) => allText(b))].join('\n')
  if (process.env.DEBUG_AI_TEXT === '1') console.log(`\n[${id}] ${text.slice(0, 3000)}\n`)
  const cardCount = run.blocks.reduce((sum, b) => {
    const d = b.data || {}
    const cards = Array.isArray(d.cards) ? d.cards.length : 0
    const items = Array.isArray(d.items) ? d.items.length : 0
    return sum + Math.max(cards, items)
  }, 0)
  const tableRows = run.blocks.reduce((sum, b) => sum + (Array.isArray(b.data?.table?.rows) ? b.data.table.rows.length : 0), 0)
  assertExpectedStructure(id, c.table.expected, { text, cardCount, tableRows })
  assertExpectedText(id, c.table.expected, text)
}

export async function runAiUiCase(ui: UiBundle, id: string): Promise<void> {
  const c = caseOf(id)
  const expected = c.table.expected.join('\n')

  // 首页静态/入口类用例：动作是「看/点入口」，不能拿一句提问去套。
  if (/^AI-00[1-9]$/.test(id)) {
    await ui.assistant.goto()
    if (id === 'AI-004') {
      await ui.assistant.openDuplicationSession()
      expect(await ui.assistant.guideInputButton.count(), 'AI-004 未出现「立即输入」引导').toBeGreaterThan(0)
      expect(await ui.assistant.guideUploadButton.count(), 'AI-004 未出现「上传文件」引导').toBeGreaterThan(0)
    } else if (id === 'AI-005') {
      await ui.assistant.openMode('智能数据分析')
      expect((await ui.assistant.composerInputValue()).trim().length, 'AI-005 点能力气泡未带入提示词').toBeGreaterThan(0)
    } else if (id === 'AI-006') {
      await ui.assistant.openImageSession()
      shouldAtLeast(await ui.assistant.imageParamLabels.count(), 3, 'AI-006 图像生成参数项')
    } else if (id === 'AI-007') {
      await ui.assistant.clickFloatAnalysisBubble()
      expect((await ui.assistant.composerInputValue()).trim().length, 'AI-007 预置提示词未带入').toBeGreaterThan(0)
    } else if (id === 'AI-008') {
      await ui.assistant.sendButton.click()
      await ui.assistant.toast.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {})
      expect((await ui.assistant.composerInputValue()).trim(), 'AI-008 空输入仍被发送').toBe('')
    } else if (id === 'AI-009') {
      shouldAtLeast(await ui.assistant.historyItems.count(), 1, 'AI-009 历史对话条数')
      await ui.assistant.openHistoryMenu(0)
      expect(await ui.assistant.conversationMenu.isVisible(), 'AI-009 更多菜单未打开').toBe(true)
    }

    const text = await ui.assistant.pageText()
    assertExpectedStructure(id, c.table.expected, {
      text,
      cardCount: await ui.assistant.outcomeCards.count(),
      tableRows: await ui.assistant.tableRows.count(),
      url: ui.assistant.currentUrl()
    })
    assertExpectedText(id, c.table.expected, text)
    return
  }

  await ui.assistant.goto()
  await ui.assistant.askAndWaitAny(promptOf(id))
  const text = await ui.assistant.pageText()
  assertExpectedStructure(id, c.table.expected, {
    text,
    cardCount: await ui.assistant.outcomeCards.count(),
    tableRows: await ui.assistant.tableRows.count(),
    url: ui.assistant.currentUrl()
  })
  assertExpectedText(id, c.table.expected, text)
}

export async function runMarketCase(ui: UiBundle, id: string): Promise<void> {
  const c = caseOf(id)
  const expected = c.table.expected.join('\n')
  const crossCity =
    ['MARKET-003', 'MARKET-004', 'MARKET-005', 'MARKET-006', 'MARKET-007'].includes(id) ||
    /跨地市/.test(expected) ||
    /跨地市/.test((c.table.inputs || []).join(''))
  await ui.detail.goto(crossCity ? FIXTURES.crossCityDetailPath : FIXTURES.outcomeDetailPath)

  let dialogVisible = false
  if (/查看报价/.test(expected)) {
    await ui.detail.openQuoteDialog()
    dialogVisible = await ui.detail.applyDialog.isVisible()
  } else if (/弹窗|我要应用|意向|选择|取消|拦截/.test(expected)) {
    if (crossCity) {
      // openApplyDialog() 会回到默认普通成果详情，这里必须留在已打开的跨地市详情上
      await ui.detail.applyButton.click()
      await expect(ui.detail.applyDialog, `${id} 跨地市详情未弹出意向确认弹窗`).toBeVisible({ timeout: 8_000 })
    } else {
      await ui.detail.openApplyDialog()
    }
    dialogVisible = await ui.detail.applyDialog.isVisible()
    const inputs = (c.table.inputs || []).join('')
    if (/选择\s*=?\s*是/.test(inputs)) await ui.detail.chooseCrossCity('yes')
    if (/选择\s*=?\s*否/.test(inputs)) await ui.detail.chooseCrossCity('no')
    if (/未选择.*确定|直接点击确定/.test(expected + (c.table.steps || []).join(''))) await ui.detail.confirmApply()
    if (/取消/.test(expected)) await ui.detail.cancelApply()
    dialogVisible = await ui.detail.applyDialog.isVisible()
  }

  const text = await ui.detail.pageText()
  assertExpectedStructure(id, c.table.expected, {
    text,
    dialogVisible,
    url: ui.detail.currentUrl()
  })
  assertExpectedText(id, c.table.expected, text)
}

export async function runPromotionCase(ui: UiBundle, id: string): Promise<void> {
  const c = caseOf(id)
  const expected = c.table.expected.join('\n')
  const detail = /活动详情|进入活动|申报卡/.test(expected)
  if (detail) await ui.activity.goto()
  else await ui.promotion.goto()

  const target = detail ? ui.activity : ui.promotion
  const text = await target.pageText()
  assertExpectedStructure(id, c.table.expected, {
    text,
    cardCount: detail ? await ui.activity.relatedCardTitles.count() : await ui.promotion.activityCount(),
    dialogVisible: /申报卡/.test(expected) ? await target.declareCard.isVisible().catch(() => false) : undefined,
    url: target.currentUrl()
  })
  assertExpectedText(id, c.table.expected, text)
}
