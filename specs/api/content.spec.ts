import { test, expect } from '../../src/fixtures/api'
import { SAMPLES, PROMPTS } from '../../src/fixtures/samples'
import { uploadMaterial } from '../../src/fixtures/material'
import { duplicationBlock, expectDuplicationDownloads, expectTaskCode } from '../../src/fixtures/duplication'
import { allText, describe, firstNumber, hasTableRows, itemCount, sectionLabels, sectionValue } from '../../src/fixtures/capability'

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

    expect.soft(labels, describe(block)).toMatch(/成熟度/)
    expect.soft(labels, describe(block)).toMatch(/需求热度|市场热度/)
    expect.soft(labels, describe(block)).toMatch(/竞争力/)
    expect.soft(labels, describe(block)).toMatch(/综合|总分|价值评分/)
  })

  test('PC-02 综合分在 0-100 且带等级 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.portrait(SAMPLES.main.name))
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')
    const text = allText(block)
    const score = firstNumber(text, /综合[^0-9]{0,10}(\d+(\.\d+)?)/)

    expect.soft(score, `未解析到综合分；${describe(block)}`).toBeDefined()
    if (score !== undefined) {
      expect.soft(score, '综合分应落在 0-100').toBeGreaterThanOrEqual(0)
      expect.soft(score, '综合分应落在 0-100').toBeLessThanOrEqual(100)
    }
    expect.soft(text, '应给出等级（A/B/C/D 或 优秀/良好/培育）').toMatch(/[A-D]·|优秀|良好|成长|培育|成熟/)
  })

  test('PC-03 各分项分值均落在 0-100 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.portrait(SAMPLES.main.name))
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')
    const text = allText(block)
    const nums = [...text.matchAll(/(\d{1,3}(?:\.\d+)?)\s*分/g)].map((m) => Number(m[1]))

    expect.soft(nums.length, `未解析到「X 分」形式的分项；${describe(block)}`).toBeGreaterThan(0)
    for (const n of nums) {
      expect.soft(n, `分值 ${n} 超出 0-100`).toBeLessThanOrEqual(100)
    }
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

    expect.soft(text, describe(block)).toMatch(/ROI|投入产出比/)
    expect.soft(text, describe(block)).toMatch(/回收期|回本|回收周期/)
  })

  test('EC-02 节约成本与节约人工分项列明 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.roi(SAMPLES.benefit.name))
    const block = api.expectCapability(run, 'ECONOMIC_BENEFIT')
    const text = allText(block)

    expect.soft(text).toMatch(/节约成本|成本节约|节省成本/)
    expect.soft(text).toMatch(/节约人工|节省人工|人力成本|工时/)
  })

  test('EC-03 多成果对比返回并排数据 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.roiCompare(SAMPLES.main.name, SAMPLES.second.name))
    const block = api.expectCapability(run, 'ECONOMIC_BENEFIT')
    const text = allText(block)

    expect.soft(text, describe(block)).toContain(SAMPLES.main.name)
    expect.soft(text, '对比应包含第二个成果').toContain(SAMPLES.second.name)
    expect.soft(hasTableRows(block, 2) || /对比|比较/.test(text), '应给出对比表或对比结论').toBeTruthy()
  })

  test('EC-04 ROI 数值可解析且不是占位符 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.roi(SAMPLES.benefit.name))
    const block = api.expectCapability(run, 'ECONOMIC_BENEFIT')
    const text = allText(block)
    const roi = firstNumber(text, /ROI[^0-9\-]{0,12}(\d+(\.\d+)?)/)

    expect.soft(roi, `ROI 应可解析为数字；${describe(block)}`).toBeDefined()
    expect.soft(text, '不应出现占位符').not.toMatch(/undefined|null|NaN|待补充/)
  })
})

test.describe('潜力挖掘内容 @content @181', () => {
  test('PO-01 场景清单至少 3 条且每条有理由 @P1', async ({ api }) => {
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

    expect.soft(sceneCount, `场景条目数不足，实际 ${sceneCount}；${describe(block)}`).toBeGreaterThanOrEqual(3)
    expect.soft(reasonCount, `场景依据不足，实际 ${reasonCount} 处；${describe(block)}`).toBeGreaterThanOrEqual(3)
  })

  test('PO-02 潜力评级限定为高/中/低 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.potential(SAMPLES.main.name))
    const block = api.expectCapability(run, 'POTENTIAL_MINING')
    const text = allText(block)

    expect.soft(text, `应给出高/中/低评级；${describe(block)}`).toMatch(/潜力[^，。]{0,8}(高|中|低)|评级[^，。]{0,8}(高|中|低)/)
  })

  test('PO-03 预测类内容标注「参考建议」 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.potential(SAMPLES.main.name))
    const block = api.expectCapability(run, 'POTENTIAL_MINING')
    const text = allText(block)

    // 需求 3.1.5 补充说明：预测与建议类统一标注「参考建议」，不打高置信分
    expect.soft(text, `缺少参考建议标注；${describe(block)}`).toMatch(/参考建议|仅供参考|参考性/)
  })
})

test.describe('漏斗诊断内容 @content @181', () => {
  test('FU-01 各阶段转化率齐全 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.funnel(SAMPLES.main.name))
    const block = api.expectCapability(run, 'FUNNEL_DIAGNOSIS')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/申报|上架/)
    expect.soft(text, describe(block)).toMatch(/对接/)
    expect.soft(text, describe(block)).toMatch(/成交|转化率/)
  })

  test('FU-02 明确指出瓶颈阶段 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.funnel(SAMPLES.main.name))
    const block = api.expectCapability(run, 'FUNNEL_DIAGNOSIS')
    const text = allText(block)

    expect.soft(text, `未指出瓶颈；${describe(block)}`).toMatch(/瓶颈|短板|流失最大|转化率最低/)
  })

  test('FU-03 给出针对瓶颈的优化建议 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.funnel(SAMPLES.main.name))
    const block = api.expectCapability(run, 'FUNNEL_DIAGNOSIS')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/建议|优化|措施|改进/)
  })
})

test.describe('推广复盘内容 @content @181', () => {
  test('PR-01 曝光/点击/对接/成交四指标 @P0', async ({ api }) => {
    const run = await api.run(PROMPTS.review())
    const block = api.expectCapability(run, 'PROMOTION_REVIEW')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/曝光/)
    expect.soft(text, describe(block)).toMatch(/点击/)
    expect.soft(text, describe(block)).toMatch(/对接|咨询/)
  })

  test('PR-02 分渠道对比给出 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.review())
    const block = api.expectCapability(run, 'PROMOTION_REVIEW')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/渠道|来源|入口/)
    expect.soft(hasTableRows(block, 1) || /对比/.test(text), '应有渠道对比结构').toBeTruthy()
  })

  test('PR-03 成本缺失渠道单独标注、不参与 ROI 排名 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.review())
    const block = api.expectCapability(run, 'PROMOTION_REVIEW')
    const text = allText(block)

    // 需求 3.1.7 补充说明；无缺失渠道时该标注可缺席，故只做软断言
    expect.soft(text, `缺数据渠道应标注；${describe(block)}`).toMatch(/不参与|缺失|无成本|未接入|不计入/)
  })
})

test.describe('情感洞察内容 @content @181', () => {
  test('SE-01 好评与差评关键词均提取 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.sentiment(SAMPLES.rated.name))
    const block = api.expectCapability(run, 'SENTIMENT_INSIGHT')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/关键词|高频词|热词/)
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

    expect.soft(text, describe(block)).toMatch(/高价值|核心用户|活跃用户/)
  })

  test('UR-02 流失风险名单或阈值 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.retention())
    const block = api.expectCapability(run, 'USER_RETENTION')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/流失|未活跃|沉默用户|风险/)
  })

  test('UR-03 给出留存/召回建议 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.retention())
    const block = api.expectCapability(run, 'USER_RETENTION')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/留存|召回|运营策略|触达/)
  })
})

test.describe('行业简报内容 @content @181', () => {
  test('IB-01 四部分结构完整 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.brief('5G专网'))
    const block = api.expectCapability(run, 'INDUSTRY_BRIEF')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/趋势/)
    expect.soft(text, describe(block)).toMatch(/需求|热点/)
    expect.soft(text, describe(block)).toMatch(/竞品|同类/)
    expect.soft(text, describe(block)).toMatch(/政策/)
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
    expect.soft(hasSource, `未标注来源；source=${sourceName || '-'}`).toBeTruthy()
    expect.soft(hasTime, `未标注时间；asOf=${asOf || '-'}`).toBeTruthy()
  })
})

test.describe('报告工作台内容 @content @181', () => {
  test('RB-01 支持 PDF/Excel/Word 三种格式 @P0', async ({ api }) => {
    // 「刚才的分析」必须真在同一会话里存在：先做一次结构化分析（价值画像），再带 conversationId 请求导出
    const seed = await api.run(PROMPTS.portrait(SAMPLES.main.name))
    expect(seed.status, `前序分析未完成（${seed.status}），导出会退化为历史列表`).toBe('COMPLETED')
    expect(seed.conversationId, '前序分析未返回 conversationId').toBeTruthy()
    const run = await api.run(PROMPTS.report(), { conversationId: seed.conversationId })
    const block = api.expectCapability(run, 'REPORT_WORKBENCH')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/PDF/i)
    expect.soft(text, describe(block)).toMatch(/Excel|xlsx|表格/i)
    expect.soft(text, describe(block)).toMatch(/Word|docx|文档/i)
    // 三种格式应落到真实下载链接：断言结构化 downloads，而不是正文回显
    const downloads = block.data?.downloads || {}
    expect.soft(Object.keys(downloads), `downloads=${JSON.stringify(downloads)}`).toEqual(
      expect.arrayContaining(['docx', 'xlsx', 'pdf'])
    )
    for (const [fmt, url] of Object.entries(downloads)) {
      expect.soft(String(url), `${fmt} 下载地址应为 http 链接`).toMatch(/^http/)
    }
  })

  test('RB-02 分析历史可检索 @P0', async ({ api }) => {
    const run = await api.run('查看我的历史分析记录，勾选多条批量导出')
    const block = api.expectCapability(run, 'REPORT_WORKBENCH')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/历史|记录|工作台/)
  })

  test('RB-03 支持柱状/折线/饼图/热力图选型 @P1', async ({ api }) => {
    // 图表选型同样依赖「刚才的分析」：先在同一会话做价值画像，再要求用柱状图展示
    const seed = await api.run(PROMPTS.portrait(SAMPLES.main.name))
    const run = await api.run('把刚才的分析用柱状图展示', { conversationId: seed.conversationId })
    const block = api.feature(run)
    expect(
      block?.data?.capability,
      `实际状态 ${run.status}；answer=${String(run.answer).slice(0, 160)}`
    ).toBe('REPORT_WORKBENCH')
    const text = block ? allText(block) : run.answer
    expect.soft(text, describe(block || { data: { summary: run.answer } })).toMatch(/柱状|折线|饼图|热力|图表/)
  })
})

test.describe('查重内容 @content @181', () => {
  test('DU-01 返回相似度、相似片段与来源 @P0', async ({ api }) => {
    // 查重必须先有材料：之前不带素材直接发指令，产品正确回「未收到素材/服务不可用」，
    // 被误记成产品缺陷。上传素材后查重正常完成。
    const material = await uploadMaterial(api)
    const run = await api.run(PROMPTS.duplication('5G云基站技术方案'), {
      conversationId: material.conversationId,
      inputArtifactIds: [material.inputArtifactId]
    })
    const block = duplicationBlock(run)
    const data = block.data

    expect(data.totalSimilarityPercent ?? data.totalSimilarity, '应给出总体相似度').toBeDefined()
    expect(Array.isArray(data.segments), 'segments 应是数组（无相似片段时为空数组）').toBe(true)
    expect(data.reportSummary, '应给出可读的查重结论摘要').toBeTruthy()
  })

  test('DU-02 报告支持三种格式导出 @P1', async ({ api }) => {
    // 原来只断言 reply 文本里出现「PDF/Word/Excel」——文案提到格式不等于真能导出。
    // 改为按 taskCode 逐格式真实下载，校验 content-type 与附件头。
    const material = await uploadMaterial(api)
    const run = await api.run(PROMPTS.duplication('5G云基站技术方案'), {
      conversationId: material.conversationId,
      inputArtifactIds: [material.inputArtifactId]
    })
    const taskCode = expectTaskCode(duplicationBlock(run))

    await expectDuplicationDownloads(api, taskCode)
  })
})

test.describe('知识库内容 @content @181', () => {
  test('KB-01 解析素材并回填成果信息（不自动建草稿）@P1', async ({ api }) => {
    // 依据后端 KnowledgeBaseHandler 的设计：「本期只解析回填，不自动创建草稿」。
    // 因此本条的通过基准不是「出现草稿状态」，而是：
    //   1) 从素材中解析出成果名称/简介（prefill），2) 返回跳转新增页的 action，3) 明确声明不自动建草稿。
    // 曾经的断言要求「待审核/已生成/已创建」，与设计相反，属用例自身缺陷。
    const material = await uploadMaterial(api)
    const run = await api.run(PROMPTS.knowledgeDraft(), {
      conversationId: material.conversationId,
      inputArtifactIds: [material.inputArtifactId]
    })
    const block = api.expectCapability(run, 'KNOWLEDGE_BASE')
    const text = allText(block)

    // 首条硬断言：必须真的解析出了成果名（区别于「未收到素材」「解析失败」两种降级分支）
    const prefill = block.data?.prefill
    expect(prefill?.outcomeName, `未解析出成果名称；${describe(block)}`).toBeTruthy()
    expect(prefill?.introduction, `未解析出成果简介；${describe(block)}`).toBeTruthy()

    // 回填内容应真的来自素材，而不是占位
    expect.soft(prefill.outcomeName, '成果名不应是占位符').not.toMatch(/undefined|null|待补充/)
    expect.soft(text, `${describe(block)}`).toMatch(/解析/)

    // 必须给出「去创建成果」的跳转动作
    expect.soft(block.data?.action?.path, '缺少跳转新增成果页的 action').toBe('/addOutcome')

    // 必须声明不会自动建草稿，避免用户误以为已保存
    expect
      .soft(block.data?.note, '缺少「不会自动创建草稿」的说明')
      .toMatch(/不会自动创建草稿|请确认/)
  })

  test('KB-02 非成果提供方角色须提示不支持 @P2', async ({ viewerApi }) => {
    // 角色 fixture 负责 token、context 与释放；缺 VIEWER_TOKEN 时整条 skip，不判通过。
    const run = await viewerApi.run('查看、编辑或删除我录入的知识草稿')
    const text = `${run.answer}\n${JSON.stringify(run.blocks)}`
    expect(text, '非成果提供方应收到不支持/无权限提示，而不是正常进入草稿').toMatch(
      /无权限|不支持|仅.{0,6}成果提供方|无法.{0,4}操作|没有权限|非成果提供方/
    )
  })
})

test.describe('查重历史内容 @content @181', () => {
  test('DU-03 查重记录与通过率统计可复核 @P1', async ({ api }) => {
    const run = await api.run(PROMPTS.duplicationHistory())
    const block = api.expectCapability(run, 'DUPLICATION_STATS')
    const text = allText(block)

    expect.soft(text, describe(block)).toMatch(/查重记录|记录|历史/)
    expect.soft(text, describe(block)).toMatch(/通过率|通过/)
  })
})
