import { test, expect } from '../../src/fixtures/api'
import {
  allText,
  describe,
  duplicationBlock,
  expectDefined,
  expectDuplicationDownloads,
  expectNoPlaceholder,
  expectTaskCode,
  expectText,
  uploadMaterial
} from '../../src/capabilities'
import { SAMPLES, PROMPTS } from '../../src/fixtures/samples'

/**
 * 能力内容级断言 · 报告与素材类（从 content.spec.ts 拆出）。
 *
 * 拆分原因：原文件 443 行 / 38 条，报告工作台、查重、知识库、查重历史四节
 * 与前半「单次分析输出」用例的变更节奏不同，放在一起导致改一处要动整个大文件。
 * 编号、断言与执行语义均未改动；content.spec.ts 保留分析内容类用例。
 */

test.describe('报告工作台内容 @content @181', () => {
  test('RB-01 支持 PDF/Excel/Word 三种格式 @P0', async ({ api }) => {
    // 「刚才的分析」必须真在同一会话里存在：先做一次结构化分析（价值画像），再带 conversationId 请求导出
    const seed = await api.run(PROMPTS.portrait(SAMPLES.main.name))
    expect(seed.status, `前序分析未完成（${seed.status}），导出会退化为历史列表`).toBe('COMPLETED')
    expect(seed.conversationId, '前序分析未返回 conversationId').toBeTruthy()
    const run = await api.run(PROMPTS.report(), { conversationId: seed.conversationId })
    const block = api.expectCapability(run, 'REPORT_WORKBENCH')
    const text = allText(block)

    expectText(text, /PDF/i, block)
    expectText(text, /Excel|xlsx|表格/i, block)
    expectText(text, /Word|docx|文档/i, block)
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

    expectText(text, /历史|记录|工作台/, block)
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
    expectText(text, /柱状|折线|饼图|热力|图表/, block || { data: { summary: run.answer } })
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
    expectNoPlaceholder(prefill.outcomeName, block, '成果名不应是占位符')
    expectText(text, /解析/, block, '${describe(block)}')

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

    expectText(text, /查重记录|记录|历史/, block)
    expectText(text, /通过率|通过/, block)
  })
})
