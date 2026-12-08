import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { caseById } from '../../config/case-catalog.mjs'
import { runApiAssertion, runUiAssertion } from '../../src/capabilities'

/**
 * AI 助手｜3.1.1 智能数据分析
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号、标题与用例体**：
 * 要加/改用例请改清单，然后重新生成。断言的「验什么」写在清单的 assert 字段，
 * 「怎么找元素」写在 src/pages，解释器在 src/capabilities/oracles —— spec 只做转发。
 */

test.describe('AI 助手｜3.1.1 智能数据分析 @181', () => {
  test('AI-001 首页主视觉与三能力气泡渲染 @P0 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：首页展示科小创形象与成果查重/智能数据分析/图像生成三个能力气泡
    await runUiAssertion(ui, await caseById('AI-001'), testInfo)
  })

  test('AI-002 首页引导文案准确性 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：首页引导文案需明确三项核心能力与气泡入口
    await runUiAssertion(ui, await caseById('AI-002'), testInfo)
  })

  test('AI-003 输入区控件完整性 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：输入区需具备当前能力下拉、预置提示词、附件与发送控件
    await runUiAssertion(ui, await caseById('AI-003'), testInfo)
  })

  test('AI-004 点击成果查重气泡 @P0 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：点击成果查重气泡切换能力并带入查重预置词
    await runUiAssertion(ui, await caseById('AI-004'), testInfo)
  })

  test('AI-005 点击智能数据分析气泡 @P0 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：点击智能数据分析气泡切换能力并带入分析预置词
    await runUiAssertion(ui, await caseById('AI-005'), testInfo)
  })

  test('AI-006 点击图像生成气泡 @P0 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：点击图像生成气泡切换能力并带入文生图预置词
    await runUiAssertion(ui, await caseById('AI-006'), testInfo)
  })

  test('AI-007 预置提示词直接发送 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：预置提示词带入后直接发送，调起对应能力且回复顶栏可区分
    await runUiAssertion(ui, await caseById('AI-007'), testInfo)
  })

  test('AI-008 取消预置提示词 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：点击取消后清空预置提示词，输入框恢复为空且不误发送
    await runUiAssertion(ui, await caseById('AI-008'), testInfo)
  })

  test('AI-009 编辑预置提示词后发送 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：气泡带入的预置提示词允许用户编辑，发送后按修改后内容响应
    await runUiAssertion(ui, await caseById('AI-009'), testInfo)
  })

  test('AI-010 近期对话分组与更多菜单 @P2 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：近期对话按日期分组，更多菜单含置顶/重命名/删除等操作
    await runUiAssertion(ui, await caseById('AI-010'), testInfo)
  })

  test('AI-011 顶部资讯与已订阅报表入口 @P2 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-05
    // 目的：首页顶部展示资讯与【已订阅报表】入口
    await runUiAssertion(ui, await caseById('AI-011'), testInfo)
  })

  test('AI-012 推荐型提问返回卡片流 @P0 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-01
    // 目的：推荐型提问必须以成果卡片流返回，不得退化为表格或纯文本
    await runUiAssertion(ui, await caseById('AI-012'), testInfo)
  })

  test('AI-013 推荐卡片字段完整性 @P0 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-02
    // 目的：卡片需含封面、甄选角标、评分、名称、简介、标签、组织、收藏数
    await runUiAssertion(ui, await caseById('AI-013'), testInfo)
  })

  test('AI-014 卡片简介截断与布局 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-02
    // 目的：成果简介超过两行时截断，不撑破卡片布局
    await runUiAssertion(ui, await caseById('AI-014'), testInfo)
  })

  test('AI-015 点击卡片跳转成果详情 @P0 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-03
    // 目的：点击卡片任意非按钮区域进入对应成果详情页
    await runUiAssertion(ui, await caseById('AI-015'), testInfo)
  })

  apiTest('AI-016 按成果名称检索 @P0 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：按成果名称精确/模糊检索均能命中
    await runApiAssertion(api, await caseById('AI-016'), testInfo)
  })

  apiTest('AI-017 特殊字符与注入串检索 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：特殊字符与注入串按普通文本处理，不执行、不报 500
    await runApiAssertion(api, await caseById('AI-017'), testInfo)
  })

  apiTest('AI-018 按成果简介检索 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：按简介模糊/精确检索能命中简介字段包含关键词的成果
    await runApiAssertion(api, await caseById('AI-018'), testInfo)
  })

  apiTest('AI-019 排序字段切换 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：各排序档位切换后顺序正确且稳定，非法档位被拒绝
    await runApiAssertion(api, await caseById('AI-019'), testInfo)
  })

  test('AI-020 首屏默认 4 条 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：检索结果首屏默认展示前 4 条
    await runUiAssertion(ui, await caseById('AI-020'), testInfo)
  })

  test('AI-021 查看更多加载下一批 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：点击查看更多追加下一批，已有卡片不丢失
    await runUiAssertion(ui, await caseById('AI-021'), testInfo)
  })

  apiTest('AI-022 按能力描述检索 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：按能力描述模糊/精确检索能命中能力字段包含关键词的成果
    await runApiAssertion(api, await caseById('AI-022'), testInfo)
  })

  test('AI-023 收藏状态同步 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：收藏/取消收藏后图标、计数与刷新后状态一致
    await runUiAssertion(ui, await caseById('AI-023'), testInfo)
  })

  test('AI-024 取消收藏状态同步 @P2 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：点击取消收藏后图标恢复空心，计数减一，刷新后保持未收藏
    await runUiAssertion(ui, await caseById('AI-024'), testInfo)
  })

  apiTest('AI-025 按应用场景检索 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：按应用场景模糊/精确检索能命中场景字段包含关键词的成果
    await runApiAssertion(api, await caseById('AI-025'), testInfo)
  })

  apiTest('AI-026 按入库时间检索 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：按入库时间范围检索，结果入库时间均落在范围内
    await runApiAssertion(api, await caseById('AI-026'), testInfo)
  })

  test('AI-027 检索零结果空态 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：无匹配结果时展示空态，不报错、不残留旧结果
    await runUiAssertion(ui, await caseById('AI-027'), testInfo)
  })

  test('AI-028 收藏数实时更新 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：收藏/取消收藏后卡片收藏数立即更新，无需手动刷新
    await runUiAssertion(ui, await caseById('AI-028'), testInfo)
  })

  apiTest('AI-029 按匹配度排序 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：切换按匹配度排序后，匹配度高的成果排在前面
    await runApiAssertion(api, await caseById('AI-029'), testInfo)
  })

  apiTest('AI-030 按相关度排序 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：切换按相关度排序后，相关度高的成果排在前面
    await runApiAssertion(api, await caseById('AI-030'), testInfo)
  })

  apiTest('AI-031 按评分排序 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：切换按评分排序后，结果按评分档位对应的字段有序
    await runApiAssertion(api, await caseById('AI-031'), testInfo)
  })

  apiTest('AI-032 按收藏数排序 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：收藏数排序档位可用时顺序正确；未开放时接口必须显式拒绝
    await runApiAssertion(api, await caseById('AI-032'), testInfo)
  })

  apiTest('AI-033 按上架时间排序 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-311-04
    // 目的：上架时间排序档位可用时顺序正确；未开放时接口必须显式拒绝
    await runApiAssertion(api, await caseById('AI-033'), testInfo)
  })

  test('AI-034 非推荐问法不触发卡片流 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-311-01
    // 目的：非推荐问法走问数/普通回答，不误用成果卡片流
    await runUiAssertion(ui, await caseById('AI-034'), testInfo)
  })

})
