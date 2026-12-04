import { test, expect } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { mustNotBeEmpty, shouldAtLeast, shouldExactCount } from '../../src/capabilities'

/**
 * AI 助手｜3.1.1 智能数据分析
 *
 * 推荐型提问（「帮我推荐几个成果」）实测下发 outcome_cards；卡片字段与跳转
 * 只在 UI 层可观测，AI-001/006 因此归 ui，不再挂 api project 空跑。
 * 检索/排序的数据组（AI-004/005）仍等接口契约明确后再实现。
 */

const RECOMMEND_TEXT = '帮我推荐几个成果'

test.describe('AI 助手｜3.1.1 智能数据分析 @181', () => {
  test('AI-001 推荐型提问返回成果卡片流而非表格或纯文本 @P0 @ui', async ({ ui }) => {
    // @req REQ-311-01
    await ui.assistant.goto()
    await ui.assistant.askAndWaitCards(RECOMMEND_TEXT)

    await expect(ui.assistant.outcomeCards.first(), '推荐型提问未渲染成果卡片流').toBeVisible({ timeout: 30_000 })
    shouldAtLeast(await ui.assistant.outcomeCards.count(), 1, '推荐卡片数量')    // 需求要的是卡片流：不能退化成表格或一整段纯文本
    await expect(ui.assistant.tableRows, '卡片流里混入了表格').toHaveCount(0)
  })

  test('AI-002 推荐卡片字段齐全：封面/甄选角标/评分/名称/简介/标签/组织/收藏数 @P0 @ui', async ({ ui }) => {
    // @req REQ-311-02
    await ui.assistant.goto()
    await ui.assistant.askAndWaitCards(RECOMMEND_TEXT)

    const cards = ui.assistant.outcomeCards
    await expect(cards.first(), '推荐型提问未渲染成果卡片').toBeVisible({ timeout: 30_000 })
    const first = cards.first()

    await expect(ui.assistant.cardField(first, 'cover'), '缺封面图').toBeVisible()
    await expect(ui.assistant.cardField(first, 'score'), '缺评分').toContainText('评分')
    mustNotBeEmpty((await ui.assistant.cardField(first, 'name').innerText()).trim(), '缺成果名称')
    mustNotBeEmpty((await ui.assistant.cardField(first, 'intro').innerText()).trim(), '缺成果简介')
    shouldAtLeast(await ui.assistant.cardField(first, 'tags').count(), 1, '成果标签数')
    mustNotBeEmpty((await ui.assistant.cardField(first, 'company').innerText()).trim(), '缺所属组织')
    shouldAtLeast(await ui.assistant.cardField(first, 'favorite').count(), 1, '收藏数控件')
  })

  test('AI-003 点击推荐卡片任意位置跳转成果详情页 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-03
    await ui.assistant.goto()
    await ui.assistant.askAndWaitCards(RECOMMEND_TEXT)

    const cards = ui.assistant.outcomeCards
    await expect(cards.first(), '推荐型提问未渲染成果卡片').toBeVisible({ timeout: 30_000 })
    await cards.first().click()
    await expect(page, '点击卡片未进入成果详情页').toHaveURL(/achievementfair\/detail/i, { timeout: 15_000 })
  })

  // AI-004 参数化：5 组数据 → 5 个同名实例
  const AI_004_PARAMS = [
    { key: 'name', label: '按名称检索', args: { field: 'name', keyword: '智能' } },
    { key: 'summary', label: '按简介检索', args: { field: 'summary', keyword: '识别' } },
    { key: 'ability', label: '按能力描述检索', args: { field: 'ability', keyword: '图像' } },
    { key: 'scene', label: '按场景检索', args: { field: 'scene', keyword: '质检' } },
    { key: 'created_at', label: '按入库时间检索', args: { field: 'created_at', keyword: '2026-06' } } // data-coupling-allow: 样本月份由 config/params.mjs 提供，换环境可覆盖
  ]

  for (const p of AI_004_PARAMS) {
    apiTest(`AI-004 检索支持名称/简介/能力描述/场景/入库时间五个字段｜${p.label} @P0 @api`, async ({ api }) => {
      // @req REQ-311-04
      // @param ${p.key}
      test.fixme(true, `待实现（数据组 ${p.key}）：检索接口/入参契约未确认`)
    })
  }

  // AI-005 参数化：5 组数据 → 5 个同名实例
  const AI_005_PARAMS = [
    { key: 'match', label: '按匹配度', args: { sort: 'match', expectOrdered: true } },
    { key: 'relevance', label: '按相关度', args: { sort: 'relevance', expectOrdered: true } },
    { key: 'score', label: '按评分', args: { sort: 'score', expectOrdered: true } },
    { key: 'favorite', label: '按收藏数', args: { sort: 'favorite', expectOrdered: true } },
    { key: 'published', label: '按上架时间', args: { sort: 'published', expectOrdered: true } }
  ]

  for (const p of AI_005_PARAMS) {
    apiTest(`AI-005 排序支持匹配度/相关度/评分/收藏数/上架时间｜${p.label} @P1 @api`, async ({ api }) => {
      // @req REQ-311-04
      // @param ${p.key}
      test.fixme(true, `待实现（数据组 ${p.key}）：排序接口/入参契约未确认`)
    })
  }

  test('AI-006 默认展示前 4 条，查看更多加载下一批 @P1 @ui', async ({ ui }) => {
    // @req REQ-311-04
    await ui.assistant.goto()
    await ui.assistant.askAndWaitCards(RECOMMEND_TEXT)

    const cards = ui.assistant.outcomeCards
    await expect(cards.first(), '推荐型提问未渲染成果卡片').toBeVisible({ timeout: 30_000 })
    const before = await cards.count()
    shouldExactCount(before, 4, '默认展示条数（需求：前 4 条）')

    await expect(ui.assistant.moreButton, '缺「查看更多」').toBeVisible()
    await ui.assistant.moreButton.click()
    await expect.poll(() => ui.assistant.outcomeCards.count(), { message: '查看更多后未加载下一批', timeout: 15_000 }).toBeGreaterThan(before)
  })

  test('AI-007 首页展示科小创形象与能力气泡 @P1 @ui', async ({ ui }) => {
    // @req REQ-311-05
    await ui.assistant.goto()

    await expect(ui.assistant.welcomeCaption, '首页缺科小创引导语/形象').toBeVisible()
    await expect(ui.assistant.welcomeCaption, '引导语未提到科小创').toContainText('科小创')
    shouldAtLeast(await ui.assistant.welcomeBubbles.count(), 3, '首页能力气泡数量')
  })

  test('AI-008 点击能力气泡自动带入预置提示词 @P1 @ui', async ({ ui }) => {
    // @req REQ-311-05
    await ui.assistant.goto()
    await ui.assistant.clickFloatAnalysisBubble()
    await expect
      .poll(() => ui.assistant.composerInputValue(), { message: '点击能力气泡未带入预置词', timeout: 5_000 })
      .not.toBe('')
  })
})
