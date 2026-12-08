import { test } from '../../src/fixtures/ui'
import { caseById } from '../../config/case-catalog.mjs'
import { runUiAssertion } from '../../src/capabilities'

/**
 * 成果推广｜out-of-scope out-of-scope
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号、标题与用例体**：
 * 要加/改用例请改清单，然后重新生成。断言的「验什么」写在清单的 assert 字段，
 * 「怎么找元素」写在 src/pages，解释器在 src/capabilities/oracles —— spec 只做转发。
 */

test.describe('成果推广｜out-of-scope out-of-scope @181', () => {
  test('PROMOTION-001 成果推广页可达与统计区 @P0 @ui', async ({ ui }, testInfo) => {
    // @out-of-scope 1.7-3.4 成果推广（更早版本需求，1.8.1 需求文档未收录）
    // 范围外原因：1.8.1 需求文档无「成果推广活动列表」功能条目，该页面为历史版本继承；功能真实存在故保留回归，但不计入本版需求覆盖率
    // 目的：成果推广页可达，统计区展示活动宣传数、总浏览量等指标
    await runUiAssertion(ui, await caseById('PROMOTION-001'), testInfo)
  })

  test('PROMOTION-002 活动列表字段完整性 @P1 @ui', async ({ ui }, testInfo) => {
    // @out-of-scope 1.7-3.4 成果推广（更早版本需求，1.8.1 需求文档未收录）
    // 范围外原因：1.8.1 需求文档无「成果推广活动列表」功能条目，该页面为历史版本继承；功能真实存在故保留回归，但不计入本版需求覆盖率
    // 目的：活动列表展示标题、封面、状态、时间、浏览/回复与进入入口
    await runUiAssertion(ui, await caseById('PROMOTION-002'), testInfo)
  })

  test('PROMOTION-003 关键词检索命中 @P1 @ui', async ({ ui }, testInfo) => {
    // @out-of-scope 1.7-3.4 成果推广（更早版本需求，1.8.1 需求文档未收录）
    // 范围外原因：1.8.1 需求文档无「成果推广活动列表」功能条目，该页面为历史版本继承；功能真实存在故保留回归，但不计入本版需求覆盖率
    // 目的：按活动标题关键词检索，结果均含关键词
    await runUiAssertion(ui, await caseById('PROMOTION-003'), testInfo)
  })

  test('PROMOTION-004 进入活动详情跳转 @P0 @ui', async ({ ui }, testInfo) => {
    // @out-of-scope 1.7-3.4.1 活动详情页（更早版本需求，1.8.1 需求文档仅在埋点章节提及）
    // 范围外原因：1.8.1 需求文档只在 3.7.1 埋点（EVT-181-18~27）提到活动详情页，无功能需求条目；功能真实存在故保留回归，但不计入本版需求覆盖率
    // 目的：点击进入活动跳转详情并携带正确 recordId
    await runUiAssertion(ui, await caseById('PROMOTION-004'), testInfo)
  })

})
