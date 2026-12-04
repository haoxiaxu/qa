import { test, expect } from '../../src/fixtures/api'
import {
  allText,
  describe,
  expectContains,
  expectDefined,
  expectFlag,
  expectItemsAtLeast,
  expectLevel,
  expectNoPlaceholder,
  expectScoreInRange,
  expectText,
  firstNumber,
  hasTableRows,
  itemCount,
  sectionLabels,
  sectionValue
} from '../../src/capabilities'
import { SAMPLES, PROMPTS } from '../../src/fixtures/samples'
import { blocked } from '../../src/fixtures/status'

/**
 * 能力内容级断言（第二批，30 条）
 * 依据：1.8.1 需求 3.1.2 ~ 3.1.14 对每个能力「输出什么」的要求。
 * 策略：首条硬断言「能力被命中」，内容要素用 expect.soft，一次跑完能拿到完整缺口清单。
 * 注意：本文件在无内网时无法执行，字段名以语义正则匹配，首次跑后按实际结构微调。
 */
// 独立模式：一条失败不阻断后续，一次跑完拿完整缺口清单（原 serial 模式会在首条失败后跳过全部）

test.describe('价值画像内容 @content @181', () => {
  test('PC-01 四维分项与综合评分齐全 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.portrait(SAMPLES.main.name))
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')
    const labels = sectionLabels(block).join('|')

    expectText(labels, /成熟度/, block)
    expectText(labels, /需求热度|市场热度/, block)
    expectText(labels, /竞争力/, block)
    expectText(labels, /综合|总分|价值评分/, block)
  })

  test('PC-02 综合分在 0-100 且带等级 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.portrait(SAMPLES.main.name))
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')
    const text = allText(block)
    const score = firstNumber(text, /综合[^0-9]{0,10}(\d+(\.\d+)?)/)

    expectScoreInRange(score, block, '综合分')
    expectLevel(text, block)
  })

  test('PC-03 各分项分值均落在 0-100 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.portrait(SAMPLES.main.name))
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')
    const text = allText(block)
    const nums = [...text.matchAll(/(\d{1,3}(?:\.\d+)?)\s*分/g)].map((m) => Number(m[1]))

    expectItemsAtLeast(nums.length, 1, block, '「X 分」形式的分项')
    for (const n of nums) expectScoreInRange(n, block, '分值')
  })

  test('PC-04 数据不足的维度须标注而非臆造得分 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.portrait(SAMPLES.noRating.name))
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')

    // 需求 3.1.3 补充说明：外部市场数据缺失的维度降级标注「数据不足」，不臆造得分。
    // 样本事实（库内已核实）：该成果 sys_outcome_evaluation 为 0 条，「用户评价」维度无任何数据。
    // 拆成两条断言，避免「文案不对」被误报成「结构不对」：
    //   PC-04 管形态——该维度必须存在、且不得给数字分；
    //   PC-04b 管文案——必须出现可识别的降级措辞。
    const reviewValue = sectionValue(block, /用户评价/)
    expect(reviewValue, `画像缺「用户评价」维度；${describe(block)}`).toBeDefined()
    if (reviewValue === undefined) return

    expect(reviewValue, `「用户评价」无数据（库内 0 条）时不得给分，实际值：${reviewValue}`).not.toMatch(/\d+\s*分/)
  })

  test('PC-04b 无数据维度须用可识别的降级措辞 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.portrait(SAMPLES.noRating.name))
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')
    const reviewValue = sectionValue(block, /用户评价/)

    expect(reviewValue, `画像缺「用户评价」维度；${describe(block)}`).toBeDefined()
    if (reviewValue === undefined) return
    // 实际返回「用户评价可持续积累」：既非数字分、也不是标准降级措辞，前端无法据此渲染「暂无数据」样式
    expect(
      reviewValue,
      `无数据维度应使用标准降级措辞（数据不足/暂无/无法评估），实际值：${reviewValue}`
    ).toMatch(/数据不足|暂无|无法评估|无有效数据/)
  })
})

test.describe('经济效益内容 @content @181', () => {
  test('EC-01 ROI 与投资回收期均给出 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.roi(SAMPLES.benefit.name))
    const block = api.expectCapability(run, 'ECONOMIC_BENEFIT')
    const text = allText(block)

    expectText(text, /ROI|投入产出比/, block)
    expectText(text, /回收期|回本|回收周期/, block)
  })

  test('EC-02 节约成本与节约人工分项列明 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.roi(SAMPLES.benefit.name))
    const block = api.expectCapability(run, 'ECONOMIC_BENEFIT')
    const text = allText(block)

    expectText(text, /节约成本|成本节约|节省成本/, block)
    expectText(text, /节约人工|节省人工|人力成本|工时/, block)
  })

  test('EC-03 多成果对比返回并排数据 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.roiCompare(SAMPLES.main.name, SAMPLES.second.name))
    const block = api.expectCapability(run, 'ECONOMIC_BENEFIT')
    const text = allText(block)

    expectContains(text, SAMPLES.main.name, block)
    expectContains(text, SAMPLES.second.name, block, '对比应包含第二个成果')
    expect.soft(hasTableRows(block, 2) || /对比|比较/.test(text), '应给出对比表或对比结论').toBeTruthy()
  })

  test('EC-04 ROI 数值可解析且不是占位符 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.roi(SAMPLES.benefit.name))
    const block = api.expectCapability(run, 'ECONOMIC_BENEFIT')
    const text = allText(block)
    const roi = firstNumber(text, /ROI[^0-9\-]{0,12}(\d+(\.\d+)?)/)

    expectDefined(roi, block, 'ROI 应可解析为数字')
    expectNoPlaceholder(text, block, '不应出现占位符')
  })
})

test.describe('潜力挖掘内容 @content @181', () => {
  test('PO-01 场景清单至少 3 条且每条有理由 @P1', async ({ api }) => {
    // 已确认属产品缺口（非回归）：潜力挖掘只输出评级与建议文本，未产出「可拓展场景」清单，
    // 实测场景条目 0 条。需求方 2026-12-01 定级 notImplemented，等 3.1.5 补齐清单结构后移除本行即可恢复断言。
    blocked.notImplemented(
      '潜力挖掘未输出「可拓展场景」清单，实测 0 条，仅有评级与建议文本',
      '3.1.5 潜力挖掘'
    )

    const run = await api.run(PROMPTS.potential(SAMPLES.main.name))
    const block = api.expectCapability(run, 'POTENTIAL_MINING')
    const text = allText(block)

    // 场景清单必须真的能数出 3 条以上，不能只靠出现「场景」一词。
    // 支持两种常见输出：章节里的「第一/第二…」条目，或列表/表格行。
    const section = (text.match(/一、可拓展场景([\s\S]*?)(?:二、|$)/) || [])[1] || text
    const chineseItems = [
      ...section.matchAll(/第[一二三四五六七八九十]+[，、]|[一二三四五六七八九十]+是/g)
    ].length
    const listedItems = [...section.matchAll(/(?:^|\n)\s*(?:\d+[.、)]|[-·])\s*/g)].length
    const sceneCount = Math.max(chineseItems, listedItems, itemCount(block), hasTableRows(block, 3) ? 3 : 0)
    const reasonCount = [...section.matchAll(/依据|理由|原因|适用于|适配/g)].length

    expectItemsAtLeast(sceneCount, 3, block, '场景条目')
    expectItemsAtLeast(reasonCount, 3, block, '场景依据')
  })

  test('PO-02 潜力评级限定为高/中/低 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.potential(SAMPLES.main.name))
    const block = api.expectCapability(run, 'POTENTIAL_MINING')
    const text = allText(block)

    expectText(text, /潜力[^，。]{0,8}(高|中|低)|评级[^，。]{0,8}(高|中|低)/, block, '应给出高/中/低评级；${describe(block)}')
  })

  test('PO-03 预测类内容标注「参考建议」 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.potential(SAMPLES.main.name))
    const block = api.expectCapability(run, 'POTENTIAL_MINING')
    const text = allText(block)

    // 需求 3.1.5 补充说明：预测与建议类统一标注「参考建议」，不打高置信分
    expectText(text, /参考建议|仅供参考|参考性/, block, '缺少参考建议标注；${describe(block)}')
  })
})

test.describe('漏斗诊断内容 @content @181', () => {
  test('FU-01 各阶段转化率齐全 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.funnel(SAMPLES.main.name))
    const block = api.expectCapability(run, 'FUNNEL_DIAGNOSIS')
    const text = allText(block)

    expectText(text, /申报|上架/, block)
    expectText(text, /对接/, block)
    expectText(text, /成交|转化率/, block)
  })

  test('FU-02 明确指出瓶颈阶段 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.funnel(SAMPLES.main.name))
    const block = api.expectCapability(run, 'FUNNEL_DIAGNOSIS')
    const text = allText(block)

    expectText(text, /瓶颈|短板|流失最大|转化率最低/, block, '未指出瓶颈；${describe(block)}')
  })

  test('FU-03 给出针对瓶颈的优化建议 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.funnel(SAMPLES.main.name))
    const block = api.expectCapability(run, 'FUNNEL_DIAGNOSIS')
    const text = allText(block)

    expectText(text, /建议|优化|措施|改进/, block)
  })
})

test.describe('推广复盘内容 @content @181', () => {
  test('PR-01 曝光/点击/对接/成交四指标 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.review())
    const block = api.expectCapability(run, 'PROMOTION_REVIEW')
    const text = allText(block)

    expectText(text, /曝光/, block)
    expectText(text, /点击/, block)
    expectText(text, /对接|咨询/, block)
  })

  test('PR-02 分渠道对比给出 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.review())
    const block = api.expectCapability(run, 'PROMOTION_REVIEW')
    const text = allText(block)

    expectText(text, /渠道|来源|入口/, block)
    expect.soft(hasTableRows(block, 1) || /对比/.test(text), '应有渠道对比结构').toBeTruthy()
  })

  test('PR-03 成本缺失渠道单独标注、不参与 ROI 排名 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.review())
    const block = api.expectCapability(run, 'PROMOTION_REVIEW')
    const text = allText(block)

    // 需求 3.1.7 补充说明；无缺失渠道时该标注可缺席，故只做软断言
    expectText(text, /不参与|缺失|无成本|未接入|不计入/, block, '缺数据渠道应标注；${describe(block)}')
  })
})

test.describe('情感洞察内容 @content @181', () => {
  test('SE-01 好评与差评关键词均提取 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.sentiment(SAMPLES.rated.name))
    const block = api.expectCapability(run, 'SENTIMENT_INSIGHT')
    const text = allText(block)

    expectText(text, /关键词|高频词|热词/, block)
  })

  test('SE-02 三档占比之和为 100% @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.sentiment(SAMPLES.rated.name))
    const block = api.expectCapability(run, 'SENTIMENT_INSIGHT')
    const text = allText(block)
    const rates = [...text.matchAll(/(\d+(?:\.\d+)?)%/g)].map((m) => Number(m[1])).slice(0, 3)

    expect.soft(rates.length, `未解析到三档占比；${describe(block)}`).toBe(3)
    if (rates.length === 3) {
      expect.soft(Math.round(rates.reduce((a, b) => a + b, 0)), `三档之和 ${rates.join('+')}`).toBe(100)
    }
  })
})

test.describe('用户留存内容 @content @181', () => {
  test('UR-01 高价值用户画像 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.retention())
    const block = api.expectCapability(run, 'USER_RETENTION')
    const text = allText(block)

    expectText(text, /高价值|核心用户|活跃用户/, block)
  })

  test('UR-02 流失风险名单或阈值 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.retention())
    const block = api.expectCapability(run, 'USER_RETENTION')
    const text = allText(block)

    expectText(text, /流失|未活跃|沉默用户|风险/, block)
  })

  test('UR-03 给出留存/召回建议 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.retention())
    const block = api.expectCapability(run, 'USER_RETENTION')
    const text = allText(block)

    expectText(text, /留存|召回|运营策略|触达/, block)
  })
})

test.describe('行业简报内容 @content @181', () => {
  test('IB-01 四部分结构完整 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.brief('5G专网'))
    const block = api.expectCapability(run, 'INDUSTRY_BRIEF')
    const text = allText(block)

    expectText(text, /趋势/, block)
    expectText(text, /需求|热点/, block)
    expectText(text, /竞品|同类/, block)
    expectText(text, /政策/, block)
  })

  test('IB-02 外部信息标注来源与时间 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.brief('5G专网'))
    const block = api.expectCapability(run, 'INDUSTRY_BRIEF')
    const text = allText(block)
    const sourceName = String(block.data?.source?.name || '')
    const asOf = String(block.data?.source?.asOf || '')

    // 需求要求「外部信息标注来源与时间」，两者都要有；结构化 source 优先，正文兜底。
    const hasSource = sourceName.length > 0 || /来源|摘自|引用|取自/.test(text)
    const hasTime = /20\d{2}[-/.年]\d{1,2}/.test(asOf) || /20\d{2}[-/.年]\d{1,2}/.test(text)
    expectFlag(hasSource, block, `未标注来源；source=${sourceName || '-'}`)
    expectFlag(hasTime, block, `未标注时间；asOf=${asOf || '-'}`)
  })
})
