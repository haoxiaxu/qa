import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { caseById } from '../../config/case-catalog.mjs'
import { runApiAssertion, runUiAssertion } from '../../src/capabilities'

/**
 * 成果集市｜3.3.1 成果详情
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号、标题与用例体**：
 * 要加/改用例请改清单，然后重新生成。断言的「验什么」写在清单的 assert 字段，
 * 「怎么找元素」写在 src/pages，解释器在 src/capabilities/oracles —— spec 只做转发。
 */

test.describe('成果集市｜3.3.1 成果详情 @181', () => {
  test('MARKET-001 普通成果我要应用弹窗 @P0 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-331-01
    // 目的：普通成果点击我要应用弹出意向确认，说明引入申请与储备商机
    await runUiAssertion(ui, await caseById('MARKET-001'), testInfo)
  })

  test('MARKET-002 普通成果无跨地市单选 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-331-01
    // 目的：普通成果意向弹窗不出现跨地市单选组
    await runUiAssertion(ui, await caseById('MARKET-002'), testInfo)
  })

  test('MARKET-003 跨地市成果弹窗双选项 @P0 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-331-01
    // 目的：跨地市成果弹窗展示是/否两个去向说明
    await runUiAssertion(ui, await caseById('MARKET-003'), testInfo)
  })

  test('MARKET-004 未选择去向拦截 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-331-01
    // 目的：跨地市弹窗未选择去向直接确定时被拦截
    await runUiAssertion(ui, await caseById('MARKET-004'), testInfo)
  })

  test('MARKET-005 取消意向确认 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-331-01
    // 目的：弹窗取消/关闭后不创建商机、不跳转
    await runUiAssertion(ui, await caseById('MARKET-005'), testInfo)
  })

  test('MARKET-006 选择是进入分公司自主成果转化 @P0 @ui @write', async ({ ui }, testInfo) => {
    // @req REQ-181-331-01
    // 目的：选择“是”后进入分公司自主成果转化模块
    await runUiAssertion(ui, await caseById('MARKET-006'), testInfo)
  })

  test('MARKET-007 选择否进入商机管理 @P0 @ui @write', async ({ ui }, testInfo) => {
    // @req REQ-181-331-01
    // 目的：选择“否”后进入商机管理模块
    await runUiAssertion(ui, await caseById('MARKET-007'), testInfo)
  })

  test('MARKET-008 查看报价意向弹窗 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-331-02
    // 目的：查看报价同样弹出意向确认，文案与我要应用一致
    await runUiAssertion(ui, await caseById('MARKET-008'), testInfo)
  })

  test('MARKET-009 报价弹窗取消 @P2 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-331-02
    // 目的：查看报价弹窗取消后关闭并留在详情页
    await runUiAssertion(ui, await caseById('MARKET-009'), testInfo)
  })

  apiTest('MARKET-010 邮件链接-选是 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-331-03
    // 目的：商机确认邮件中选“是”的链接进入分公司自主成果转化详情
    await runApiAssertion(api, await caseById('MARKET-010'), testInfo)
  })

  apiTest('MARKET-011 邮件链接-选否 @P1 @api', async ({ api }, testInfo) => {
    // @req REQ-181-331-03
    // 目的：商机确认邮件中选“否”的链接进入商机管理详情
    await runApiAssertion(api, await caseById('MARKET-011'), testInfo)
  })

  test('MARKET-012 无权限账号拦截 @P1 @ui', async ({ ui }, testInfo) => {
    // @req REQ-181-331-01
    // 目的：无权限账号点击我要应用时被拦截，不暴露内部数据
    await runUiAssertion(ui, await caseById('MARKET-012'), testInfo)
  })

})
