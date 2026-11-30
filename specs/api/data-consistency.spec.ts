import { test, expect } from '../../src/fixtures/api'

/**
 * 数据正确性：以数据库只读真值核对接口返回
 * 对应 V1.8.1 3.1.8「情感占比须与原始评价条数可复核」等口径要求
 */

const RICH = '测试三首展示' // 有 10 条有效评价（含 1 条已删除，接口应过滤）
const EMPTY = '新建研发项目333' // 无评价

function parseCount(value?: string): number {
  const m = /（(\d+)\s*条）/.exec(value || '')
  return m ? Number(m[1]) : NaN
}

test.describe('数据一致性 @data @181', () => {
  test('DATA-01 情感三档条数与库内一致 @P0', async ({ api, db }) => {
    const run = await api.run(`分析《${RICH}》的好评 / 中评 / 差评占比与差评关键词`)
    const block = api.expectCapability(run, 'SENTIMENT_INSIGHT')

    const totalShown = Number(api.sectionValue(block, '总评价数'))
    const goodShown = parseCount(api.sectionValue(block, '好评（≥4 分）'))
    const midShown = parseCount(api.sectionValue(block, '中评（3~4 分）'))
    const badShown = parseCount(api.sectionValue(block, '差评（<3 分）'))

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

    expect(totalShown, '总评价数与库不一致').toBe(Number(truth.total))
    expect(goodShown, '好评条数与库不一致').toBe(Number(truth.good))
    expect(midShown, '中评条数与库不一致').toBe(Number(truth.mid))
    expect(badShown, '差评条数与库不一致').toBe(Number(truth.bad))
    expect(goodShown + midShown + badShown, '三档之和应等于总数').toBe(totalShown)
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
    expect(Number(truth), '样本本身应无评价，若已有评价请改用空样本').toBe(0)

    const text = JSON.stringify(block.data)
    expect(text).toMatch(/暂无评价|无评价/)
    expect(text).not.toMatch(/\d+(\.\d+)?%/)
  })
})
