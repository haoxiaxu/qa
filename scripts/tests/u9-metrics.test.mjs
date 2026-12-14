import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeOutput } from '../../eval/scripts/normalize.mjs'
import { measureSample, METRIC_DEFS, METRICS_VERSION } from '../../eval/scripts/metrics.mjs'
import { actionCatalog } from '../../scripts/workflow/model.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const catalog = actionCatalog(ROOT)

function fixture() {
  return {
    sampleId: 'U9', document: { blocks: [{ id: 'B1', text: '需求描述' }] },
    index: { requirements: [{ id: 'REQ-1', blockId: 'B1', context: [] }], exclusions: [] },
    gold: {
      rules: { rules: [
        { goldRuleKey: 'G1', sourceBlock: 'B1', sourceQuote: '需求描述', condition: 'c1', expected: 'e1',
          basis: 'requirement', status: 'confirmed', expectedScenarioKeys: ['GS1'], expectedAssertionKeys: ['GA1'] },
        { goldRuleKey: 'G2', sourceBlock: 'B1', sourceQuote: '需求描述', condition: 'c2', expected: 'e2',
          basis: 'requirement', status: 'confirmed', expectedScenarioKeys: ['GS2'], expectedAssertionKeys: ['GA2'] }
      ] },
      plan: { scenarios: [
        { goldSceneKey: 'GS1', title: '正常', requirementIds: ['REQ-1'], ruleKeys: ['G1'], dimension: 'positive' },
        { goldSceneKey: 'GS2', title: '权限', requirementIds: ['REQ-1'], ruleKeys: ['G2'], dimension: 'permission' }
      ] },
      cases: { cases: [{ goldCaseKey: 'GC1', scenarioKey: 'GS1', ruleKeys: ['G1'], expectedKeys: ['GA1'],
        requirementIds: ['REQ-1'], assertType: 'ui.expect', weak: false }] },
      gaps: { gaps: [] },
      equivalence: { rules: { G1: ['R1'] }, scenarios: { GS1: ['SC1'] }, cases: { GC1: ['C1'] } }
    },
    output: {
      index: { requirements: [{ id: 'REQ-1', blockId: 'B1', context: [] }], exclusions: [] },
      rules: { rules: [{ id: 'R1', requirementId: 'REQ-1', sourceBlock: 'B1', sourceQuote: '需求描述',
        condition: 'c1', expected: 'e1', basis: 'requirement', status: 'confirmed' }] },
      plan: { scenarios: [{ id: 'SC1', reqs: ['REQ-1'], rules: ['R1'], dimension: 'positive' }], ruleGaps: [] },
      coverage: { rules: [{ ruleId: 'R1', requirementId: 'REQ-1', status: '可执行', checks: ['ui.expect'], scenarioIds: ['SC1'] }] },
      coverageMap: { cases: { C1: { scenarioId: 'SC1', assertType: 'ui.expect',
        expected: { E1: { check: 'ui.expect', ref: 'dialog.title', pred: 'textEquals', value: 'x' } } } } },
      models: [{ id: 'C1', module: '成果集市', reqs: ['REQ-1'], executionMode: 'agent', dimension: 'positive',
        steps: [{ id: 'S1', text: 'x', action: 'open.applyDialog' }],
        expected: [{ id: 'E1', text: 'x', verification: { kind: 'visible', targetHint: 'dialog.root' } }],
        assert: null }],
      gaps: { gaps: [] }, results: { cases: { C1: { result: 'PASS' } } }
    }
  }
}

function measure(mutate = () => {}) {
  const ctx = fixture()
  mutate(ctx)
  const candidate = normalizeOutput(ctx.output)
  return measureSample({ ...ctx, candidate, output: ctx.output, catalog })
}

test('U9 指标已登记，METRICS_VERSION 已升级', () => {
  for (const key of ['dimensionCoverage', 'scenarioRecall', 'humanRevisionRate', 'unverifiableExpectedCount']) {
    assert.ok(METRIC_DEFS[key], `${key} 未登记`)
  }
  assert.equal(METRICS_VERSION, '2026-12-13.1')
})

test('dimensionCoverage：只按 gold 显式维度算分母，缺覆盖得 1/2', () => {
  const result = measure()
  assert.equal(result.metrics.dimensionCoverage, 0.5)
  assert.deepEqual(result.details.dimensions.missing, ['G2/permission'])
  assert.equal(result.metrics.scenarioRecall, 0.5)
})

test('dimensionCoverage：场景声明了维度但没关联该规则，不算覆盖', () => {
  const result = measure((ctx) => {
    ctx.gold.plan.scenarios[0].dimension = 'permission'
    ctx.output.plan.scenarios[0].dimension = 'permission'
    ctx.output.plan.scenarios[0].rules = []
    ctx.output.models[0].dimension = 'permission'
  })
  // 旧的「场景匹配 + 声明维度」口径会算成覆盖；必须同时校验场景关联了匹配到的规则。
  assert.equal(result.metrics.dimensionCoverage, 0)
  assert.deepEqual(result.details.dimensions.missing, ['G1/permission', 'G2/permission'])
})

test('dimensionCoverage：gold 没有显式维度时不臆造分母（null）', () => {
  const result = measure((ctx) => { for (const scene of ctx.gold.plan.scenarios) delete scene.dimension })
  assert.equal(result.metrics.dimensionCoverage, null)
  assert.equal(result.details.dimensions.combinations, 0)
})

test('humanRevisionRate：只统计 AI 用例的实质性修订，manual 不计入分母', () => {
  const result = measure((ctx) => {
    ctx.output.models.push({ id: 'M1', module: '成果集市', reqs: ['REQ-1'], executionMode: 'manual', dimension: 'positive',
      steps: [{ id: 'S1', text: '人工执行' }], expected: [{ id: 'E1', text: '人工看' }], assert: null })
    ctx.output.coverageMap.cases.M1 = { scenarioId: 'SC1', assertType: 'manual', expected: {} }
    ctx.output.revisions = { revisions: [
      { caseId: 'C1', revisionType: 'SEMANTIC', changedFields: ['expected'], reason: '原预期无法验证' },
      { caseId: 'M1', revisionType: 'SEMANTIC', changedFields: ['steps'], reason: '人工执行调整' }
    ] }
  })
  assert.equal(result.metrics.humanRevisionRate, 1)
  assert.equal(result.details.cases.aiCases, 1)
  assert.equal(result.details.cases.semanticRevisions, 1)
})

test('humanRevisionRate：revisions.json 缺失记 null，空台账记 0；纯格式修订不算', () => {
  assert.equal(measure().metrics.humanRevisionRate, null)
  assert.equal(measure((ctx) => { ctx.output.revisions = { revisions: [] } }).metrics.humanRevisionRate, 0)
  const cosmetic = measure((ctx) => { ctx.output.revisions = { revisions: [{ caseId: 'C1', revisionType: 'COSMETIC', changedFields: ['title'] }] } })
  assert.equal(cosmetic.metrics.humanRevisionRate, 0)
})

test('unverifiableExpectedCount：script 缺 check、agent 缺 verification 都计数；manual 排除', () => {
  const result = measure((ctx) => {
    ctx.output.coverageMap.cases.C1 = { scenarioId: 'SC1', assertType: 'ui.expect', expected: { E1: { check: 'ui.expect' } } }
    ctx.output.models[0].expected = [{ id: 'E1', text: 'x' }]
    ctx.output.models.push({ id: 'M1', module: '成果集市', reqs: ['REQ-1'], executionMode: 'manual', dimension: 'positive',
      steps: [{ id: 'S1', text: '人工执行' }], expected: [{ id: 'E1', text: '人工看' }], assert: null })
    ctx.output.coverageMap.cases.M1 = { scenarioId: 'SC1', assertType: 'manual', expected: {} }
  })
  assert.equal(result.metrics.unverifiableExpectedCount, 1)
  assert.equal(result.details.cases.unverifiable[0].caseId, 'C1')
})

test('unverifiableExpectedCount：未注册的 ref 或谓词仍算不可验证', () => {
  const badRef = measure((ctx) => {
    ctx.output.models[0].executionMode = 'script'
    ctx.output.models[0].assert = { type: 'ui.expect', checks: [{ ref: 'not.registered', pred: 'textEquals', value: 'x' }] }
    ctx.output.models[0].expected = [{ id: 'E1', text: 'x', verifies: 'ui.expect', check: { ref: 'not.registered', pred: 'textEquals', value: 'x' } }]
  })
  assert.equal(badRef.metrics.unverifiableExpectedCount, 1)
  const badPred = measure((ctx) => {
    ctx.output.models[0].executionMode = 'script'
    ctx.output.models[0].assert = { type: 'ui.expect', checks: [{ ref: 'dialog.title', pred: 'notAPredicate', value: 'x' }] }
    ctx.output.models[0].expected = [{ id: 'E1', text: 'x', verifies: 'ui.expect', check: { ref: 'dialog.title', pred: 'notAPredicate', value: 'x' } }]
  })
  assert.equal(badPred.metrics.unverifiableExpectedCount, 1)
  const pageRef = measure((ctx) => {
    ctx.output.models[0].executionMode = 'script'
    ctx.output.models[0].assert = { type: 'ui.expect', checks: [{ ref: '@page', pred: 'urlEquals', value: '/market' }] }
    ctx.output.models[0].expected = [{ id: 'E1', text: 'x', verifies: 'ui.expect', check: { ref: '@page', pred: 'urlEquals', value: '/market' } }]
  })
  assert.equal(pageRef.metrics.unverifiableExpectedCount, 0)
})
