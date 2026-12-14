import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { ROLE_MODEL_ENV } from '../lib/qa-ai.mjs'
import { PROMPT_VERSIONS, promptVersionKey, DESIGN_REVIEW_PROMPT_VERSION } from '../workflow/prompt-versions.mjs'
import { sourceCorpus, buildReviewMessages, verifyReview, runDesignReview, parseReviewJson } from '../workflow/design-review.mjs'

const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'u2-'))
const index = {
  requirements: [
    { id: 'REQ-1', blockId: 'B0001', text: '点击收藏后按钮变为已收藏。', context: [{ blockId: 'B0002', text: '前置条件：用户已登录。' }] },
    { id: 'REQ-2', blockId: 'B0003', text: '刷新页面后收藏状态保持。' }
  ]
}
const rules = [
  { id: 'RULE-1', requirementId: 'REQ-1', condition: '点击收藏', expected: '按钮变为已收藏', status: 'confirmed' },
  { id: 'RULE-2', requirementId: 'REQ-2', condition: '刷新页面', expected: '收藏状态保持', status: 'confirmed' }
]
const plan = { schemaVersion: 1, scenarios: [{ id: 'SCENE-1', title: '收藏', rules: ['RULE-1'], dimension: 'positive' }] }
const cases = [{ id: 'AI-001', title: '收藏成功', dimension: 'positive', reqs: ['REQ-1'], expected: [{ id: 'E1', text: '已收藏', verification: { kind: 'textEquals' } }] }]

test('原文语料包含正文与前置条件并去重', () => {
  const corpus = sourceCorpus(index)
  assert.deepEqual(corpus.map((b) => b.blockId), ['B0001', 'B0002', 'B0003'])
  assert.match(corpus[1].text, /前置条件/)
})

test('程序复核：命中保留，未命中/过短/未知类型丢弃并计数', () => {
  const { corpus } = buildReviewMessages({ index, rules, plan, cases })
  const result = verifyReview({
    reviewId: 'DR-001',
    gaps: [
      { type: 'MISSING_BEHAVIOR', description: '未覆盖刷新后的提示', sourceQuote: '刷新页面后收藏状态保持。', relatedRuleIds: ['RULE-2', 'RULE-X'], relatedScenarioIds: ['SCENE-1', 'SCENE-X'], severity: 'HIGH' },
      { type: 'MISSING_BEHAVIOR', description: '编造的引用', sourceQuote: '需求里没有这句话', relatedRuleIds: [], severity: 'HIGH' },
      { type: 'MISSING_BEHAVIOR', description: '太短', sourceQuote: '收藏', severity: 'HIGH' },
      { type: 'NOT_A_TYPE', description: '未知类型', sourceQuote: '点击收藏后按钮变为已收藏', severity: 'HIGH' }
    ]
  }, { corpus, rules, scenarios: plan.scenarios })
  assert.equal(result.gaps.length, 1)
  assert.equal(result.gaps[0].sourceQuote, '刷新页面后收藏状态保持。')
  assert.equal(result.gaps[0].sourceBlockId, 'B0003')
  assert.deepEqual(result.gaps[0].relatedRuleIds, ['RULE-2'])
  assert.deepEqual(result.gaps[0].relatedScenarioIds, ['SCENE-1'])
  assert.equal(result.rejectedCount, 3)
  assert.equal(result.rejected.length, 3)
  assert.match(result.rejected.map((r) => r.reason).join('；'), /未在任一需求原文中命中/)
})

test('跨块拼接的引用不算命中：必须在单个原文块内逐字出现', () => {
  const { corpus } = buildReviewMessages({ index, rules, plan, cases })
  // 前半句来自 B0001，后半句来自 B0003；拼起来恰好能骗过「合并全文再匹配」。
  const stitched = verifyReview({ gaps: [{ type: 'MISSING_BEHAVIOR', description: '跨块拼接',
    sourceQuote: '按钮变为已收藏。刷新页面后收藏状态保持。' }] }, { corpus })
  assert.equal(stitched.gaps.length, 0)
  assert.match(stitched.rejected[0].reason, /未在任一需求原文中命中/)
  // 明确指定了块，就只能在该块里找。
  const wrongBlock = verifyReview({ gaps: [{ type: 'MISSING_BEHAVIOR', description: '指错块',
    sourceBlockId: 'B0001', sourceQuote: '刷新页面后收藏状态保持。' }] }, { corpus })
  assert.equal(wrongBlock.gaps.length, 0)
  assert.match(wrongBlock.rejected[0].reason, /指定原文块 B0001/)
  // 没有 sourceBlockId 且引用同时出现在两个块：无法唯一定位，丢弃。
  const duplicated = [...corpus, { blockId: 'B9999', text: '刷新页面后收藏状态保持。' }]
  const ambiguous = verifyReview({ gaps: [{ type: 'MISSING_BEHAVIOR', description: '重复原文',
    sourceQuote: '刷新页面后收藏状态保持。' }] }, { corpus: duplicated })
  assert.equal(ambiguous.gaps.length, 0)
  assert.match(ambiguous.rejected[0].reason, /无法唯一定位/)
})

test('空白差异不影响命中，但改写会命中失败', () => {
  const { corpus } = buildReviewMessages({ index, rules, plan, cases })
  const ok = verifyReview({ gaps: [{ type: 'MISSING_BEHAVIOR', description: 'x', sourceQuote: '点击 收藏 后按钮变为已收藏' }] }, { corpus })
  assert.equal(ok.gaps.length, 1)
  const bad = verifyReview({ gaps: [{ type: 'MISSING_BEHAVIOR', description: 'x', sourceQuote: '点击收藏后按钮变成已收藏' }] }, { corpus })
  assert.equal(bad.gaps.length, 0)
  assert.equal(bad.rejectedCount, 1)
})

test('runDesignReview 使用独立角色与提示词版本，只写缺口不写用例正文', async () => {
  const calls = []
  const chat = async (options) => {
    calls.push(options)
    return { content: JSON.stringify({ reviewId: 'DR-001', gaps: [
      { type: 'MISSING_BEHAVIOR', description: '未覆盖刷新后状态保持的验证', sourceQuote: '刷新页面后收藏状态保持。', relatedRuleIds: ['RULE-2'], severity: 'HIGH' },
      { type: 'MISSING_BEHAVIOR', description: '无依据', sourceQuote: '这句话原文没有', severity: 'LOW' }
    ], rejectedCount: 99 }), record: { model: 'stub-model' }, finishReason: 'stop' }
  }
  const before = JSON.stringify({ index, rules, plan, cases })
  const doc = await runDesignReview({ dir: temp, index, rules, plan, cases, chat, taskId: 'TASK-1' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].role, 'design-review')
  assert.match(calls[0].messages[0].content, /只允许输出缺口/)
  assert.match(calls[0].messages[1].content, /已有用例摘要/)
  assert.equal(doc.gaps.length, 1)
  assert.equal(doc.rejectedCount, 1)
  assert.equal(doc.model, 'stub-model')
  assert.equal(doc.promptVersion, DESIGN_REVIEW_PROMPT_VERSION)
  assert.equal(doc.schemaVersion, 1)
  assert.equal(before, JSON.stringify({ index, rules, plan, cases }))
  assert.ok(!JSON.stringify(doc.gaps).includes('"steps"'))
})

test('缺少 rules/plan/models 时仍可评审，不报错', () => {
  const built = buildReviewMessages({ index, rules: [], plan: null, cases: [] })
  assert.equal(built.corpus.length, 3)
  assert.match(built.messages[1].content, /已有场景：\[\]/)
})

test('提示词版本独立，不改变四阶段组合键', () => {
  assert.deepEqual(Object.keys(PROMPT_VERSIONS).sort(), ['generator', 'planner', 'rules', 'scope'])
  assert.equal(promptVersionKey().split('+').length, 4)
  assert.equal(DESIGN_REVIEW_PROMPT_VERSION, '2026-12-13.1')
  assert.equal(ROLE_MODEL_ENV['design-review'], 'QA_AI_MODEL_DESIGN_REVIEW')
})

test('解析带代码围栏的 JSON', () => {
  assert.deepEqual(parseReviewJson('```json\n{"gaps":[]}\n```'), { gaps: [] })
  assert.throws(() => parseReviewJson('没有 JSON'), /未返回 JSON/)
})
