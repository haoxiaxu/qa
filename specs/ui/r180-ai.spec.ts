import { test, expect, type Page } from '@playwright/test'
import { useLoggedInPage } from '../../src/fixtures/session'
import { blocked } from '../../src/fixtures/status'
import { AiAssistantPage } from '../../src/pages'
import { shot, saveBody } from './evidence'

/**
 * 1.8.0 需求文档 · AI 助手界面层（B 层）用例 @r180
 *
 * 断言口径来自 `需求正文-1.8.0.txt` 3.1.1 节原文（L18–L49），不引用任何 1.8.1 观测值当期望。
 * 环境说明：唯一可用环境 8861 为 1.8.1 形态（analytics 接口 200、capabilities 三张），
 * 因此「1.8.0 需求未落地」与「1.8.1 回归缺陷」在 UI 层无法区分，统一按 GAP-R180 缺口台账登记，
 * 用 `test.fail` 表达：断言写满不弱化，实现补齐后自动转为绿并通过告警提醒复核。
 *
 * 定位依据（2026-11-30 实跑采集，docs/probe-r180-ui*.json）：
 *   - 首页三能力卡：.welcome__bubble.is-float-check / is-float-analysis / is-float-image
 *   - 引导语：.welcome__caption（WelcomeArea.vue 硬编码）
 *   - 结果区：.query-result / .capability-source__label / .query-selector-row .tab-btn ×4
 *   - 数字卡：.comparison-card → .metric-num / .badge-pill
 *   - 明细表：点「表格」tab 后 .el-table__row 可见（20 行），无分页、无导出按钮
 *   - 排名：.rank-list-row .row-value 点击后不追加消息
 */

const QUERY_TEXT = '2026年11月省公司上架了多少成果'
/**
 * 推荐型提问。原用「推荐智慧城市场景的成果」，实测库里无匹配成果、只回表格，
 * 会把「无数据」误判成「无卡片流」。改用泛推荐问法：实测下发 outcome_cards（10 张，字段齐全）。
 * 依据 docs/probe-outcome-cards.json（2026-11-30）。
 */
const RECOMMEND_TEXT = '帮我推荐几个成果'
/** 会话内成果卡片项（OutcomeCardsBlock 的 grid 里套 PromptCardItem） */
const CARD_ITEM = '.outcome-cards__grid .achivement-fair-list-item'
/** 需求 L44 首页引导语逐字文本 */
const CAPTION_REQUIRED = '我是科小创，已支持成果查重、智能数据分析、文生图等能力，点击下方卡片直接体验，或直接描述您的需求'
/** 需求 L27 能力标签逐字文本 */
const SOURCE_LABEL_REQUIRED = '📊 智能数据查询结果'

/** 发一条查询并等到结果区渲染；超时抛明确错误，避免把「AI 未返回」误判成「元素缺失」 */
async function askAndWait(page: Page, text: string) {
  const ai = new AiAssistantPage(page)
  if (!/aiassitant/i.test(page.url())) await ai.goto()
  // placeholder 会随当前能力变化（点能力卡后仍保留，但不保证），统一用 textarea 定位
  await page.locator('textarea').first().fill(text)
  await page.locator('.entry-composer__send').click()
  await expect(page.locator('.query-result').first(), `提问「${text}」后 90s 内未渲染结果区`).toBeVisible({
    timeout: 90_000
  })
  await page.waitForTimeout(600)
}

test.beforeEach(useLoggedInPage())

test.describe('AI助手 界面层 @r180 @r180ui', () => {
  test('AIA-B01 双查询模式入口（固定指标 / 自由提问）@P1', async ({ page }) => {
    blocked.knownDefect('AIA-B01', 'GAP-R180-12：需求 L18 要求输入框上方两个查询模式 tab，实现只有单一输入框', '2027-01-31')
    const ai = new AiAssistantPage(page)
    await ai.goto()

    const modeTabs = page.locator('.assistant-entry__slot [role="tab"], .entry-composer [role="tab"]')
    expect(await modeTabs.count(), '输入框上方未见查询模式切换 tab（固定指标 / 自由提问）').toBeGreaterThanOrEqual(2)
    await expect(modeTabs.filter({ hasText: '固定指标' })).toBeVisible()
    await expect(modeTabs.filter({ hasText: '自由提问' })).toBeVisible()
  })

  test('AIA-B02 固定指标表单：指标下拉 / 周期 / 查询时间 / 查询数据 @P0', async ({ page }) => {
    blocked.knownDefect('AIA-B02', 'GAP-R180-12：需求 L20 的固定指标表单在 UI 上不存在，指标与周期只能靠自然语言或接口参数', '2027-01-31')
    const ai = new AiAssistantPage(page)
    await ai.goto()

    // 需求四项控件：指标下拉、周期（月/季/年）、查询时间、【查询数据】
    expect(await page.locator('[data-testid="metric-select"], [class*="metric-form"] .el-select, [class*="fixed-metric"] .el-select').count(), '固定指标表单缺指标下拉').toBeGreaterThan(0)
    expect(await page.getByRole('button', { name: /查询数据/ }).count(), '固定指标表单缺【查询数据】按钮').toBeGreaterThan(0)
  })

  test('AIA-B03 数字卡：主指标值 + 同比 + 环比 @P0', async ({ page }) => {
    blocked.knownDefect('AIA-B03', 'GAP-R180-02：数字卡只有当月值（.metric-num）与上月切换（.badge-pill），无同比/环比字段', '2027-01-31')
    await askAndWait(page, QUERY_TEXT)
    await shot(page, 'AIA-B03', 1, '数字卡')

    const card = page.locator('.comparison-card').first()
    await expect(card, '结果区未渲染数字卡').toBeVisible()
    expect((await card.locator('.metric-num').count()), '数字卡缺主指标值').toBeGreaterThan(0)
    await expect(card, '数字卡缺同比').toContainText(/同比/)
    await expect(card, '数字卡缺环比').toContainText(/环比/)
  })

  test('AIA-B04 趋势图：折线/柱状随指标适配 @P1', async ({ page }) => {
    await askAndWait(page, QUERY_TEXT)

    const tabs = page.locator('.query-selector-row .tab-btn')
    expect(await tabs.count(), '结果区缺图表类型切换').toBeGreaterThanOrEqual(2)
    await expect(tabs.filter({ hasText: '柱状图' })).toBeVisible()
    await expect(tabs.filter({ hasText: '折线图' })).toBeVisible()

    await tabs.filter({ hasText: '折线图' }).first().click({ force: true })
    await page.waitForTimeout(800)
    expect(await page.locator('.chart-container canvas').count(), '切到折线图后未渲染图表画布').toBeGreaterThan(0)
    await shot(page, 'AIA-B04', 1, '折线图视图')
  })

  test('AIA-B05 明细表：表体可见 / 分页 / 导出 @P0', async ({ page }) => {
    blocked.knownDefect('AIA-B05', 'GAP-R180-06（修正）：表体 20 行实测可见，但无分页控件、无导出按钮，需求 L24 的分页与导出未实现', '2027-01-31')
    await askAndWait(page, QUERY_TEXT)

    await page.locator('.query-selector-row .tab-btn').filter({ hasText: '表格' }).first().click({ force: true })
    await page.waitForTimeout(1000)

    const rows = page.locator('.el-table__row')
    expect(await rows.count(), '表格视图无数据行').toBeGreaterThan(0)
    expect(await rows.first().isVisible(), '首行不可见（表体被隐藏）').toBe(true)

    expect(await page.locator('.el-pagination').count(), '明细表缺分页控件').toBeGreaterThan(0)
    expect(await page.getByRole('button', { name: /导出/ }).count(), '明细表缺导出按钮').toBeGreaterThan(0)
    await shot(page, 'AIA-B05', 1, '明细表')
  })

  test('AIA-B06 追问建议：结果下方按钮可点击带入下一轮 @P1', async ({ page }) => {
    blocked.knownDefect('AIA-B06', 'GAP-R180-03：fixed_metric 结果块不下发 suggestions，UI 无追问建议按钮', '2027-01-31')
    await askAndWait(page, QUERY_TEXT)

    const suggestions = page.locator('[class*="suggest"]')
    expect(await suggestions.count(), '结果下方未渲染追问建议').toBeGreaterThan(0)
    await expect(suggestions.first()).toBeVisible()
  })

  test('AIA-B07 Markdown 渲染：无裸露标记 @P1', async ({ page }) => {
    await askAndWait(page, QUERY_TEXT)

    const answerText = await page.locator('.assistant-message').last().innerText()
    expect(answerText, '回复正文出现裸露的 Markdown 加粗标记 **').not.toMatch(/\*\*/)
    expect(answerText, '回复正文出现裸露的 Markdown 表格分隔符 |---').not.toMatch(/\|\s*-{3,}/)
    await saveBody(page, 'AIA-B07', '回复正文')
  })

  test('AIA-B08 能力标签文案 @P1', async ({ page }) => {
    blocked.knownDefect('AIA-B08', 'GAP-R180-07：能力标签取能力卡 title，实测「智能数据分析」，需求 L27 要求「📊 智能数据查询结果」', '2027-01-31')
    await askAndWait(page, QUERY_TEXT)

    const label = page.locator('.capability-source__label').first()
    await expect(label, '结果头缺能力标签').toBeVisible()
    await expect(label, '能力标签文案与需求 L27 不一致').toHaveText(SOURCE_LABEL_REQUIRED)
  })

  test('AIA-B09 组织排名下钻 @P1', async ({ page }) => {
    blocked.knownDefect('AIA-B09', 'GAP-R180-11：点击排名里的组织数值不追加明细消息，需求 L35–L37 的对话内下钻未实现', '2027-01-31')
    await askAndWait(page, QUERY_TEXT)

    const msgBefore = await page.locator('.message.assistant').count()
    await expect(page.locator('.rank-list-row').first(), '结果区未渲染组织排名').toBeVisible()
    await page.locator('.rank-list-row .row-value').first().click({ force: true })
    await page.waitForTimeout(8_000)

    expect(await page.locator('.message.assistant').count(), '下钻后未追加明细消息').toBeGreaterThan(msgBefore)
  })

  test('AIA-B10 推荐卡片字段：封面/名称/简介/标签/组织/收藏数 @P0', async ({ page }) => {
    await askAndWait(page, RECOMMEND_TEXT)

    const cards = page.locator(CARD_ITEM)
    await expect(cards.first(), '推荐型提问未渲染成果卡片（outcome_cards）').toBeVisible({ timeout: 30_000 })
    expect(await cards.count(), '卡片数量为 0').toBeGreaterThan(0)

    const first = cards.first()
    await expect(first.locator('.achivement-fair-list-item-img'), '缺封面图').toBeVisible()
    await expect(first.locator('.scoreclass'), '缺评分（L40 要求封面带甄选角标与评分）').toContainText('评分')
    expect(await first.locator('.showcase-info h3 span').innerText(), '缺成果名称').not.toBe('')
    expect(await first.locator('.showcase-info p span').innerText(), '缺成果简介').not.toBe('')
    expect(await first.locator('.card-tags .tag-item').count(), '缺成果标签').toBeGreaterThan(0)
    expect(await first.locator('.company').innerText(), '缺所属组织').not.toBe('')
    expect(await first.locator('.titlenumber').count(), '缺收藏数').toBeGreaterThan(0)
  })

  test('AIA-B11 卡片点击进入成果详情 @P1', async ({ page }) => {
    await askAndWait(page, RECOMMEND_TEXT)

    const cards = page.locator(CARD_ITEM)
    await expect(cards.first(), '未渲染成果卡片').toBeVisible({ timeout: 30_000 })
    await cards.first().click()
    await expect(page, '点击卡片未进入成果详情页').toHaveURL(/achievementfair\/detail/i, { timeout: 15_000 })
  })

  test('AIA-B12 卡片排序与分页：默认 4 条 / 查看更多 @P2', async ({ page }) => {
    blocked.knownDefect('AIA-B12', 'GAP-R180-08：需求 L42 要求默认展示前 4 条，实现 PAGE_UNIT=3 默认只展示 3 条；排序仅支持在对话里说「按评分排序」，无显式排序控件', '2027-01-31')
    await askAndWait(page, RECOMMEND_TEXT)

    const cards = page.locator(CARD_ITEM)
    await expect(cards.first(), '未渲染成果卡片').toBeVisible({ timeout: 30_000 })
    expect(await cards.count(), '卡片默认条数与需求（4 条）不一致').toBe(4)
    await expect(page.getByRole('button', { name: /查看更多/ }), '缺「查看更多」').toBeVisible()
  })

  test('AIA-B13 首页引导语逐字一致 @P2', async ({ page }) => {
    blocked.knownDefect('AIA-B13', 'GAP-R180-09：WelcomeArea.vue 硬编码旧文案（「支持…三项核心能力，点击气泡直接体验」），与需求 L44 不符', '2027-01-31')
    const ai = new AiAssistantPage(page)
    await ai.goto()

    const caption = page.locator('.welcome__caption')
    await expect(caption, '首页缺引导语').toBeVisible()
    await expect(caption, '引导语文案与需求 L44 不一致').toHaveText(CAPTION_REQUIRED)
  })

  test('AIA-B14 能力卡：顺序 / 常用标记 / 点击带入预置词 @P2', async ({ page }) => {
    blocked.knownDefect('AIA-B14', 'GAP-R180-13：首页三张能力卡无「常用」徽标（仅会话内 CapabilityCards 有），点击带入预置词已实测成立', '2027-01-31')
    const ai = new AiAssistantPage(page)
    await ai.goto()

    const bubbles = page.locator('.welcome__bubble')
    expect(await bubbles.count(), '首页能力卡数量与需求（三项能力）不一致').toBe(3)
    expect(await page.locator('.welcome__bubble').filter({ hasText: '常用' }).count(), '首页能力卡缺「常用」标记').toBeGreaterThan(0)

    await page.locator('.welcome__bubble.is-float-analysis').first().click({ force: true })
    await page.waitForTimeout(1_000)
    expect(await page.locator('textarea').first().inputValue(), '点击能力卡未带入预置词').not.toBe('')
  })

  test('AIA-B15 用户消息悬停显示日期与操作 @P2', async ({ page }) => {
    await askAndWait(page, QUERY_TEXT)

    const userMsg = page.locator('.message.user').first()
    await userMsg.scrollIntoViewIfNeeded().catch(() => {})
    // 悬停目标取气泡本体：hover 整条消息会落在空白区，导致操作区仍隐藏
    await userMsg.locator('.user-message__bubble').hover({ force: true, timeout: 10_000 }).catch(() => {})
    await page.waitForTimeout(800)

    const actions = page.locator('.user-message__actions').first()
    await expect(actions, '悬停后未出现消息操作区').toBeVisible({ timeout: 10_000 })
    expect(await page.locator('.user-message__btn').count(), '消息操作按钮数量与需求（编辑 + 复制）不符').toBeGreaterThanOrEqual(2)
    test.info().annotations.push({
      type: '观察项',
      description: '两个操作按钮为纯图标（无 aria-label / title），语义无法从 DOM 区分「编辑」「复制」，悬浮 tooltip 也未渲染'
    })
    await shot(page, 'AIA-B15', 1, '消息操作')
  })

  test('AIA-B16 能力标签随能力展示 @P2', async ({ page }) => {
    await askAndWait(page, QUERY_TEXT)

    await expect(page.locator('.capability-source__label').last(), '使用能力后未显示能力标签').toBeVisible()
    test.info().annotations.push({
      type: '偏差登记',
      description: '需求 L48 描述为「底部能力标签条」，实测标签渲染在回复头部（.query-result__head），能力选择器在输入框上方；位置与需求不一致，本条只校验「标签随能力出现」'
    })
  })

  test('AIA-B17 对话摘要抽屉：产物/资源与技能用量 @P2', async ({ page }) => {
    blocked.knownDefect('AIA-B17', 'GAP-R180-10：前端无对话摘要抽屉组件，需求 L49 未实现', '2027-01-31')
    await askAndWait(page, QUERY_TEXT)

    expect(await page.locator('[class*="summary-drawer"], [class*="conversation-summary"]').count(), '无对话摘要抽屉入口').toBeGreaterThan(0)
  })
})
