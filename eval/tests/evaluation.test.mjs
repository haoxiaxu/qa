/**
 * 评测体系自测：不依赖模型、不依赖被测环境，全部在内存里构造反例。
 *
 * 这组测试要证明的不是「评测跑得通」，而是「评测抓得住问题」：
 * 每一条硬阻断都至少有一个反例能把它触发，否则门禁只是一行日志。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeOutput, matchGold, readJson } from '../scripts/normalize.mjs'
import { measureSample, auditPass, aggregate, METRICS_VERSION } from '../scripts/metrics.mjs'
import { compareBaseline } from '../scripts/evaluate.mjs'
import { actionCatalog } from '../../scripts/workflow/model.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DATASET = path.join(ROOT, 'eval/datasets/golden-v1')
const catalog = actionCatalog(ROOT)

const gold = () => ({
  rules: { rules: [{ goldRuleKey: 'G1', sourceBlock: 'B0001', sourceQuote: '点击我要应用', condition: '点击我要应用',
    expected: '弹出意向确认', basis: 'requirement', status: 'confirmed', expectedScenarioKeys: ['GS1'], expectedAssertionKeys: ['GA1'] }] },
  plan: { scenarios: [{ goldSceneKey: 'GS1', title: '弹窗', requirementIds: ['REQ-1'], ruleKeys: ['G1'] }] },
  cases: { cases: [{ goldCaseKey: 'GC1', scenarioKey: 'GS1', ruleKeys: ['G1'], expectedKeys: ['GA1'], requirementIds: ['REQ-1'], assertType: 'ui.expect', weak: false }] },
  gaps: { gaps: [] },
  equivalence: { rules: { G1: ['RULE-0001-01'] }, scenarios: { GS1: ['SCENE-001'] }, cases: { GC1: ['MARKET-001'] } }
})

const output = () => ({
  index: { requirements: [{ id: 'REQ-1', blockId: 'B0001', context: [] }], exclusions: [] },
  rules: { rules: [{ id: 'RULE-0001-01', requirementId: 'REQ-1', sourceBlock: 'B0001', sourceQuote: '点击我要应用',
    condition: '点击我要应用', expected: '弹出意向确认', basis: 'requirement', status: 'confirmed' }] },
  plan: { scenarios: [{ id: 'SCENE-001', reqs: ['REQ-1'], rules: ['RULE-0001-01'],
    checks: [{ ruleId: 'RULE-0001-01', check: 'ui.expect', status: '可执行' }] }], ruleGaps: [] },
  coverage: { rules: [{ ruleId: 'RULE-0001-01', requirementId: 'REQ-1', status: '可执行', checks: ['ui.expect'], scenarioIds: ['SCENE-001'] }] },
  coverageMap: { cases: { 'MARKET-001': { scenarioId: 'SCENE-001', assertType: 'ui.expect',
    expected: { E1: { check: 'ui.expect', ref: 'dialog.title', pred: 'textEquals', value: '意向确认' } } } } },
  models: [{ id: 'MARKET-001', module: '成果集市', reqs: ['REQ-1'],
    steps: [{ id: 'S1', text: '打开意向确认', action: 'open.applyDialog' }],
    expected: [{ id: 'E1', text: '弹窗标题正确', check: { ref: 'dialog.title', pred: 'textEquals', value: '意向确认' } }], assert: { type: 'ui.expect' } }],
  gaps: { gaps: [] },
  results: { cases: { 'MARKET-001': { result: 'PASS' } } }
})

const document = () => ({ blocks: [{ id: 'B0001', text: '需求描述 | 点击我要应用弹出意向确认' }] })
const index = () => ({ requirements: [{ id: 'REQ-1', blockId: 'B0001', context: [] }], exclusions: [] })

function measure(mutate = () => {}) {
  const candidate = normalizeOutput(output())
  const ctx = { sampleId: 'T', document: document(), index: index(), gold: gold(), candidate, output: output(), catalog }
  mutate(ctx)
  return measureSample(ctx)
}

test('基线样本零硬阻断：结构与语义指标同时可算，规则结论可复现', () => {
  const result = measure()
  assert.deepEqual(result.gates, [])
  assert.equal(result.metrics.rulePrecision, 1)
  assert.equal(result.metrics.ruleRecall, 1)
  assert.equal(result.metrics.traceCompleteness, 1)
  assert.equal(result.metrics.schemaValidRate, 1)
  assert.equal(result.metrics.falsePassCount, 0)
  assert.equal(result.details.trace.verdicts[0].verdict, 'PASS')
})

test('硬阻断：无来源规则（sourceQuote 不在原文块里）', () => {
  const result = measure((ctx) => { ctx.candidate.rules[0].sourceQuote = '原文里没有这句话' })
  assert.ok(result.gates.some((gate) => gate.id === 'unsourced-rule'))
  assert.equal(result.metrics.unsourcedRules, 1)
})

test('硬阻断：inference 被标成 confirmed', () => {
  const result = measure((ctx) => { ctx.candidate.rules[0].basis = 'inference' })
  assert.ok(result.gates.some((gate) => gate.id === 'inference-confirmed'))
})

test('硬阻断：依赖未解析图片的规则被标 confirmed', () => {
  const result = measure((ctx) => {
    ctx.candidate.rules[0].imageEvidence = { blockId: 'B0001', hasImage: true, analyzed: false, dependent: true }
  })
  assert.ok(result.gates.some((gate) => gate.id === 'image-confirmed'))
})

test('硬阻断：待确认的规则被覆盖表标成可执行', () => {
  const result = measure((ctx) => {
    ctx.candidate.rules[0].status = 'toConfirm'
    ctx.candidate.rules[0].reason = '图片未解析'
  })
  assert.ok(result.gates.some((gate) => gate.id === 'unconfirmed-executable'))
  assert.equal(result.metrics.unconfirmedExecutable, 1)
})

test('硬阻断：规则没有覆盖行 = 追溯断裂', () => {
  const result = measure((ctx) => { ctx.candidate.coverage = [] })
  assert.ok(result.gates.some((gate) => gate.id === 'trace-break'))
  assert.equal(result.metrics.traceBreaks, 1)
})

test('硬阻断：多规则场景里可执行规则没有绑定预期', () => {
  const result = measure((ctx) => {
    ctx.candidate.rules.push({ id: 'RULE-0001-02', requirementId: 'REQ-1', sourceBlock: 'B0001', sourceQuote: '弹出意向确认',
      condition: '打开弹窗', expected: '弹窗标题正确', basis: 'requirement', status: 'confirmed' })
    ctx.candidate.scenarios[0].rules.push('RULE-0001-02')
    ctx.candidate.scenarios[0].checks.push({ ruleId: 'RULE-0001-02', check: 'ui.expect', status: '可执行' })
    ctx.candidate.coverage.push({ ruleId: 'RULE-0001-02', requirementId: 'REQ-1', status: '可执行', checks: ['ui.expect'], scenarioIds: ['SCENE-001'] })
    // 显式把 E1 绑给规则 01：规则 02 就变成「标了可执行却没有预期」
    ctx.candidate.cases[0].declared.E1.ruleId = 'RULE-0001-01'
  })
  assert.ok(result.gates.some((gate) => gate.id === 'assertion-mapping'))
  assert.deepEqual(result.details.cases.unmappedExecutable, ['RULE-0001-02'])
})

test('硬阻断：断言被静默削弱（标准答案两条预期，候选只剩一条弱谓词）', () => {
  const result = measure((ctx) => {
    ctx.gold.cases.cases[0].expectedKeys = ['GA1', 'GA2']
    ctx.candidate.cases[0].declared.E1.pred = 'visible'
  })
  assert.ok(result.gates.some((gate) => gate.id === 'assertion-weakened'))
})

test('硬阻断：人工接受的缺口被算成通过', () => {
  const result = measure((ctx) => { ctx.candidate.accepted = { 'RULE-0001-01': true } })
  assert.ok(result.gates.some((gate) => gate.id === 'accepted-gap-as-pass'))
})

test('错误 PASS 复核：结论说 PASS 但用例没跑过，必须被抓住', () => {
  const verdicts = [{ ruleId: 'R1', verdict: 'PASS', caseIds: 'MARKET-001' }, { ruleId: 'R2', verdict: 'PASS', caseIds: '' }]
  const audit = auditPass(verdicts, {})
  assert.equal(audit.pass, 2)
  assert.equal(audit.falsePass.length, 2)
  assert.equal(audit.notRunAsPass.length, 1, '只有绑定了用例的 PASS 才算「未执行被统计为 PASS」')
  const ok = auditPass(verdicts, { 'MARKET-001': { result: 'PASS' } })
  assert.equal(ok.falsePass.length, 1, '没有绑定用例的 PASS 仍然算错误 PASS')
})

test('等价关系：一个候选命中多条标准规则记为错误合并，不能只算 Recall', () => {
  const matched = matchGold(['G1', 'G2'], { G1: ['RULE-1'], G2: ['RULE-1'] }, ['RULE-1'])
  assert.equal(matched.matched.size, 2)
  assert.equal(matched.merged.length, 1)
  assert.equal(matched.merged[0].id, 'RULE-1')
  const missing = matchGold(['G1', 'G2'], { G1: ['RULE-1'] }, ['RULE-1'])
  assert.deepEqual(missing.missing, ['G2'])
})

test('汇总：比率宏平均、计数求和，缺测样本不拉低分母', () => {
  const metrics = aggregate([{ metrics: { ruleRecall: 1, unsourcedRules: 1 } }, { metrics: { ruleRecall: 0.5, unsourcedRules: 2 } },
    { metrics: { ruleRecall: null, unsourcedRules: 0 } }])
  assert.equal(metrics.ruleRecall, 0.75)
  assert.equal(metrics.unsourcedRules, 3)
  assert.equal(metrics.actionValidRate, null)
})

test('Baseline 对比：口径版本不一致时拒绝比较，指标退化能逐条列出', () => {
  const current = { datasetVersion: 'golden-v1', metrics: { ruleF1: 0.8 } }
  const drift = compareBaseline(current, { metricsVersion: 'old', datasetVersion: 'golden-v1', metrics: { ruleF1: 0.9 } })
  assert.match(drift.problems[0], /口径版本不一致/)
  const compared = compareBaseline(current, { metricsVersion: METRICS_VERSION, datasetVersion: 'golden-v1', metrics: { ruleF1: 0.9 } })
  assert.equal(compared.problems.length, 0)
  const regression = compared.rows.find((row) => row.key === 'ruleF1')
  assert.equal(regression.regressed, true)
  const improved = compareBaseline({ datasetVersion: 'golden-v1', metrics: { unsourcedRules: 0 } },
    { metricsVersion: METRICS_VERSION, datasetVersion: 'golden-v1', metrics: { unsourcedRules: 2 } })
  assert.equal(improved.rows.find((row) => row.key === 'unsourcedRules').regressed, false)
})

// ── 数据集完整性：标准答案本身必须自洽，否则评测结论没有意义 ──────────

test('Golden Dataset：样本文件齐全、标准编号唯一、等价关系指向真实编号', () => {
  const dataset = readJson(path.join(DATASET, 'dataset.json'))
  assert.ok(dataset.samples.length >= 10, '首批至少 10 个样本')
  for (const sample of dataset.samples) {
    const inputDir = path.join(DATASET, 'cases', sample.id)
    const goldDir = path.join(DATASET, 'expected', sample.id)
    const outDir = path.join(DATASET, 'outputs', dataset.defaultRun, sample.id)
    for (const file of ['document.json', 'index.json']) assert.ok(fs.existsSync(path.join(inputDir, file)), `${sample.id} 缺 ${file}`)
    for (const file of ['expected-rules.json', 'expected-plan.json', 'expected-cases.json', 'expected-gaps.json', 'equivalence.json']) {
      assert.ok(fs.existsSync(path.join(goldDir, file)), `${sample.id} 缺 ${file}`)
    }
    for (const file of ['rules.json', 'plan.json', 'coverage-plan.json', 'coverage-map.json', 'models.json']) {
      assert.ok(fs.existsSync(path.join(outDir, file)), `${sample.id} 缺候选输出 ${file}`)
    }
    const rules = readJson(path.join(goldDir, 'expected-rules.json')).rules
    const keys = rules.map((rule) => rule.goldRuleKey)
    assert.equal(new Set(keys).size, keys.length, `${sample.id} 标准规则编号重复`)
    const scenes = readJson(path.join(goldDir, 'expected-plan.json')).scenarios.map((scene) => scene.goldSceneKey)
    assert.equal(new Set(scenes).size, scenes.length, `${sample.id} 标准场景编号重复`)
    const equivalence = readJson(path.join(goldDir, 'equivalence.json'))
    for (const key of Object.keys(equivalence.rules || {})) assert.ok(keys.includes(key), `${sample.id} 等价关系引用了不存在的标准规则 ${key}`)
    for (const key of Object.keys(equivalence.scenarios || {})) assert.ok(scenes.includes(key), `${sample.id} 等价关系引用了不存在的标准场景 ${key}`)
    // 候选侧自洽：coverage-map 的 ruleId / models 必须真实存在
    const genRules = new Set(readJson(path.join(outDir, 'rules.json')).rules.map((rule) => rule.id))
    const coverage = readJson(path.join(outDir, 'coverage-plan.json')).rules
    for (const row of coverage) assert.ok(genRules.has(row.ruleId), `${sample.id} 覆盖表引用了不存在的规则 ${row.ruleId}`)
    const map = readJson(path.join(outDir, 'coverage-map.json')).cases
    const models = new Set(readJson(path.join(outDir, 'models.json')).map((item) => item.id))
    for (const [caseId, entry] of Object.entries(map)) {
      assert.ok(models.has(caseId), `${sample.id} coverage-map 的 ${caseId} 没有对应用例模型`)
      for (const [expectedId, item] of Object.entries(entry.expected || {})) {
        if (item.ruleId) assert.ok(genRules.has(item.ruleId), `${sample.id} ${caseId}/${expectedId} 绑定了不存在的规则 ${item.ruleId}`)
      }
    }
  }
})

test('Golden Dataset：默认运行无硬阻断，且指标不是「全 100 分」', () => {
  const dataset = readJson(path.join(DATASET, 'dataset.json'))
  const results = dataset.samples.map((sample) => {
    const read = (file) => readJson(path.join(DATASET, 'cases', sample.id, file))
    const goldRead = (file) => readJson(path.join(DATASET, 'expected', sample.id, file))
    const outRead = (file) => readJson(path.join(DATASET, 'outputs', dataset.defaultRun, sample.id, file), { optional: true })
    const raw = { index: outRead('index.json'), rules: outRead('rules.json'), plan: outRead('plan.json'), coverage: outRead('coverage-plan.json'),
      coverageMap: outRead('coverage-map.json'), models: outRead('models.json'), gaps: outRead('capability-gaps.json'),
      results: outRead('results.json'), accepted: outRead('accepted.json') }
    return measureSample({ sampleId: sample.id, document: read('document.json'), index: read('index.json'),
      gold: { rules: goldRead('expected-rules.json'), plan: goldRead('expected-plan.json'), cases: goldRead('expected-cases.json'),
        gaps: goldRead('expected-gaps.json'), equivalence: goldRead('equivalence.json') },
      candidate: normalizeOutput(raw), output: raw, catalog })
  })
  const gates = results.flatMap((item) => item.gates)
  assert.deepEqual(gates, [], `默认运行不应有硬阻断：${JSON.stringify(gates)}`)
  const metrics = aggregate(results)
  assert.ok(metrics.ruleRecall < 1, '样本里故意留了漏规则，Recall 不应是 1（否则说明指标没生效）')
  assert.ok(metrics.mergedRules >= 1, '样本里故意留了错误合并，必须被统计出来')
  assert.ok(metrics.traceCompleteness < 1, '样本里故意留了漏场景，追溯完整率不应是 1')
})
