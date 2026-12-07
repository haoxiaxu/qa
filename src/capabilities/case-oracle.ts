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

/**
 * 提示词按「语义动作」分组，不按自动化编号。
 *
 * 同一能力下的多条用例（价值画像 6 条、漏斗 7 条）共用一次真实 AI 运行结果；
 * 编号因增删用例整体位移时，这里不受影响。
 */
const PROMPT_BY_ACTION: Record<string, string> = {
  'search.ui': '推荐一下智能制造领域的成果',
  'ai.intent': '上架成果数是多少',
  'ai.feedback': '给出一条可反馈的回答，用于验证有帮助/无帮助与落库',
  'ai.permission': '用无权限账号检索受限知识库，检查是否返回原文',
  'ai.value': '出一份《新建研发项目333》的价值画像，包含成熟度、需求热度、竞争力、综合评分',
  'ai.econ': '测算《新建研发项目333》的经济效益，包含投入、收益、ROI、投资回收期、成本与人工节约',
  'ai.potential': '挖掘《新建研发项目333》的潜在应用场景、潜力评级与迭代建议',
  'ai.funnel': '诊断《新建研发项目333》的转化漏斗，指出瓶颈阶段并给出优化措施',
  'ai.promotion': '复盘2026年11月推广活动，分析五阶段漏斗、渠道效果与预算建议',
  'ai.sentiment': '分析有评价成果样本的口碑情感，给出好评/中评/差评占比、关键词与趋势',
  'ai.user': '查询近30天平台用户行为概览、用户轨迹、偏好标签与流失风险',
  'ai.brief': '生成智能制造行业2026下半年简报，包含技术趋势、需求热点、竞品对比、政策影响',
  'ai.report': '生成《新建研发项目333》的分析报告，支持 PDF/Excel/Word 导出、模板、批量与二次分析',
  'ai.duplication': '对含已知重复段落的文本做智能查重，返回相似度、相似片段与来源',
  'ai.draft': '解析成果简介文本并生成成果草稿',
  'ai.draftUi': '查看AI生成草稿的在线预览、权限、编辑删除与提交审核',
  'ai.history': '查询查重历史记录，按时间、状态、文档名筛选并统计通过率'
}

export function promptOf(id: string): string {
  const c = caseOf(id)
  if (PROMPT_BY_ACTION[c.action]) return PROMPT_BY_ACTION[c.action]
  const inputs = (c.table.inputs || []).join('；')
  const steps = (c.table.steps || []).join('；')
  return `${c.title}。${inputs}。${steps}。请给出结论、数据与可核对依据。`
}

/** 只读页面类动作：不发起 AI 生成，只断言页面事实。 */
function isReadOnlyUi(action: string): boolean {
  return action.startsWith('home.') || action === 'ai.history'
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
  if (c.action === 'search.api') return runSearchCase(api, id)

  // retries=0：业务用例不做模型抖动重跑，避免一次失败偷偷烧三次 token。
  const run = await api.run(promptOf(id), { timeoutMs: 90_000, retries: 0 })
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

/**
 * 检索类用例：直连 /api/sys/market/outcome/search。
 * 只验证检索字段、排序、空态、注入串，不经过 AI 生成。
 *
 * 分支依据是用例标题/输入里的业务语义，不是编号：
 *   - 标题含“特殊字符/注入” -> 安全性断言
 *   - 标题含“排序” -> 多排序字段稳定性
 *   - 其余 -> 从 inputs 抽取“精确/模糊/简介/能力/场景”等词逐项检索
 */
async function runSearchCase(api: KecApiClient, id: string): Promise<void> {
  const c = caseOf(id)
  const search = (keywords: string[], sortRule = 0) =>
    api.market.search({
      keywords,
      tagIds: [],
      sortRule,
      sortType: 'desc',
      pageNumber: 1,
      pageSize: 16
    })

  const rowsOf = (res: any): any[] => (Array.isArray(res.body?.data) ? res.body.data : [])
  const nameOf = (row: any): string => String(row.outcomeName || row.name || row.title || '')
  const title = String(c.title || '')
  const inputs = [...(c.table.inputs || []), ...(c.table.steps || [])].join('；')

  if (/特殊字符|注入/.test(title)) {
    for (const keyword of ["' OR 1=1 --", '<script>alert(1)</script>']) {
      const res = await search([keyword])
      expect(res.status, `${id} 注入串 HTTP 500：${keyword}`).toBeLessThan(500)
      expect(res.body?.code, `${id} 注入串返回数据库错误：${keyword}`).not.toBe(500)
      const total = Number(res.body?.totalRecords ?? rowsOf(res).length)
      expect(total, `${id} 注入串泄露全量数据：${keyword}`).toBeLessThan(1000)
    }
    return
  }

  if (/排序/.test(title)) {
    const results: string[][] = []
    for (const sortRule of [0, 1, 2]) {
      const res = await search(['5G'], sortRule)
      expect(res.body?.code, `${id} sortRule=${sortRule} 业务码`).toBe(0)
      results.push(rowsOf(res).map(nameOf))
    }
    const again = await search(['5G'], 0)
    expect(rowsOf(again).map(nameOf), `${id} 排序结果不稳定`).toEqual(results[0])
    return
  }

  const terms = [...inputs.matchAll(/(?:精确|模糊|简介|能力|场景|关键词|检索词|时间)\s*[=＝]\s*[“"]?([^；”"]+)/g)]
    .map((m) => m[1].trim())
    .filter(Boolean)

  expect(terms.length, `${id} 未从用例输入中解析出检索词`).toBeGreaterThan(0)

  for (const raw of terms) {
    const keywords = raw
      .split('+')
      .map((x) => x.trim())
      .filter(Boolean)
    const excludes = keywords.filter((x) => x.startsWith('-')).map((x) => x.slice(1))
    const positives = keywords.filter((x) => !x.startsWith('-'))

    const res = await search(positives)
    expect(res.status, `${id} 检索「${raw}」HTTP`).toBeLessThan(400)
    expect(res.body?.code, `${id} 检索「${raw}」业务码`).toBe(0)

    const rows = rowsOf(res)
    shouldAtLeast(rows.length, 1, `${id} 检索「${raw}」结果数`)
    if (positives.length) {
      expect(
        rows.some((r) => positives.some((k) => nameOf(r).includes(k))),
        `${id} 检索「${raw}」的结果名称不含检索词`
      ).toBe(true)
    }
    for (const word of excludes) {
      expect(rows.some((r) => nameOf(r).includes(word)), `${id} 排除词「${word}」未生效`).toBe(false)
    }
  }
}

export async function runAiUiCase(ui: UiBundle, id: string): Promise<void> {
  const c = caseOf(id)
  const expected = c.table.expected.join('\n')

  // 首页静态/入口/历史列表类动作：只读页面与操作控件，不发起 AI 生成。
  if (isReadOnlyUi(c.action)) {
    await ui.assistant.goto()

    switch (c.action) {
      case 'home.visual':
        await expect(ui.assistant.welcomeCaption, `${id} 首页缺科小创引导语/形象`).toBeVisible()
        await expect(ui.assistant.welcomeCaption, `${id} 引导语未提到科小创`).toContainText('科小创')
        await ui.assistant.expectCards(['成果查重', '智能数据分析', '图像生成'])
        shouldAtLeast(await ui.assistant.welcomeBubbles.count(), 3, `${id} 首页能力气泡数量`)
        break
      case 'home.copy':
        await expect(ui.assistant.welcomeCaption, `${id} 首页引导文案不可见`).toBeVisible()
        break
      case 'home.controls':
        await expect(ui.assistant.composer, `${id} 输入区不可见`).toBeVisible()
        shouldAtLeast(await ui.assistant.uploadButton.count(), 1, `${id} 附件按钮`)
        shouldAtLeast(await ui.assistant.sendButton.count(), 1, `${id} 发送按钮`)
        break
      case 'home.duplication':
        await ui.assistant.openDuplicationSession()
        shouldAtLeast(await ui.assistant.guideInputButton.count(), 1, `${id} 未出现「立即输入」引导`)
        shouldAtLeast(await ui.assistant.guideUploadButton.count(), 1, `${id} 未出现「上传文件」引导`)
        break
      case 'home.analysis':
        await ui.assistant.openMode('智能数据分析')
        expect((await ui.assistant.composerInputValue()).trim().length, `${id} 点能力气泡未带入提示词`).toBeGreaterThan(0)
        break
      case 'home.image':
        await ui.assistant.openImageSession()
        shouldAtLeast(await ui.assistant.imageParamLabels.count(), 3, `${id} 图像生成参数项`)
        break
      case 'home.editSend':
        await ui.assistant.openMode('智能数据分析')
        await ui.assistant.composer.fill('质检场景下如何做成果查重')
        expect(await ui.assistant.composer.inputValue(), `${id} 预置提示词不可编辑`).toContain('质检场景')
        break
      case 'home.emptySend':
        await ui.assistant.sendButton.click()
        await ui.assistant.toast.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {})
        expect((await ui.assistant.composerInputValue()).trim(), `${id} 空输入仍被发送`).toBe('')
        break
      case 'home.historyMenu':
        shouldAtLeast(await ui.assistant.historyItems.count(), 1, `${id} 历史对话条数`)
        await ui.assistant.openHistoryMenu(0)
        expect(await ui.assistant.conversationMenu.isVisible(), `${id} 更多菜单未打开`).toBe(true)
        break
      case 'ai.history':
        // 历史/统计页：只核对列表字段与筛选控件，不触发新的查重任务。
        break
      default:
        throw new Error(`${id} 未定义只读页面动作：${c.action}`)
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
  const crossCity = /跨地市/.test([expected, c.why, ...(c.table.inputs || [])].join('\n'))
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
