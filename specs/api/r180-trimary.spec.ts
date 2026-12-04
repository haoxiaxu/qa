import { test, expect } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'
import {
  METRIC_CODES,
  expectBlockShape,
  expectEffectiveParameters,
  expectExcelExport,
  expectFixedMetricBlock,
  fixedMetricParameters,
  queryTableBlock,
  runFixedMetricRaw
} from '../../src/capabilities'

/**
 * 1.8.0 三页面 · 用例重写版 · AI 助手接口层（A 层）。
 *
 * 与旧 `rg-1.8.0.spec.ts`（@180）的区别：
 *   - 旧版的期望值来自 1.8.1 环境的观测（baseline/1.8.0.json 的 baseUrl 是 8861），
 *     相当于"用实现反推需求"，会把 1.8.1 已有/没有的东西当成 1.8.0 的应然；
 *   - 本文件的每一条断言只引用 `科创成果转化集市研发项目1.8.docx` 3.1.1 的原文，
 *     需求没有写的不测，实现没做的一律按"需求缺口"登记（test.fail + GAP 编号）。
 *
 * 标签：@r180 = 重写版 1.8.0 用例集；@tier1 = 接口层；@r180api = 本文件的必测集合标签。
 *
 * 为什么单独加一个 @r180api：门禁的必测集合必须是「编号唯一」的集合，而下面的
 * AIA-A02 按 16 个指标码参数化，源码里出现 16 次同名编号（运行期标题带指标码才唯一）。
 * 若直接把 @r180 整族塞进集合，required-set 的查重就会判「编号重复声明」。
 * 因此本文件的 describe 打上 @r180api（16 条，编号唯一），VERSION_TAG['1.8.0-r']
 * 登记为 '@r180ui @r180api' 两组并集——两者都写在一个标签里，VERSION_TAG 的
 * 「一个版本一个标签字符串」契约不变，`--grep @r180api` 可单独复跑本文件。
 * 对应用例即需求 3.1.1（AIA-A01..A16），此前长期在门禁之外、只能人工登记缺口。
 */

const PERIOD_MONTH = { type: 'month' as const, year: 2026, month: 11 }

/**
 * 组织排名提问：模型侧路由存在抖动（同一句话可能落到 fixed_metric 而不是 query_table）。
 * 实测：首轮 4 条失败里 A12/A13 属此类，单独复跑 42.4s 通过。
 * 处置：换一句同义表述再问一次，两次都拿不到才判红；同时把抖动作稳定性问题登记，不再靠重试掩盖。
 */
async function rankRun(api: any) {
  const questions = ['2026年11月各分公司上架成果数排名', '按分公司统计2026年11月上架成果数并排名']
  const tried: string[] = []
  for (const q of questions) {
    const run = await api.run(q, { taskKind: 'query' })
    tried.push(`${q} → ${run.blocks.map((b: any) => b.kind).join(',') || '空'}`)
    const table = queryTableBlock(run)
    if (table) return { run, table, question: q }
  }
  throw new Error(`两次提问均未返回 query_table（模型路由抖动）：${tried.join(' | ')}`)
}

test.describe('AIA 需求 3.1.1 接口层 @r180 @tier1 @r180api', () => {
  test('AIA-A01 指标清单覆盖需求点名的六类指标 @P1', async ({ api }) => {
    blocked.knownDefect('AIA-A01', 'GAP-R180-05 需求 L20 点名「拉通商机数」，指标清单 16 项里没有对应指标（最近的是「成果转化数」INDEX05）', '2027-01-31')
    const resp = await api.capabilities.list()
    expect(resp.status, 'capabilities HTTP').toBe(200)
    expect(resp.body.code, 'capabilities 业务码').toBe(0)

    const metrics: any[] = resp.body.data?.metrics || []
    expect(metrics.length, '固定指标清单为空').toBeGreaterThan(0)

    // 需求 3.1.1 原文：指标含「上架成果数、推广成果数、拉通商机数、对外创收、节约成本、节约人工等」
    const names = metrics.map((m) => String(m.name || ''))
    const required = ['上架成果数', '推广', '商机', '创收', '节约成本', '节约人工']
    const missing = required.filter((kw) => !names.some((n) => n.includes(kw)))
    expect(missing, `需求点名的指标在清单中找不到：${missing.join('/')}；实际：${names.join('|')}`).toEqual([])
  })

  for (const code of METRIC_CODES) {
    test(`AIA-A02 ${code} 可查询并返回 fixed_metric 结构 @P0`, async ({ api }) => {
      const period = code === 'INDEX12' ? { type: 'all' as const } : PERIOD_MONTH
      const run = await api.run(`查询指标：${code}`, {
        taskKind: 'fixed_metric',
        parameters: fixedMetricParameters(code, period)
      })
      const block = expectFixedMetricBlock(run)
      expect(block.data.metricCode, '返回的指标码与请求不一致').toBe(code)
      // INDEX12（已发布成果推广活动运营数据）无对比期数据时不下发 compareMetricVOList，
      // 这是实现差异，单独记观察项 OBS-R180-01，不混进结构齐全性断言里。
      const required = [
        'metricCode', 'indicator', 'effectiveParameters', 'querySemantics',
        'asOf', 'effectiveScope', 'metricVOList', 'columns', 'rows',
        'returnedRows', 'hasMore', 'resultId', 'summary'
      ]
      if (code !== 'INDEX12') required.splice(6, 0, 'compareMetricVOList')
      expectBlockShape(block, required)
      expect(['completed', 'partial', 'disabled']).toContain(String(block.data.summary?.status))
    })
  }

  test('AIA-A03 四种周期回显与入参一致（需求：按月/按季/按年） @P0', async ({ api }) => {
    const periods = [
      { type: 'all' as const },
      { type: 'year' as const, year: 2026 },
      { type: 'quarter' as const, year: 2026, quarter: 4 },
      PERIOD_MONTH
    ]
    for (const p of periods) {
      const run = await api.run(`查询指标：INDEX01（${p.type}）`, {
        taskKind: 'fixed_metric',
        parameters: fixedMetricParameters('INDEX01', p)
      })
      const block = expectFixedMetricBlock(run)
      expectEffectiveParameters(block, p)
    }
  })

  test('AIA-A04 INDEX12 只接受全量周期 @P1', async ({ api }) => {
    // 先验合法路径：全量周期可用
    const all = await api.run('查询指标：INDEX12', {
      taskKind: 'fixed_metric',
      parameters: fixedMetricParameters('INDEX12', { type: 'all' })
    })
    const block = expectFixedMetricBlock(all)
    expect(block.data.effectiveParameters?.type, 'INDEX12 周期应为 all').toBe('all')

    // 再验非法路径：绕过前端改写，直接发一个 INDEX12 + month。
    // 原用例只发 all、然后断言「周期被改写」——这条断言恒真，测不到任何东西。
    // fixedMetricParameters 会把 INDEX12 强行改写成 all，所以必须用 runFixedMetricRaw。
    const illegal = await runFixedMetricRaw(api, { metricCode: 'INDEX12', param: { type: 'month', year: 2026, month: 11 } })
    const rejected = ['FAILED', 'INVALID_PARAM', 'COMPLETED'].includes(String(illegal.status))
      ? String(illegal.status)
      : ''
    expect(rejected, `未预期的 run 状态：${illegal.status}`).not.toBe('')
    // 允许后端「静默降级为 all」，但必须留下痕迹：要么状态非 COMPLETED，要么回显的周期是 all 而不是 month
    if (illegal.status === 'COMPLETED') {
      const b = illegal.blocks.find((x) => x.kind === 'fixed_metric')
      expect(
        b?.data?.effectiveParameters?.type,
        'INDEX12 收到 month 后既没拒绝、也没把周期回显为 all —— 非法周期被静默接受'
      ).toBe('all')
    }
  })

  test('AIA-A05 自由提问能识别查询指标（需求 L19） @P0', async ({ api }) => {
    const run = await api.run('2026年11月省公司上架了多少成果', { taskKind: 'query' })
    expect(['COMPLETED', 'PARTIAL'], `run 状态 ${run.status}/${run.errorCode || '-'}`).toContain(run.status)
    const block = run.blocks.find((b) => b.kind === 'fixed_metric')
    expect(block, `未返回结构化结果，实际 blocks=${run.blocks.map((b) => b.kind).join(',')}`).toBeTruthy()
    expect(String(block!.data.metricCode), '自然语言未识别到「上架成果数」').toBe('INDEX01')
  })

  test('AIA-A06 自由提问能识别组织维度（需求 L19） @P0', async ({ api }) => {
    const run = await api.run('2026年11月省公司上架了多少成果', { taskKind: 'query' })
    const block = expectFixedMetricBlock(run)
    expect(block.data.effectiveParameters?.organization, '「省公司」未被识别为 provincial').toBe('provincial')
  })

  test('AIA-A07 自由提问能识别统计周期（需求 L19） @P1', async ({ api }) => {
    const run = await api.run('2026年11月省公司上架了多少成果', { taskKind: 'query' })
    const block = expectFixedMetricBlock(run)
    const p = block.data.effectiveParameters || {}
    expect(String(p.type), '「2026年11月」未被识别为按月').toBe('month')
    expect(Number(p.year), '年份识别错误').toBe(2026)
    expect(Number(p.month), '月份识别错误').toBe(11)
  })

  test('AIA-A08 结果含明细表结构（需求 L24 明细表） @P0', async ({ api }) => {
    const run = await api.run('查询指标：INDEX01', {
      taskKind: 'fixed_metric',
      parameters: fixedMetricParameters('INDEX01', PERIOD_MONTH)
    })
    const block = expectFixedMetricBlock(run)
    expect(Array.isArray(block.data.columns), 'columns 不是数组').toBe(true)
    expect(block.data.columns.length, '明细列缺失').toBeGreaterThan(0)
    expect(Array.isArray(block.data.rows), 'rows 不是数组').toBe(true)
    expect(Number(block.data.returnedRows), 'returnedRows 与 rows 长度不一致').toBe((block.data.rows as any[]).length)
  })

  test('AIA-A09 结果含趋势图数据（需求 L23 趋势图） @P0', async ({ api }) => {
    blocked.knownDefect('AIA-A09', 'GAP-R180-01 需求 3.1.1 要求趋势图（折线/柱状，按时间维度）；接口未返回任何趋势序列字段', '2027-01-31')
    const run = await api.run('查询指标：INDEX01', {
      taskKind: 'fixed_metric',
      parameters: fixedMetricParameters('INDEX01', PERIOD_MONTH)
    })
    const block = expectFixedMetricBlock(run)
    const keys = Object.keys(block.data || {})
    const trendKeys = keys.filter((k) => /trend|series|curve|chart/i.test(k))
    expect(trendKeys.length, `未找到趋势图字段，实际键：${keys.join(',')}`).toBeGreaterThan(0)
  })

  test('AIA-A10 数字卡含同比/环比（需求 L22） @P0', async ({ api }) => {
    blocked.knownDefect('AIA-A10', 'GAP-R180-02 需求要求数字卡「主指标值及同比、环比」；接口仅有 compareMetricVOList（上期对比）', '2027-01-31')
    const run = await api.run('查询指标：INDEX01', {
      taskKind: 'fixed_metric',
      parameters: fixedMetricParameters('INDEX01', PERIOD_MONTH)
    })
    const block = expectFixedMetricBlock(run)
    const keys = Object.keys(block.data || {})
    const yoyKeys = keys.filter((k) => /yoy|yearOnYear|同比|mom|monthOnMonth|环比/i.test(k))
    expect(yoyKeys.length, `未找到同比/环比字段，实际键：${keys.join(',')}`).toBeGreaterThan(0)
  })

  test('AIA-A11 固定指标结果带追问建议（需求 L25） @P0', async ({ api }) => {
    blocked.knownDefect('AIA-A11', 'GAP-R180-03 需求要求结果下方展示快捷追问按钮；fixed_metric 块无 suggestions 字段', '2027-01-31')
    const run = await api.run('查询指标：INDEX01', {
      taskKind: 'fixed_metric',
      parameters: fixedMetricParameters('INDEX01', PERIOD_MONTH)
    })
    const block = expectFixedMetricBlock(run)
    const s = block.data.suggestions
    expect(Array.isArray(s), `suggestions 不是数组，实际 ${typeof s}`).toBe(true)
    expect((s as any[]).length, '追问建议为空').toBeGreaterThan(0)
  })

  test('AIA-A12 组织排名以表格返回（需求 L35 组织排名下钻） @P1', async ({ api }) => {
    const { run, table, question } = await rankRun(api)
    expect(['COMPLETED', 'PARTIAL']).toContain(run.status)
    expect(table, `未返回 query_table（提问：${question}）`).toBeTruthy()
    const cols = (table.data.columns || []).map((c: any) => String(c.name))
    expect(cols.some((c: string) => /company|org|dept/i.test(c)), `排名表缺少组织列，实际列：${cols.join(',')}`).toBe(true)
    expect(cols.some((c: string) => /total|metric|count|value/i.test(c)), `排名表缺少数值列，实际列：${cols.join(',')}`).toBe(true)
  })

  test('AIA-A13 明细表可导出 Excel（需求 L24） @P0', async ({ api }) => {
    const { run, table } = await rankRun(api)
    await expectExcelExport(api, table, String(run.conversationId || ''))
  })

  test('AIA-A14 推荐型提问返回成果卡片流（需求 L39–L40） @P0', async ({ api }) => {
    blocked.knownDefect('AIA-A14', 'GAP-R180-04 需求要求推荐型提问以卡片流返回（封面/甄选角标/评分/标签/收藏数）；实际返回 query_table', '2027-01-31')
    const run = await api.run('推荐电力行业的成果', { taskKind: 'query' })
    expect(['COMPLETED', 'PARTIAL']).toContain(run.status)
    const cardBlock = run.blocks.find((b) => /card/i.test(String(b.kind)))
    expect(cardBlock, `未返回卡片块，实际 blocks=${run.blocks.map((b) => b.kind).join(',')}`).toBeTruthy()
    const cards = cardBlock!.data?.cards || cardBlock!.data?.items || []
    expect(cards.length, '卡片为空').toBeGreaterThan(0)
    const card = cards[0] || {}
    for (const field of ['cover', 'name', 'summary', 'tags', 'org', 'collectCount', 'score', 'selected']) {
      expect(field in card, `卡片缺字段 ${field}，实际 ${Object.keys(card).join(',')}`).toBe(true)
    }
  })

  test('AIA-A15 能力卡按调用量排序、标记常用、带预置提示词（需求 L45） @P0', async ({ api }) => {
    const resp = await api.capabilities.list()
    const caps: any[] = resp.body.data?.capabilities || []
    expect(caps.length, '能力卡为空').toBeGreaterThan(0)
    const counts = caps.map((c) => Number(c.count) || 0)
    expect(counts, `未按调用量降序：${counts.join(',')}`).toEqual([...counts].sort((a, b) => b - a))
    const commons = caps.filter((c) => c.common === true)
    expect(commons.length, '「常用」标记应唯一').toBe(1)
    expect(Number(commons[0].count), '「常用」未落在调用量最高的卡上').toBe(Math.max(...counts))
    caps.forEach((c) => expect(String(c.presetPrompt || '').length, `${c.name} 无预置提示词`).toBeGreaterThan(0))
  })

  test('AIA-A16 能力卡恰为三项智能体（需求 L44–L45 提及查重/数据分析/文生图） @P1', async ({ api }) => {
    const resp = await api.capabilities.list()
    const kinds = (resp.body.data?.capabilities || []).map((c: any) => String(c.taskKind)).sort()
    expect(kinds, `能力卡种类与需求提及的三项不一致：${kinds.join(',')}`).toEqual(['duplication', 'image', 'query'])
  })
})
