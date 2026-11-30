import { test, expect } from '../../src/fixtures/api'

/**
 * 通用触发机制（V1.8.1 3.1.2「固定问答 · 预设调起」+ AdditionalFeatureMatcher 规则）
 * 对应用例：AI-01 ~ AI-10
 */

const OUTCOME = '新建研发项目333'

test.describe('AI 通用触发机制 @P0 @matcher @181', () => {
  test('AI-01 固定句式原文命中 @P0', async ({ api }) => {
    const run = await api.run('检索5G相关的政策制度与公文')
    const block = api.expectCapability(run, 'TRUSTED_KNOWLEDGE')
    expect(block.data.capabilityName).toBeTruthy()
    api.expectStructured(block)
    // 命中即证明该能力被调起；有结果时 summary 应给出命中条数或说明
    expect(String(block.data.summary || '').length, '缺少 summary 说明').toBeGreaterThan(0)
  })

  test('AI-02 同义改写不命中，走普通对话 @P0', async ({ api }) => {
    const run = await api.run('帮我找找5G方面有什么政策文件')
    api.expectNoCapability(run)
    expect(run.status).toBe('COMPLETED')
    expect(run.answer.length).toBeGreaterThan(0)
  })

  test('AI-03 全角字符与多余空格仍命中 @P1', async ({ api }) => {
    const run = await api.run('检索　５Ｇ 相关的政策制度与公文。')
    api.expectCapability(run, 'TRUSTED_KNOWLEDGE')
  })

  test('AI-04 超过 120 字不命中 @P1', async ({ api }) => {
    const padding = '这是一段用于测试长度上限的填充文本，'.repeat(8) // 约 136 字
    const run = await api.run(`${padding}检索5G相关的政策制度与公文`)
    api.expectNoCapability(run)
  })

  test('AI-05 知识库：指令在前 + 长正文 @P0', async ({ api }) => {
    const body = '这是一段用于验证长文本能力的成果简介，涉及5G专网与数字孪生能力。'
    const run = await api.run(`上传素材（图片 / 文档 / 视频），帮我解析并生成一条成果草稿。${body}`)
    api.expectCapability(run, 'KNOWLEDGE_BASE')
  })

  test('AI-06 知识库：指令在末尾同样命中 @P1', async ({ api }) => {
    const body = '这是一段放在指令之前的成果简介正文，用于验证后置指令解析。'
    const run = await api.run(`${body}。上传素材（图片 / 文档 / 视频），帮我解析并生成一条成果草稿`)
    api.expectCapability(run, 'KNOWLEDGE_BASE')
  })

  test('AI-08 成果名精确命中价值画像 @P0', async ({ api }) => {
    const run = await api.run(`给《${OUTCOME}》出一份价值画像（成熟度 / 需求热度 / 竞争力 / 综合评分）`)
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')
    expect(block.data.title || '').toContain(OUTCOME)
    const total = api.sectionValue(block, '综合价值评分')
    expect(total, '缺少综合价值评分').toBeTruthy()
  })

  test('AI-09 成果名不存在给出明确提示 @P1', async ({ api }) => {
    const run = await api.run('给《绝对不存在的成果名称XYZ》出一份价值画像（成熟度 / 需求热度 / 竞争力 / 综合评分）')
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')
    const text = `${block.data.title || ''}${block.data.summary || ''}`
    expect(text).toMatch(/未找到|不存在|未能匹配|请确认/)
  })

  test('AI-10 短名多候选时返回候选列表 @P1', async ({ api }) => {
    const run = await api.run('给《验证》出一份价值画像（成熟度 / 需求热度 / 竞争力 / 综合评分）')
    const block = api.expectCapability(run, 'OUTCOME_PORTRAIT')
    const text = JSON.stringify(block.data)
    expect(text).toMatch(/候选|多个|请选择|相似/)
  })
})
