import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'

/**
 * AI 助手｜3.1.14 查重历史与通过统计
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.14 查重历史与通过统计 @181', () => {
  apiTest('AI-081 查重历史支持全部/近7天/近30天与状态筛选 @P0 @api', async ({ api }) => {
    // @req REQ-3114-01
    blocked.notImplemented("模型明确回复「查重历史与通过率统计暂不支持」", 'REQ-3114-01')
  })

  apiTest('AI-082 超管可按年/季/月/日查询全平台查重记录 @P1 @api', async ({ api }) => {
    // @req REQ-3114-01
    blocked.notImplemented("模型明确回复「查重历史与通过率统计暂不支持」", 'REQ-3114-01')
  })

  apiTest('AI-083 查重记录支持单条下载与批量导出 @P1 @api', async ({ api }) => {
    // @req REQ-3114-01
    blocked.notImplemented("模型明确回复「查重历史与通过率统计暂不支持」", 'REQ-3114-01')
  })

  test('AI-084 单条与批量删除查重记录均需二次确认 @P1 @ui', async ({ ui }) => {
    // @req REQ-3114-02
    blocked.notImplemented("模型明确回复「查重历史与通过率统计暂不支持」", 'REQ-3114-02')
  })

  apiTest('AI-085 通过率按日/月/季/年及文档类型统计 @P1 @api', async ({ api }) => {
    // @req REQ-3114-03
    blocked.notImplemented("模型明确回复「查重历史与通过率统计暂不支持」", 'REQ-3114-03')
  })

  apiTest('AI-086 查重操作日志记录创建/编辑/删除/提交/导出 @P1 @api', async ({ api }) => {
    // @req REQ-3114-04
    blocked.notImplemented("模型明确回复「查重历史与通过率统计暂不支持」", 'REQ-3114-04')
  })

})
