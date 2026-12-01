import { test, expect } from '../../src/fixtures/api'
import { SAMPLES } from '../../src/fixtures/samples'
import { expectMatchesTruth, expectNotText, expectSameValue, expectText, sectionValue } from '../../src/capabilities'

/**
 * 数据正确性：以数据库只读真值核对接口返回
 * 对应 V1.8.1 3.1.8「情感占比须与原始评价条数可复核」等口径要求
 *
 * 样本名统一取自 samples.ts（支持 SAMPLE_RATED / SAMPLE_NORATING 覆盖）。
 */

const RICH = SAMPLES.rated.name // 有 10 条有效评价（含 1 条已删除，接口应过滤）
const EMPTY = SAMPLES.noRating.name // 无评价

function parseCount(value?: string): number {
  const m = /（(\d+)\s*条）/.exec(value || '')
  return m ? Number(m[1]) : NaN
}

test.describe('数据一致性 @data @181', () => {
  test('DATA-01 情感三档条数与库内一致 @P0', async ({ api, db }) => {
    const run = await api.run(`分析《${RICH}》的好评 / 中评 / 差评占比与差评关键词`)
    const block = api.expectCapability(run, 'SENTIMENT_INSIGHT')

    const totalShown = Number(sectionValue(block, '总评价数'))
    const goodShown = parseCount(sectionValue(block, '好评（≥4 分）'))
    const midShown = parseCount(sectionValue(block, '中评（3~4 分）'))
    const badShown = parseCount(sectionValue(block, '差评（<3 分）'))

    const rows = await db.query<{ total: number; good: number; mid: number; bad: number }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN e.overall_score >= 4 THEN 1 ELSE 0 END) AS good,
              SUM(CASE WHEN e.overall_score >= 3 AND e.overall_score < 4 THEN 1 ELSE 0 END) AS mid,
              SUM(CASE WHEN e.overall_score < 3 THEN 1 ELSE 0 END) AS bad
         FROM sys_outcome_evaluation e
         JOIN sys_outcome o ON o.id = e.outcome_id
        WHERE o.outcome_name = ? AND o.del_flag = 0 AND e.del_flag = 0`,
      [RICH]
    )
    const truth = rows[0]

    expectMatchesTruth(totalShown, Number(truth.total), block, '总评价数')
    expectMatchesTruth(goodShown, Number(truth.good), block, '好评条数')
    expectMatchesTruth(midShown, Number(truth.mid), block, '中评条数')
    expectMatchesTruth(badShown, Number(truth.bad), block, '差评条数')
    expectSameValue(goodShown + midShown + badShown, totalShown, '三档之和', '总数')
  })

  test('DATA-02 无评价成果降级提示，不编造占比 @P0', async ({ api, db }) => {
    const run = await api.run(`分析《${EMPTY}》的好评 / 中评 / 差评占比与差评关键词`)
    const block = api.expectCapability(run, 'SENTIMENT_INSIGHT')

    const truth = await db.scalar<number>(
      `SELECT COUNT(*) FROM sys_outcome_evaluation e
         JOIN sys_outcome o ON o.id = e.outcome_id
        WHERE o.outcome_name = ? AND o.del_flag = 0 AND e.del_flag = 0`,
      [EMPTY]
    )
    // 前置校验：样本本身必须真是「无评价」样本。这一条是要中断的硬断言——
    // 前置不成立时后面的「降级提示」断言毫无意义，必须显式失败并提示换样本。
    expect(Number(truth), '样本本身应无评价，若已有评价请改用空样本').toBe(0)

    const text = JSON.stringify(block.data)
    expectText(text, /暂无评价|无评价/, block, '无评价样本应给出降级提示')
    expectNotText(text, /\d+(\.\d+)?%/, block, '无评价样本不应编造任何百分比')
  })
})
