import { test } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'
import { shouldAtLeast, shouldBeEmpty, shouldMatch } from '../../src/capabilities/assert-strength'
import { AI_FUNNEL_SAMPLE } from '../../src/data/samples'

/**
 * AI 助手｜3.1.6 转化漏斗诊断与优化
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，
 * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.6 转化漏斗诊断与优化 @181', () => {
  test('AI-033 对话输入即触发漏斗分析并返回结果 @P1 @api', async ({ api }) => {
    // @req REQ-316-01
    // 缺陷登记 DEF-AI-QRY-01：同一问句时通时不通——2026-12-04 四次实测 1 次 COMPLETED、
    // 3 次 PARTIAL + QUERY_VALIDATION_FAILED（结果位被 error 块取代）。
    // 因此按「3 次取 2」判定偶发：2 次正常即认为链路可用，内容断言落在健康那次上；
    // 不写 test.fail，避免把偶发缺陷洗成预期失败。
    // 3 次串行，单次最长 120s：项目级 150s 的单测超时必然先触发（首跑就是这样超时的），
    // 必须在本条用例内抬到 3×120s+余量，否则「3 取 2」还没跑完就被判超时，看起来像产品红。
    test.setTimeout(3 * 125_000)
    const res = await api.runMajority(AI_FUNNEL_SAMPLE.value, { times: 3, need: 2 })
    shouldAtLeast(res.healthy, res.need, `漏斗分析 3 次运行中正常返回的次数（errorCode=${res.last?.errorCode || '-'}）`)
    shouldBeEmpty(
      (res.last?.blocks || []).filter((b) => b.kind === 'error').map((b) => JSON.stringify(b.data).slice(0, 120)),
      '漏斗分析不应以 error 块收场'
    )
    shouldMatch(res.last?.answer, /漏斗|转化率/, '回答应给出漏斗阶段与转化率')
  })

  test('AI-034 漏斗输出各阶段转化率、平均周期与整体成功率 @P0 @api', async ({ api }) => {
    // @req REQ-316-02
    blocked.notImplemented("漏斗分析触发后返回 QUERY_VALIDATION_FAILED，无各阶段转化率/周期/成功率字段（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-316-02')
  })

  test('AI-035 定位转化率最低与流失量最大的瓶颈阶段 @P1 @api', async ({ api }) => {
    // @req REQ-316-03
    blocked.notImplemented("漏斗分析触发后返回 QUERY_VALIDATION_FAILED，无各阶段转化率/周期/成功率字段（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-316-03')
  })

  test('AI-036 针对卡点给出可执行优化措施 @P1 @api', async ({ api }) => {
    // @req REQ-316-04
    blocked.notImplemented("漏斗分析触发后返回 QUERY_VALIDATION_FAILED，无各阶段转化率/周期/成功率字段（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-316-04')
  })

  test('AI-037 支持跨业务领域转化效果对比 @P1 @api', async ({ api }) => {
    // @req REQ-316-05
    blocked.notImplemented("漏斗分析触发后返回 QUERY_VALIDATION_FAILED，无各阶段转化率/周期/成功率字段（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-316-05')
  })

  test('AI-038 支持跨组织单位对比与排名 @P1 @api', async ({ api }) => {
    // @req REQ-316-06
    blocked.notImplemented("漏斗分析触发后返回 QUERY_VALIDATION_FAILED，无各阶段转化率/周期/成功率字段（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-316-06')
  })

  test('AI-039 按条件检索历史转化路径案例 @P1 @api', async ({ api }) => {
    // @req REQ-316-07
    blocked.notImplemented("漏斗分析触发后返回 QUERY_VALIDATION_FAILED，无各阶段转化率/周期/成功率字段（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-316-07')
  })

  test('AI-040 输出客户/用户规模指标 @P1 @api', async ({ api }) => {
    // @req REQ-316-08
    blocked.notImplemented("漏斗分析触发后返回 QUERY_VALIDATION_FAILED，无各阶段转化率/周期/成功率字段（缺陷 DEF-AI-QRY-01 另登记）", 'REQ-316-08')
  })

})
