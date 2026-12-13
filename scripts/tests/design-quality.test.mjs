import test from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex } from '../workflow/model.mjs'
import { designPoints, checkPlanDesign, checkCaseDesign } from '../workflow/design-quality.mjs'
import { agentVerdict } from '../workflow/agent-verdict.mjs'
import { ruleVerdicts } from '../workflow/trace.mjs'

const req = { id: 'REQ-180-0041-01', text: '需求描述 | 支持按相关度/评分/收藏数排序，默认展示前4条，点击【查看更多】加载下一批。' }
const rules = [{ id: 'R1', requirementId: req.id }]
const scene = (step, sample) => ({ id: 'S1', title: step, reqs: [req.id], rules: ['R1'], checks: [{ ruleId: 'R1' }],
  steps: [step], conditions: { sample } })

test('前置条件按功能向下传递，不能挂到上一模块', () => {
  const blocks = ['需求描述 | 查询', '输入/前置条件 | 点击【成果集市】', '需求描述 | 打开详情', '需求描述 | 我要应用']
    .map((text, i) => ({ id: 'B000' + i, text }))
  const scope = { blocks: blocks.map(({ id }, i) => ({ id, module: i ? 'MARKET' : 'AI' })).reverse() }
  const { requirements } = buildIndex({ blocks }, scope, { version: '1.8.0', modules: ['AI', 'MARKET'] })
  assert.deepEqual(requirements[0].context, [])
  for (const r of requirements.slice(1)) assert.deepEqual(r.entryConditions, ['点击【成果集市】'])
})

test('B0041 已引用需求但漏排序和边界，必须退回规划', () => {
  assert.equal(designPoints(req).length, 7)
  assert.deepEqual(designPoints({ text: '按评分排序，查看更多' }), [])
  const pages = [3, 4, 5].map((n) => scene('查看首屏', `命中${n}条`))
  assert.throws(() => checkPlanDesign([req], [pages[1], scene('按相关度/评分/收藏数排序', '')], rules), /按评分排序[\s\S]*3 条[\s\S]*5 条/)
  const sorts = ['相关度', '评分', '收藏数'].map((key) => scene(`按${key}排序`, ''))
  const all = [...sorts, ...pages, scene('点击查看更多', '超过首屏')]
  checkPlanDesign([req], all, rules)
  assert.throws(() => checkPlanDesign([req], [{ ...pages[0], checks: [] }], rules), /缺少对应检查/)
  const v = { kind: 'count', targetHint: '本轮可见卡片', value: 4 }
  const c = { executionMode: 'agent', reqs: [req.id], inputs: ['命中5条'], expected: [{ id: 'E1', text: '首屏展示4条', verification: v, ruleId: 'R1' }] }
  checkCaseDesign(pages[2], [c])
  v.value = 5
  assert.throws(() => checkCaseDesign(pages[2], [c]), /遗漏测试输入或预期/)
  c.expected[0].text = '符合预期'
  assert.throws(() => checkCaseDesign(pages[2], [c]), /具体结果/)
})

test('复核遗漏失败记录或刷新错误页签，不给通过', () => {
  const c = { expected: [{ id: 'E1', verification: { kind: 'visible', requiresReload: true } }] }
  const check = { expectedId: 'E1', toolCallId: 'ok', seq: 4, pageId: 1, predicate: 'visible', observed: true, passed: true }
  const state = { actions: [{ name: 'reload', seq: 1, ok: true, pageId: 2 }], checks: [check], finished: true,
    review: { stepsAdequate: true, expected: [{ expectedId: 'E1', adequate: true, checkIds: ['ok'] }] } }
  assert.equal(agentVerdict(c, state).result, 'INCONCLUSIVE')
  state.actions[0].pageId = 1
  assert.equal(agentVerdict(c, state).result, 'PASS')
  state.checks.push({ ...check, seq: 3, toolCallId: 'bad', passed: false })
  assert.equal(agentVerdict(c, state).result, 'INCONCLUSIVE')
  state.review.expected[0].checkIds.push('bad')
  assert.equal(agentVerdict(c, state).result, 'FAIL')
})

test('同一用例验证两条规则，按各自绑定预期归因，缺证据的规则不通过', () => {
  const trace = ['1','2','3'].map((id) => ({ ruleId: 'R' + id, caseIds: 'C', expectedIds: 'C/E' + id, mappingStatus: 'mapped' }))
  const coverage = { rules: trace.map(({ ruleId }) => ({ ruleId, status: '可执行' })) }
  const results = { C: { executionMode: 'agent', result: 'FAIL', completed: true,
    expected: [{ expectedId: 'E1', result: 'PASS' }, { expectedId: 'E2', result: 'FAIL' }] } }
  const outcomes = () => ruleVerdicts({ trace, coverage, results }).map((r) => r.verdict)
  assert.deepEqual(outcomes(), ['PASS', 'FAIL', 'INCONCLUSIVE'])
  results.C.completed = false
  assert.deepEqual(outcomes(), ['INCONCLUSIVE', 'FAIL', 'INCONCLUSIVE'])
})
