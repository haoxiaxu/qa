import { test, expect } from '../../src/fixtures/api'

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
    expect(resp.status, '报表契约接口应返回 200').toBe(200)
    expect(resp.body.code, '业务码应为 0').toBe(0)

    const data = resp.body.data || {}
    for (const key of [
      'contract_version',
      'timezone',
      'implementation_status',
      'max_query_days',
      'core_modules',
      'origin_groups',
      'metrics'
    ]) {
      expect(data[key], `报表契约缺少 ${key}`).toBeDefined()
    }

    expect(data.timezone, '时区应为 Asia/Shanghai').toBe('Asia/Shanghai')
    expect(data.contract_version, '契约版本应为 analytics-metrics-v*').toMatch(/^analytics-metrics-v\d/)
    expect(Number(data.max_query_days), '最大查询跨度应为正数').toBeGreaterThan(0)

    const modules: string[] = data.core_modules || []
    for (const m of ['home', 'ai', 'special_area', 'market', 'promotion']) {
      expect(modules, `core_modules 缺少 ${m}`).toContain(m)
    }
    const origins: string[] = data.origin_groups || []
    for (const o of ['market', 'promotion', 'ai']) {
      expect(origins, `origin_groups 缺少 ${o}`).toContain(o)
    }

    const metrics = data.metrics
    expect(Array.isArray(metrics), 'metrics 应为数组').toBe(true)
    expect(metrics.length, '指标条数应覆盖 1.8.1 全部 KPI').toBeGreaterThanOrEqual(20)
  })

  test('DELTA-02 每条指标可追溯到事实表且编号唯一 @P1', async ({ api }) => {
    const resp = await api.get('/api/sys/analytics/reports/definitions')
    const metrics: Array<Record<string, any>> = resp.body.data?.metrics || []

    const ids = new Set<string>()
    for (const m of metrics) {
      for (const key of METRIC_KEYS) {
        expect(m[key], `指标 ${m.id || '?'} 缺少 ${key}`).toBeDefined()
      }
      expect(m.id, '指标编号应形如 KPI-01 / INDEX12').toMatch(/^(KPI-\d{2}|INDEX\d+)$/)
      expect(ids.has(m.id), `指标编号重复：${m.id}`).toBe(false)
      ids.add(m.id)

      const sources: string[] = m.fact_sources || []
      expect(sources.length, `指标 ${m.id} 未声明事实来源`).toBeGreaterThan(0)
      for (const s of sources) {
        // 事实来源允许 analytics_* 采集事实，也允许 activity_comment / sys_outcome 这类业务真值表
        expect(s, `指标 ${m.id} 的事实来源 ${s} 不是合法表标识符`).toMatch(/^[a-z_][a-z0-9_]*$/)
      }
    }

    // 全部指标合起来必须真的指到两张核心采集事实表，否则「可追溯」只是字面声明
    const allSources = new Set(metrics.flatMap((m) => m.fact_sources || []))
    for (const s of ['analytics_page_visit', 'analytics_user_event']) {
      expect([...allSources], `指标字典未引用 ${s}`).toContain(s)
    }
  })

  test('DELTA-03 交付状态与覆盖接口结构可用 @P1', async ({ api }) => {
    const delivery = await api.get('/api/sys/analytics/reports/delivery')
    expect(delivery.status, 'delivery 接口应返回 200').toBe(200)
    expect(delivery.body.code, 'delivery 业务码应为 0').toBe(0)
    const d = delivery.body.data || {}
    expect(typeof d.mode, 'delivery.mode 应为字符串').toBe('string')
    expect(d.mode.length, 'delivery.mode 不应为空').toBeGreaterThan(0)
    // pending 可以是待投递条数（number）或待投递清单（array），两种形态都合法
    expect(
      Array.isArray(d.pending) || Number.isInteger(d.pending),
      `delivery.pending 应为数组或整数，实际：${JSON.stringify(d.pending)}`
    ).toBe(true)

    const coverage = await api.get('/api/sys/analytics/reports/coverage')
    expect(coverage.status, 'coverage 接口应返回 200').toBe(200)
    expect(coverage.body.code, 'coverage 业务码应为 0').toBe(0)
    expect(Array.isArray(coverage.body.data), 'coverage.data 应为数组').toBe(true)
  })

  test('DELTA-04 推荐型提问返回富化卡片结构 @P0', async ({ api }) => {
    const run = await api.run(RECOMMEND_TEXT)
    expect(run.status, '推荐提问应完成').toBe('COMPLETED')

    const block = run.blocks.find((b) => b.kind === 'outcome_cards')
    expect(
      block,
      `未下发 outcome_cards，实际 blocks：${run.blocks.map((b) => b.kind).join(',')}`
    ).toBeTruthy()

    const data = block!.data || {}
    for (const key of ['cards', 'total', 'returnedCards', 'cardLimit', 'pageSize', 'sortRule', 'querySemantics']) {
      expect(data[key], `outcome_cards 缺少 ${key}`).toBeDefined()
    }
    expect(data.total, 'total 应大于 0').toBeGreaterThan(0)
    expect(data.cardLimit, 'cardLimit 应为正数').toBeGreaterThan(0)
    expect(data.pageSize, 'pageSize 应为正数').toBeGreaterThan(0)

    const cards: Array<Record<string, any>> = data.cards || []
    expect(cards.length, '卡片数应大于 0').toBeGreaterThan(0)
    expect(data.returnedCards, 'returnedCards 应等于实际卡片数').toBe(cards.length)
    expect(cards.length, '卡片数不应超过 cardLimit').toBeLessThanOrEqual(Number(data.cardLimit))

    for (const card of cards) {
      for (const key of [
        'outcomeId',
        'outcomeName',
        'introduction',
        'coverUrl',
        'belongCompanyName',
        'marketTags',
        'score',
        'collectionCount',
        'isSelection'
      ]) {
        expect(card[key], `卡片 ${card.outcomeId || '?'} 缺少 ${key}`).toBeDefined()
      }
      expect(String(card.outcomeId), '卡片 outcomeId 应为数字串').toMatch(/^\d+$/)
      expect(String(card.outcomeName || '').length, '卡片成果名不应为空').toBeGreaterThan(0)
      expect(String(card.coverUrl || ''), '卡片封面应为可访问 URL').toMatch(/^https?:\/\//)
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
    expect(Number(v.total), '近 7 天应存在页面访问事实').toBeGreaterThan(0)
    expect(Number(v.detail), '近 7 天应存在成果详情访问事实').toBeGreaterThan(0)
    expect(Number(v.detail_with_biz), '成果详情访问须携带 biz_id').toBe(Number(v.detail))

    const events = await db.query<{ total: number; kinds: number }>(
      `SELECT COUNT(*) AS total, COUNT(DISTINCT event_name) AS kinds
         FROM analytics_user_event
        WHERE event_time >= (UNIX_TIMESTAMP(NOW()) - 7 * 24 * 3600) * 1000`
    )
    const e = events[0]
    expect(Number(e.total), '近 7 天应存在用户行为事件').toBeGreaterThan(0)
    expect(Number(e.kinds), '事件种类不应单一').toBeGreaterThan(3)
  })
})
