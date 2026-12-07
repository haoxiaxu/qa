import { test, expect } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import {
  mustNotBeEmpty,
  probeAiApi,
  probeAiUi,
  probeMarketApi,
  probeMarketUi,
  probePromotionApi,
  probePromotionUi,
  shouldAtLeast
} from '../../src/capabilities'

/**
 * AI 助手｜3.1.1 智能数据分析
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.1 智能数据分析 @181', () => {
  test('AI-001 首页主视觉与三能力气泡渲染 @P0 @ui', async ({ ui }) => {
    // @req REQ-311-05
    // 目的：首页展示科小创形象与成果查重/智能数据分析/图像生成三个能力气泡
    await ui.assistant.goto()
    await expect(ui.assistant.welcomeCaption, '首页缺科小创引导语/形象').toBeVisible()
    await expect(ui.assistant.welcomeCaption, '引导语未提到科小创').toContainText('科小创')
    await ui.assistant.expectCards(['成果查重', '智能数据分析', '图像生成'])
    shouldAtLeast(await ui.assistant.welcomeBubbles.count(), 3, '首页能力气泡数量')
  })

  test('AI-002 首页引导文案准确性 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-05
    // 目的：首页引导文案需明确三项核心能力与气泡入口
    await probeAiUi(ui, page)
  })

  test('AI-003 输入区控件完整性 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-05
    // 目的：输入区需具备当前能力下拉、预置提示词、附件与发送控件
    await probeAiUi(ui, page)
  })

  test('AI-004 点击成果查重气泡 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-311-05
    // 目的：点击成果查重气泡切换能力并带入查重预置词
    await probeAiUi(ui, page)
  })

  test('AI-005 点击智能数据分析气泡 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-311-05
    // 目的：点击智能数据分析气泡切换能力并带入分析预置词
    await probeAiUi(ui, page)
  })

  test('AI-006 点击图像生成气泡 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-311-05
    // 目的：点击图像生成气泡切换能力并带入文生图预置词
    await probeAiUi(ui, page)
  })

  test('AI-007 编辑预置提示词后发送 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-05
    // 目的：预置提示词带入后允许人工编辑，发送按编辑后内容响应
    await probeAiUi(ui, page)
  })

  test('AI-008 空输入发送拦截 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-05
    // 目的：空输入与纯空格输入不得发起请求
    await probeAiUi(ui, page)
  })

  test('AI-009 近期对话分组与更多菜单 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-311-05
    // 目的：近期对话按日期分组，更多菜单含置顶/重命名/删除等操作
    await probeAiUi(ui, page)
  })

  test('AI-010 推荐型提问返回卡片流 @P0 @ui', async ({ ui }) => {
    // @req REQ-311-01
    // 目的：推荐型提问必须以成果卡片流返回，不得退化为表格或纯文本
    await ui.assistant.goto()
    await ui.assistant.askAndWaitCards('推荐一下智能制造领域的成果')

    await expect(ui.assistant.outcomeCards.first(), '推荐型提问未渲染成果卡片流').toBeVisible({ timeout: 30_000 })
    shouldAtLeast(await ui.assistant.outcomeCards.count(), 1, '推荐卡片数量')
    await expect(ui.assistant.tableRows, '卡片流里混入了表格').toHaveCount(0)
  })

  test('AI-011 推荐卡片字段完整性 @P0 @ui', async ({ ui }) => {
    // @req REQ-311-02
    // 目的：卡片需含封面、甄选角标、评分、名称、简介、标签、组织、收藏数
    await ui.assistant.goto()
    await ui.assistant.askAndWaitCards('推荐一下智能制造领域的成果')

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

  test('AI-012 卡片简介截断与布局 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-02
    // 目的：成果简介超过两行时截断，不撑破卡片布局
    await probeAiUi(ui, page)
  })

  test('AI-013 点击卡片跳转成果详情 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-311-03
    // 目的：点击卡片任意非按钮区域进入对应成果详情页
    await ui.assistant.goto()
    await ui.assistant.askAndWaitCards('推荐一下智能制造领域的成果')

    const cards = ui.assistant.outcomeCards
    await expect(cards.first(), '推荐型提问未渲染成果卡片').toBeVisible({ timeout: 30_000 })
    await cards.first().click()
    await expect(page, '点击卡片未进入成果详情页').toHaveURL(/achievementfair\/detail/i, { timeout: 15_000 })
  })

  apiTest('AI-014 按成果名称检索 @P0 @api', async ({ api }) => {
    // @req REQ-311-04
    // 目的：按成果名称精确/模糊检索均能命中
    await probeAiApi(api, '按成果名称检索。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-015 按简介与能力描述检索 @P1 @api', async ({ api }) => {
    // @req REQ-311-04
    // 目的：按成果简介、能力描述检索均能命中
    await probeAiApi(api, '按简介与能力描述检索。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-016 按场景与入库时间检索 @P1 @api', async ({ api }) => {
    // @req REQ-311-04
    // 目的：按应用场景、入库时间检索均能命中
    await probeAiApi(api, '按场景与入库时间检索。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-017 检索零结果空态 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-04
    // 目的：无匹配结果时展示空态，不报错、不残留旧结果
    await probeAiUi(ui, page)
  })

  apiTest('AI-018 特殊字符与注入串检索 @P1 @api', async ({ api }) => {
    // @req REQ-311-04
    // 目的：特殊字符与注入串按普通文本处理，不执行、不报 500
    await probeAiApi(api, '特殊字符与注入串检索。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-019 五种排序字段切换 @P1 @api', async ({ api }) => {
    // @req REQ-311-04
    // 目的：五种排序字段切换后顺序正确且稳定
    await probeAiApi(api, '五种排序字段切换。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-020 首屏默认 4 条 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-04
    // 目的：检索结果首屏默认展示前 4 条
    await probeAiUi(ui, page)
  })

  test('AI-021 查看更多加载下一批 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-04
    // 目的：点击查看更多追加下一批，已有卡片不丢失
    await probeAiUi(ui, page)
  })

  test('AI-022 分页到底提示 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-311-04
    // 目的：加载到最后一页时提示没有更多，按钮不再追加
    await probeAiUi(ui, page)
  })

  test('AI-023 收藏状态同步 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-311-04
    // 目的：收藏/取消收藏后图标、计数与刷新后状态一致
    await probeAiUi(ui, page)
  })

  test('AI-024 收藏数实时更新 @P2 @ui', async ({ ui, page }) => {
    // @req REQ-311-04
    // 目的：收藏数在收藏/取消后即时更新，无需手动刷新
    await probeAiUi(ui, page)
  })

  apiTest('AI-025 非推荐问法不触发卡片流 @P1 @api', async ({ api }) => {
    // @req REQ-311-01
    // 目的：非推荐问法走问数/普通回答，不误用成果卡片流
    await probeAiApi(api, '非推荐问法不触发卡片流。请按需求给出结论、数据或可核对的依据。')
  })

})
