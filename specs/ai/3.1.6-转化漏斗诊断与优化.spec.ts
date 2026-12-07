import { test } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.6 转化漏斗诊断与优化
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.6 转化漏斗诊断与优化 @181', () => {
  test('AI-052 对话触发漏斗诊断 @P0 @api', async ({ api }) => {
    // @req REQ-316-01
    // 目的：对话输入漏斗分析问句即触发诊断并返回结果
    await probeAiApi(api, '对话触发漏斗诊断。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-053 “ai分析”触发漏斗 @P1 @api', async ({ api }) => {
    // @req REQ-316-01
    // 目的：输入“ai分析”并指定对象同样触发漏斗诊断
    await probeAiApi(api, '“ai分析”触发漏斗。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-054 漏斗阶段指标完整性 @P0 @api', async ({ api }) => {
    // @req REQ-316-02
    // 目的：各阶段转化率、平均周期、整体成功率齐全且可复算
    await probeAiApi(api, '漏斗阶段指标完整性。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-055 瓶颈定位与优化建议 @P1 @api', async ({ api }) => {
    // @req REQ-316-03 REQ-316-04
    // 目的：定位最低转化率/最大流失阶段，并给出对应优化措施
    await probeAiApi(api, '瓶颈定位与优化建议。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-056 跨领域/跨组织对比 @P1 @api', async ({ api }) => {
    // @req REQ-316-05 REQ-316-06
    // 目的：支持跨领域、跨组织转化效果对比与排名
    await probeAiApi(api, '跨领域/跨组织对比。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-057 漏斗组织权限隔离 @P0 @api', async ({ api }) => {
    // @req REQ-316-07
    // 目的：分公司账号只能看权限内组织，不可越权看其他组织明细
    await probeAiApi(api, '漏斗组织权限隔离。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-058 历史转化路径检索 @P2 @api', async ({ api }) => {
    // @req REQ-316-07
    // 目的：按条件检索历史转化路径案例
    await probeAiApi(api, '历史转化路径检索。请按需求给出结论、数据或可核对的依据。')
  })

})
