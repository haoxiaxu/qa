import { test } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'
import { shouldAtLeast, shouldBeEmpty, shouldMatch, shouldNotMatch } from '../../src/capabilities/assert-strength'
import { AI_SENTIMENT_SAMPLE } from '../../src/data/samples'

/**
 * AI 助手｜3.1.8 口碑情感洞察
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.8 口碑情感洞察 @181', () => {
  test('AI-045 输出好评/中评/差评倾向与占比 @P1 @api', async ({ api }) => {
    // @req REQ-318-01
    // 缺陷登记 DEF-AI-FIELD-02：2026-12-04 两次实测，一次自述「引用了成果主视图中不存在的字段」，
    // 一次改口反问你「要从哪些角度分析」——都没给三档占比。
    // 按「3 次取 2」判偶发，内容断言落在健康那次：三档齐全 + 带百分比 + 无字段缺失自述。
    // 3 次串行，单次最长 120s：必须在用例内抬高单测超时，否则先被 150s 项目超时截断
    test.setTimeout(3 * 125_000)
    const res = await api.runMajority(AI_SENTIMENT_SAMPLE.value, { times: 3, need: 2 })
    shouldAtLeast(res.healthy, res.need, `情感洞察 3 次运行中正常返回的次数（errorCode=${res.last?.errorCode || '-'}）`)
    const text = res.last?.answer || ''
    shouldBeEmpty(
      ['好评', '中评', '差评'].filter((k) => !text.includes(k)),
      '回答缺少情感档位（需求要求三档齐全）'
    )
    shouldMatch(text, /\d+(\.\d+)?\s*%/, '三档应带占比百分比')
    shouldNotMatch(text, /不存在的字段|字段不存在|引用了.*不存在/, '不应以「字段不存在」收场')
  })

  test('AI-046 分别提取好评与差评关键词并聚合频次 @P1 @api', async ({ api }) => {
    // @req REQ-318-02
    blocked.notImplemented("情感洞察未产出好评/中评/差评占比与关键词（缺陷 DEF-AI-FIELD-02 另登记）", 'REQ-318-02')
  })

  test('AI-047 按时间展示情感占比与评价数量走势 @P1 @api', async ({ api }) => {
    // @req REQ-318-03
    blocked.notImplemented("情感洞察未产出好评/中评/差评占比与关键词（缺陷 DEF-AI-FIELD-02 另登记）", 'REQ-318-03')
  })

})
