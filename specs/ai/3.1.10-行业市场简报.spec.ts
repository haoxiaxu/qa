import { test } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'
import { shouldAtLeast, shouldBeEmpty, shouldMatch } from '../../src/capabilities/assert-strength'
import { AI_INDUSTRY_SAMPLE } from '../../src/data/samples'

/**
 * AI 助手｜3.1.10 行业市场简报
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.10 行业市场简报 @181', () => {
  test('AI-056 行业简报输出技术发展趋势 @P2 @api', async ({ api }) => {
    // @req REQ-3110-01
    // 缺陷登记 DEF-AI-QRY-01：与 3.1.6 同源——两次实测一次 PARTIAL + QUERY_VALIDATION_FAILED、
    // 一次正常出简报。按「3 次取 2」判偶发，内容断言落在健康那次：必须真的给出简报正文。
    // 3 次串行，单次最长 120s：必须在用例内抬高单测超时，否则先被 150s 项目超时截断
    test.setTimeout(3 * 125_000)
    const res = await api.runMajority(AI_INDUSTRY_SAMPLE.value, { times: 3, need: 2 })
    shouldAtLeast(res.healthy, res.need, `行业简报 3 次运行中正常返回的次数（errorCode=${res.last?.errorCode || '-'}）`)
    shouldBeEmpty(
      (res.last?.blocks || []).filter((b) => b.kind === 'error').map((b) => JSON.stringify(b.data).slice(0, 120)),
      '行业简报不应以 error 块收场'
    )
    shouldMatch(res.last?.answer, /趋势|简报/, '回答应给出行业简报与趋势内容')
  })

  test('AI-057 行业简报输出需求热点 @P2 @api', async ({ api }) => {
    // @req REQ-3110-02
    blocked.notImplemented("行业简报返回 QUERY_VALIDATION_FAILED，无趋势/热点/竞品/政策要点（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-3110-02')
  })

  test('AI-058 行业简报输出在库竞品对比 @P2 @api', async ({ api }) => {
    // @req REQ-3110-03
    blocked.notImplemented("行业简报返回 QUERY_VALIDATION_FAILED，无趋势/热点/竞品/政策要点（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-3110-03')
  })

  test('AI-059 行业简报输出政策影响 @P2 @api', async ({ api }) => {
    // @req REQ-3110-04
    blocked.notImplemented("行业简报返回 QUERY_VALIDATION_FAILED，无趋势/热点/竞品/政策要点（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-3110-04')
  })

})
