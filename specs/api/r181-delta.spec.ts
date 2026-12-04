import { test, expect } from '../../src/fixtures/api'
import {
  expectApiOk,
  expectArray,
  expectAtLeast,
  expectAtMost,
  expectFieldsDefined,
  expectHasAll,
  expectIdLike,
  expectMatch,
  expectNoDuplicate,
  expectNonEmpty,
  expectPositive,
  expectSameValue,
  expectTruthy,
  expectTypeOf
} from '../../src/capabilities'

/**
 * 1.8.1 增量覆盖（R4）
 *
 * 只覆盖「1.8.1 新增、@181 既有面没有断言」的只读链路：
 * - 报表契约（AnalyticsReportController / MetricCatalog）：指标字典与交付状态
 * - OutcomeCardsEnricher：推荐型提问的卡片富化结构（与 GAP-R180-04 / B10-B11 同一条线）
 * - 事实表写入链路（analytics_page_visit / analytics_user_event）在用且关键字段非空
 *
 * 写入型新增面（compliance_review_push_record、analytics_export_job 提交落文件）需授权写库，
 * 不在本批自动化范围，登记在 R4 待确认清单。
 */

const RECOMMEND_TEXT = '帮我推荐几个成果'

const METRIC_KEYS = [
  'id',
  'calculation',
  'name',
  'formula',
  'dedup_key',
  'time_basis',
  'unit',
  'fact_sources'
]

test.describe('1.8.1 增量覆盖 @api @181 @delta', () => {
  test('DELTA-01 报表契约接口结构与指标字典可读 @P0', async ({ api }) => {
    const resp = await api.get('/api/sys/analytics/reports/definitions')
    expectApiOk(resp, '报表契约接口')

    const data = resp.body.data || {}
    expectFieldsDefined(
      data,
      ['contract_version', 'timezone', 'implementation_status', 'max_query_days', 'core_modules', 'origin_groups', 'metrics'],
      '报表契约'
    )

    expectSameValue(data.timezone, 'Asia/Shanghai', '契约 timezone', '需求约定时区')
    expectMatch(data.contract_version, /^analytics-metrics-v\d/, '契约版本')
    expectPositive(Number(data.max_query_days), '最大查询跨度')

    const modules = expectArray(data.core_modules, 'core_modules')
    expectHasAll(modules as string[], ['home', 'ai', 'special_area', 'market', 'promotion'], 'core_modules')
    const origins = expectArray(data.origin_groups, 'origin_groups')
    expectHasAll(origins as string[], ['market', 'promotion', 'ai'], 'origin_groups')

    const metrics = expectArray(data.metrics, 'metrics')
    expectAtLeast(metrics.length, 20, '指标条数（应覆盖 1.8.1 全部 KPI）')
  })

  test('DELTA-02 每条指标可追溯到事实表且编号唯一 @P1', async ({ api }) => {
    const resp = await api.get('/api/sys/analytics/reports/definitions')
    const metrics: Array<Record<string, any>> = resp.body.data?.metrics || []
    expectNoDuplicate(metrics.map((m) => m.id), '指标编号')

    for (const m of metrics) {
      expectFieldsDefined(m, METRIC_KEYS, `指标 ${m.id || '?'}`)
      expectMatch(m.id, /^(KPI-\d{2}|INDEX\d+)$/, '指标编号')
      const sources = expectArray(m.fact_sources, `指标 ${m.id} 的 fact_sources`)
      expectPositive(sources.length, `指标 ${m.id} 事实来源数`)
      for (const s of sources) {
        // 事实来源允许 analytics_* 采集事实，也允许 activity_comment / sys_outcome 这类业务真值表
        expectMatch(s, /^[a-z_][a-z0-9_]*$/, `指标 ${m.id} 的事实来源 ${s}`)
      }
    }

    // 全部指标合起来必须真的指到两张核心采集事实表，否则「可追溯」只是字面声明
    const allSources = new Set(metrics.flatMap((m) => m.fact_sources || []))
    expectHasAll([...allSources], ['analytics_page_visit', 'analytics_user_event'], '指标字典事实来源')
  })

  test('DELTA-03 交付状态与覆盖接口结构可用 @P1', async ({ api }) => {
    const delivery = await api.get('/api/sys/analytics/reports/delivery')
    expectApiOk(delivery, 'delivery 接口')
    const d = delivery.body.data || {}
    expectTypeOf(d.mode, 'string', 'delivery.mode')
    expectNonEmpty(d.mode, 'delivery.mode')
    // pending 可以是待投递条数（number）或待投递清单（array），两种形态都合法
    expectTruthy(
      Array.isArray(d.pending) || Number.isInteger(d.pending),
      `delivery.pending 应为数组或整数，实际：${JSON.stringify(d.pending)}`
    )

    const coverage = await api.get('/api/sys/analytics/reports/coverage')
    expectApiOk(coverage, 'coverage 接口')
    expectArray(coverage.body.data, 'coverage.data')
  })

  test('DELTA-04 推荐型提问返回富化卡片结构 @P0', async ({ api }) => {
    const run = await api.run(RECOMMEND_TEXT)
    expectSameValue(run.status, 'COMPLETED', '能力运行状态', '需求约定完成态')

    const block = run.blocks.find((b) => b.kind === 'outcome_cards')
    // 保持硬断言：block 是后续 data 读取的前置，缺失时继续执行只会抛 TypeError 掩盖真实原因
    expect(
      block,
      `未下发 outcome_cards，实际 blocks：${run.blocks.map((b) => b.kind).join(',')}`
    ).toBeTruthy()

    const data = block!.data || {}
    expectFieldsDefined(
      data,
      ['cards', 'total', 'returnedCards', 'cardLimit', 'pageSize', 'sortRule', 'querySemantics'],
      'outcome_cards'
    )
    expectPositive(data.total, 'total')
    expectPositive(data.cardLimit, 'cardLimit')
    expectPositive(data.pageSize, 'pageSize')

    const cards = expectArray(data.cards, 'outcome_cards.cards')
    expectPositive(cards.length, '卡片数')
    expectSameValue(data.returnedCards, cards.length, 'returnedCards', '实际卡片数')
    expectAtMost(cards.length, Number(data.cardLimit), '卡片数（不得超 cardLimit）')

    for (const card of cards) {
      expectFieldsDefined(
        card,
        ['outcomeId', 'outcomeName', 'introduction', 'coverUrl', 'belongCompanyName', 'marketTags', 'score', 'collectionCount', 'isSelection'],
        `卡片 ${card.outcomeId || '?'}`
      )
      expectIdLike(card.outcomeId, '卡片 outcomeId')
      expectNonEmpty(card.outcomeName, '卡片 outcomeName')
      expectMatch(card.coverUrl, /^https?:\/\//, '卡片 coverUrl')
    }
  })

  test('DELTA-05 事实表写入链路在用且关键字段非空 @P1', async ({ db }) => {
    const visits = await db.query<{ total: number; detail: number; detail_with_biz: number }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN page_key = 'achievement_detail' THEN 1 ELSE 0 END) AS detail,
              SUM(CASE WHEN page_key = 'achievement_detail' AND biz_id IS NOT NULL AND biz_id <> '' THEN 1 ELSE 0 END) AS detail_with_biz
         FROM analytics_page_visit
        WHERE entered_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)`
    )
    const v = visits[0]
    expectPositive(Number(v.total), '近 7 天页面访问数')
    expectPositive(Number(v.detail), '近 7 天成果详情访问数')
    expectSameValue(Number(v.detail_with_biz), Number(v.detail), '带 biz_id 的详情访问', '详情访问总数')

    const events = await db.query<{ total: number; kinds: number }>(
      `SELECT COUNT(*) AS total, COUNT(DISTINCT event_name) AS kinds
         FROM analytics_user_event
        WHERE event_time >= (UNIX_TIMESTAMP(NOW()) - 7 * 24 * 3600) * 1000`
    )
    const e = events[0]
    expectPositive(Number(e.total), '近 7 天用户事件数')
    expectAtLeast(Number(e.kinds), 4, '事件种类数（要求 >3）')
  })
})
