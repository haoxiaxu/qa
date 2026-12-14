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
import { normalizeOutput, matchGold, readJson, loadRunManifest } from '../scripts/normalize.mjs'
import { measureSample, auditPass, aggregate, aggregateWithCoverage, METRIC_DEFS, METRICS_VERSION } from '../scripts/metrics.mjs'
import { compareBaseline, goldDatasetHash, candidateRunHash, baselineUpdateRefusal } from '../scripts/evaluate.mjs'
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

test('等价关系：一个候选命中多条标准规则记为错误合并，不能算作任何一条的命中', () => {
  const matched = matchGold(['G1', 'G2'], { G1: ['RULE-1'], G2: ['RULE-1'] }, ['RULE-1'])
  assert.equal(matched.matched.size, 0, '归属不明的候选不能给任何一条标准规则记命中')
  assert.equal(matched.merged.length, 1)
  assert.equal(matched.merged[0].id, 'RULE-1')
  assert.deepEqual(matched.merged[0].goldKeys, ['G1', 'G2'])
  assert.deepEqual(matched.missing, ['G1', 'G2'])
  // 严格一对一：一个候选也只能用一次
  const oneToOne = matchGold(['G1', 'G2'], { G1: ['RULE-1'], G2: ['RULE-2'] }, ['RULE-1'])
  assert.equal(oneToOne.matched.size, 1)
  assert.deepEqual(oneToOne.missing, ['G2'])
  const missing = matchGold(['G1', 'G2'], { G1: ['RULE-1'] }, ['RULE-1'])
  assert.deepEqual(missing.missing, ['G2'])
  // 一条标准规则对应多个候选：第一个计入命中，其余记重复生成
  const duplicate = matchGold(['G1'], { G1: ['RULE-1', 'RULE-2'] }, ['RULE-1', 'RULE-2'])
  assert.equal(duplicate.matched.get('G1'), 'RULE-1')
  assert.equal(duplicate.duplicates.length, 1)
  assert.deepEqual(duplicate.duplicates[0].ids, ['RULE-2'])
})

test('汇总：比率宏平均、计数求和，缺测样本不拉低分母', () => {
  const metrics = aggregate([{ metrics: { ruleRecall: 1, unsourcedRules: 1 } }, { metrics: { ruleRecall: 0.5, unsourcedRules: 2 } },
    { metrics: { ruleRecall: null, unsourcedRules: 0 } }])
  assert.equal(metrics.ruleRecall, 0.75)
  assert.equal(metrics.unsourcedRules, 3)
  assert.equal(metrics.actionValidRate, null)
})

test('Baseline 对比：口径/指纹/样本清单不一致时拒绝比较，指标退化能逐条列出', () => {
  const hash = 'a'.repeat(64)
  const current = { datasetVersion: 'golden-v1', goldDatasetHash: hash, sampleIds: ['S01'], metrics: { ruleF1: 0.8 } }
  const drift = compareBaseline(current, { metricsVersion: 'old', datasetVersion: 'golden-v1', goldDatasetHash: hash, sampleIds: ['S01'], metrics: { ruleF1: 0.9 } })
  assert.match(drift.problems[0], /口径版本不一致/)
  const compared = compareBaseline(current, { metricsVersion: METRICS_VERSION, datasetVersion: 'golden-v1', goldDatasetHash: hash, sampleIds: ['S01'], metrics: { ruleF1: 0.9 } })
  assert.equal(compared.problems.length, 0)
  const regression = compared.rows.find((row) => row.key === 'ruleF1')
  assert.equal(regression.regressed, true)
  const improved = compareBaseline({ datasetVersion: 'golden-v1', goldDatasetHash: hash, sampleIds: ['S01'], metrics: { unsourcedRules: 0 } },
    { metricsVersion: METRICS_VERSION, datasetVersion: 'golden-v1', goldDatasetHash: hash, sampleIds: ['S01'], metrics: { unsourcedRules: 2 } })
  assert.equal(improved.rows.find((row) => row.key === 'unsourcedRules').regressed, false)
})

test('Baseline 边界：题面指纹不一致拒绝比较，部分样本不能与全量基准比', () => {
  const base = { metricsVersion: METRICS_VERSION, datasetVersion: 'golden-v1', sampleIds: ['S01', 'S02'], goldDatasetHash: 'a'.repeat(64), metrics: { ruleF1: 0.9 } }
  const changedGold = compareBaseline({ datasetVersion: 'golden-v1', goldDatasetHash: 'b'.repeat(64), sampleIds: ['S01', 'S02'], metrics: { ruleF1: 0.9 } }, base)
  assert.match(changedGold.problems.join('；'), /题面指纹不一致/)
  const partial = compareBaseline({ datasetVersion: 'golden-v1', goldDatasetHash: 'a'.repeat(64), sampleIds: ['S01'], metrics: { ruleF1: 0.9 } }, base)
  assert.match(partial.problems.join('；'), /样本清单不一致/)
  const noHash = compareBaseline({ datasetVersion: 'golden-v1', sampleIds: ['S01', 'S02'], metrics: { ruleF1: 0.9 } },
    { ...base, goldDatasetHash: '' })
  assert.match(noHash.problems.join('；'), /缺少题面指纹/)
  // 数值指标变成 null：报告测量缺失，不能静默跳过比较
  const missing = compareBaseline({ datasetVersion: 'golden-v1', goldDatasetHash: 'a'.repeat(64), sampleIds: ['S01', 'S02'], metrics: { ruleF1: null } }, base)
  assert.equal(missing.measurementGaps.length, 1)
  assert.equal(missing.measurementGaps[0].key, 'ruleF1')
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
      evidence: outRead('evidence.json'), results: outRead('results.json'), accepted: outRead('accepted.json') }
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

// ── PR 4A：映射独立复核的负向测试 ────────────────────────────────
// 每一条都是「表面看起来齐了，实际映射不真实」。只按 coverage-map 声明计算，
// 这些反例都会拿到满分；独立复核必须把它们全部抓出来。

function measureRaw(mutate = () => {}) {
  const raw = output()
  const goldCtx = gold()
  mutate({ raw, gold: goldCtx })
  const candidate = normalizeOutput(raw)
  return measureSample({ sampleId: 'T', document: document(), index: index(), gold: goldCtx, candidate, output: raw, catalog })
}

const gateCodes = (result) => result.details.mappingVerification.counts

test('映射造假：人工增加不存在的预期 E99 必须被硬阻断', () => {
  const result = measureRaw(({ raw }) => {
    raw.coverageMap.cases['MARKET-001'].expected.E99 = { check: 'ui.expect', ref: 'dialog.title', pred: 'textEquals', value: '意向确认' }
  })
  assert.ok(result.gates.some((gate) => gate.id === 'coverage-map-unverified'))
  assert.equal(gateCodes(result)['expected-missing'], 1)
})

test('映射造假：E1 绑定到不存在的规则 E99 必须失败', () => {
  const result = measureRaw(({ raw }) => { raw.coverageMap.cases['MARKET-001'].expected.E1.ruleId = 'RULE-9999-01' })
  assert.ok(result.gates.some((gate) => gate.id === 'coverage-map-unverified'))
  assert.equal(gateCodes(result)['rule-missing'], 1)
})

test('映射造假：E1 的 ref 被改成其他元素必须失败', () => {
  const result = measureRaw(({ raw }) => { raw.coverageMap.cases['MARKET-001'].expected.E1.ref = 'dialog.other' })
  assert.equal(gateCodes(result)['ref-mismatch'], 1)
})

test('映射造假：pred 被换成更弱的断言必须失败', () => {
  const result = measureRaw(({ raw }) => { raw.coverageMap.cases['MARKET-001'].expected.E1.pred = 'visible' })
  assert.equal(gateCodes(result)['pred-mismatch'], 1)
})

test('映射造假：value 被改掉必须失败（只比 ref/pred 挡不住）', () => {
  const result = measureRaw(({ raw }) => { raw.coverageMap.cases['MARKET-001'].expected.E1.value = '技术合作' })
  assert.equal(gateCodes(result)['value-mismatch'], 1)
})

test('映射造假：ruleId 被改成其他场景的规则必须失败', () => {
  const result = measureRaw(({ raw }) => {
    raw.rules.rules.push({ id: 'RULE-0002-01', requirementId: 'REQ-2', sourceBlock: 'B0002', sourceQuote: '另一条',
      condition: '另一条', expected: '另一个结果', basis: 'requirement', status: 'confirmed' })
    raw.plan.scenarios.push({ id: 'SCENE-002', reqs: ['REQ-2'], rules: ['RULE-0002-01'], checks: [{ ruleId: 'RULE-0002-01', check: 'ui.expect', status: '可执行' }] })
    raw.coverage.rules.push({ ruleId: 'RULE-0002-01', requirementId: 'REQ-2', status: '可执行', checks: ['ui.expect'] })
    raw.coverageMap.cases['MARKET-001'].expected.E1.ruleId = 'RULE-0002-01'
  })
  assert.equal(gateCodes(result)['rule-out-of-scenario'], 1)
})

test('映射造假：规则没有真实预期，coverage-map 却声称已覆盖必须失败', () => {
  const result = measureRaw(({ raw }) => {
    raw.rules.rules.push({ id: 'RULE-0001-02', requirementId: 'REQ-1', sourceBlock: 'B0001', sourceQuote: '弹出意向确认',
      condition: '打开弹窗', expected: '弹窗标题正确', basis: 'requirement', status: 'confirmed' })
    raw.plan.scenarios[0].rules.push('RULE-0001-02')
    raw.plan.scenarios[0].checks.push({ ruleId: 'RULE-0001-02', check: 'ui.expect', status: '可执行' })
    raw.coverage.rules.push({ ruleId: 'RULE-0001-02', requirementId: 'REQ-1', status: '可执行', checks: ['ui.expect'] })
    // 多规则场景必须显式声明归属：E1 只验规则 01，规则 02 没有任何真实预期
    raw.coverageMap.cases['MARKET-001'].expected.E1.ruleId = 'RULE-0001-01'
  })
  assert.equal(gateCodes(result)['executable-unbound'], 1)
  assert.ok(result.gates.some((gate) => gate.id === 'coverage-map-unverified'))
})

test('错误合并不能得到满分：P/R/F1 必须同时下降', () => {
  const result = measureRaw(({ raw, gold: goldCtx }) => {
    goldCtx.rules.rules.push({ goldRuleKey: 'G2', sourceBlock: 'B0001', sourceQuote: '点击我要应用',
      condition: '点击我要应用', expected: '另一条规定', basis: 'requirement', status: 'confirmed',
      expectedScenarioKeys: ['GS1'], expectedAssertionKeys: ['GA1'] })
    goldCtx.equivalence.rules.G2 = ['RULE-0001-01']
  })
  assert.equal(result.metrics.mergedRules, 1)
  assert.equal(result.metrics.rulePrecision, 0)
  assert.equal(result.metrics.ruleRecall, 0)
  assert.equal(result.metrics.ruleF1, 0)
})

test('场景合并与用例合并必须被分别发现', () => {
  const result = measureRaw(({ gold: goldCtx }) => {
    goldCtx.plan.scenarios.push({ goldSceneKey: 'GS2', title: '另一个场景', requirementIds: ['REQ-1'], ruleKeys: ['G1'] })
    goldCtx.equivalence.scenarios.GS2 = ['SCENE-001']
    goldCtx.cases.cases.push({ goldCaseKey: 'GC2', scenarioKey: 'GS2', ruleKeys: ['G1'], expectedKeys: ['GA1'],
      requirementIds: ['REQ-1'], assertType: 'ui.expect', weak: false })
    goldCtx.equivalence.cases.GC2 = ['MARKET-001']
  })
  assert.equal(result.metrics.mergedScenarios, 1)
  assert.equal(result.metrics.mergedCases, 1)
  assert.ok(result.failures.some((item) => item.includes('场景 SCENE-001 被错误合并')))
  assert.ok(result.failures.some((item) => item.includes('用例 MARKET-001 被错误合并')))
})

test('ruleCoverage 必须验证「标准规则 → 候选规则 → 候选场景」全链路', () => {
  // 标准规则映射到候选规则，但候选规则不在任何匹配场景里：场景存在不等于规则被覆盖
  const result = measureRaw(({ gold: goldCtx, raw }) => {
    goldCtx.plan.scenarios[0].ruleKeys = ['G1']
    raw.plan.scenarios[0].rules = []
  })
  assert.ok(result.metrics.ruleCoverage < 1, '候选规则没落进场景时，规则覆盖率不能是 1')
  // 候选规则根本没被匹配上，也不能算覆盖
  const noRule = measureRaw(({ raw }) => { raw.rules.rules = [] })
  assert.equal(noRule.metrics.ruleCoverage, 0)
})

test('capabilityGapAccuracy 不能靠「场景对上」或「规则对上」单边命中', () => {
  const gapGold = (goldCtx) => {
    goldCtx.gaps.gaps = [{ goldSceneKey: 'GS1', ruleKeys: ['G1'], kind: 'missingCapability', requiredCapability: 'x' }]
  }
  const sameSceneWrongRule = measureRaw(({ gold: goldCtx, raw }) => {
    gapGold(goldCtx)
    raw.gaps.gaps = [{ scenarioId: 'SCENE-001', ruleIds: ['RULE-9999-01'], kind: 'missingCapability' }]
  })
  assert.equal(sameSceneWrongRule.metrics.capabilityGapAccuracy, 0, '场景对但规则不对，不能算命中')
  const sameRuleWrongScene = measureRaw(({ gold: goldCtx, raw }) => {
    gapGold(goldCtx)
    raw.gaps.gaps = [{ scenarioId: 'SCENE-999', ruleIds: ['RULE-0001-01'], kind: 'missingCapability' }]
  })
  assert.equal(sameRuleWrongScene.metrics.capabilityGapAccuracy, 0, '规则对但场景不对，不能算命中')
  const both = measureRaw(({ gold: goldCtx, raw }) => {
    gapGold(goldCtx)
    raw.gaps.gaps = [{ scenarioId: 'SCENE-001', ruleIds: ['RULE-0001-01'], kind: 'missingCapability' }]
  })
  assert.equal(both.metrics.capabilityGapAccuracy, 1)
})

test('缺少必需候选文件必须硬阻断，而不是把缺测算成满分', () => {
  const result = measureRaw(({ raw }) => { delete raw.gaps })
  assert.ok(result.gates.some((gate) => gate.id === 'output-file-missing'))
  assert.deepEqual(result.details.missingFiles, ['capability-gaps.json'])
})

test('指标分母：每个指标报告实际参与计算的样本数，缺测不能被忽略', () => {
  const withCoverage = aggregateWithCoverage([
    { metrics: { ruleF1: 1 } }, { metrics: { ruleF1: null } }, { metrics: { ruleF1: 0 } }
  ], 3)
  assert.equal(withCoverage.metrics.ruleF1, 0.5)
  assert.equal(withCoverage.coverage.ruleF1.measured, 2)
  assert.equal(withCoverage.coverage.ruleF1.total, 3)
  assert.equal(withCoverage.coverage.ruleF1.complete, false)
  assert.equal(withCoverage.coverage.rulePrecision.measured, 0)
})

// ── PR 4A / A4-A6：指纹、运行清单与样本清单 ─────────────────────

function tempDataset(name = 'ctx') {
  // mkdtemp 不会创建中间目录：CI 全新工作区没有 .tmp-verify，必须先建父目录。
  const parent = path.join(ROOT, '.tmp-verify')
  fs.mkdirSync(parent, { recursive: true })
  const root = fs.mkdtempSync(path.join(parent, `${name}-`))
  const base = path.join(root, 'eval/datasets/tmp')
  fs.mkdirSync(path.join(base, 'cases/S01'), { recursive: true })
  fs.mkdirSync(path.join(base, 'expected/S01'), { recursive: true })
  fs.mkdirSync(path.join(base, 'outputs/r1/S01'), { recursive: true })
  fs.writeFileSync(path.join(base, 'dataset.json'), JSON.stringify({ datasetVersion: 'tmp', defaultRun: 'r1', samples: [{ id: 'S01' }] }))
  fs.writeFileSync(path.join(base, 'cases/S01/document.json'), JSON.stringify({ blocks: [] }))
  fs.writeFileSync(path.join(base, 'expected/S01/expected-rules.json'), JSON.stringify({ rules: [] }))
  fs.writeFileSync(path.join(base, 'outputs/r1/S01/rules.json'), JSON.stringify({ rules: [] }))
  return { root, base }
}

test('题面指纹只覆盖标准答案与输入：改候选输出不变，改标准答案必须变', () => {
  const { base } = tempDataset('hash')
  const before = goldDatasetHash(base)
  fs.writeFileSync(path.join(base, 'outputs/r1/S01/rules.json'), JSON.stringify({ rules: [{ id: 'X' }] }))
  assert.equal(goldDatasetHash(base), before, '换一份候选输出不能算换题')
  fs.writeFileSync(path.join(base, 'expected/S01/expected-rules.json'), JSON.stringify({ rules: [{ goldRuleKey: 'G1' }] }))
  assert.notEqual(goldDatasetHash(base), before, '改标准答案必须让题面指纹变化')
})

test('答卷指纹覆盖 run 目录全部文件，但排除 run-manifest.json 自身', () => {
  const { base } = tempDataset('runhash')
  const dir = path.join(base, 'outputs/r1')
  const before = candidateRunHash(base, 'r1')
  fs.writeFileSync(path.join(dir, 'run-manifest.json'), JSON.stringify({ runId: 'r1' }))
  assert.equal(candidateRunHash(base, 'r1'), before, '清单自身不能参与指纹，否则永远无法自证')
  fs.writeFileSync(path.join(dir, 'S01/evidence.json'), JSON.stringify({ items: [] }))
  assert.notEqual(candidateRunHash(base, 'r1'), before)
})

test('运行清单：Prompt 版本来自历史记录，缺失或错配时明确标注元数据不完整', () => {
  const { root, base } = tempDataset('manifest')
  const dir = path.join(base, 'outputs/r1')
  fs.writeFileSync(path.join(dir, 'run-manifest.json'), JSON.stringify({
    schemaVersion: 1, runId: 'r1', datasetVersion: 'tmp', provider: 'deepseek', model: 'deepseek-flash',
    promptVersions: { scope: '2026-01-01.1', rules: '2026-01-01.2', planner: '2026-01-01.1', generator: '2026-01-01.3' }
  }))
  const ok = loadRunManifest({ root, datasetVersion: 'tmp', runId: 'r1' })
  assert.deepEqual(ok.problems, [])
  assert.equal(ok.manifest.promptVersions.generator, '2026-01-01.3')
  const missing = loadRunManifest({ root, datasetVersion: 'tmp', runId: 'r2' })
  assert.match(missing.problems[0], /缺少运行清单/)
  fs.writeFileSync(path.join(dir, 'run-manifest.json'), JSON.stringify({
    schemaVersion: 1, runId: 'r9', datasetVersion: 'tmp', provider: 'deepseek', model: 'm',
    promptVersions: { scope: 'a', rules: 'b', planner: 'c', generator: 'd' }
  }))
  const mismatch = loadRunManifest({ root, datasetVersion: 'tmp', runId: 'r1' })
  assert.match(mismatch.problems.join('；'), /runId=r9 与目标 run r1 不一致/)
})

test('Baseline 更新四道闸门：署名、硬阻断、部分样本、元数据缺失都必须拒绝', () => {
  const clean = { approvedBy: '张三' }
  assert.equal(baselineUpdateRefusal(clean), '')
  assert.match(baselineUpdateRefusal({}), /approved-by/)
  assert.match(baselineUpdateRefusal({ ...clean, gates: [{ id: 'x' }] }), /硬阻断/)
  assert.match(baselineUpdateRefusal({ ...clean, partial: true }), /部分样本/)
  assert.match(baselineUpdateRefusal({ ...clean, metadataProblems: ['缺少运行清单'] }), /元数据不完整/)
})

test('运行清单与基准记录可追溯到模型与 Prompt 组合', () => {
  const baseline = readJson(path.join(ROOT, 'eval/baselines/approved-v1.json'))
  assert.equal(baseline.schemaVersion, 2)
  assert.ok(baseline.goldDatasetHash && baseline.candidateRunHash)
  assert.deepEqual([...baseline.sampleIds].sort(), [...readJson(path.join(DATASET, 'dataset.json')).samples.map((item) => item.id)].sort())
  assert.match(baseline.promptVersionKey, /^scope@.+\+rules@.+\+planner@.+\+generator@/)
  assert.ok(Array.isArray(baseline.history), 'Baseline 必须保留历史记录')
  assert.ok(baseline.history.length >= 1)
  assert.ok(baseline.history[0].metricsVersion, '历史条目要写明当时的口径版本')
})

// ── PR 4B / B6-B7：多模态样本与指标 ─────────────────────────────

test('Golden Dataset 至少 20 个样本，其中不少于 8 个多模态样本', () => {
  const dataset = readJson(path.join(DATASET, 'dataset.json'))
  assert.ok(dataset.samples.length >= 20, `样本数 ${dataset.samples.length} < 20`)
  const multimodal = dataset.multimodalSamples || []
  assert.ok(multimodal.length >= 8, `多模态样本 ${multimodal.length} < 8`)
  assert.deepEqual([...multimodal].sort(), [...(dataset.pendingHumanReview || [])].sort(),
    '草案标准答案必须在数据集里显式登记，不能静默当成已确认')
})

test('每个多模态样本都有证据标准答案、候选 evidence.json 与规则 evidenceRefs', () => {
  const dataset = readJson(path.join(DATASET, 'dataset.json'))
  for (const id of dataset.multimodalSamples || []) {
    const goldEvidence = readJson(path.join(DATASET, 'expected', id, 'expected-evidence.json'))
    assert.ok(goldEvidence.items.length > 0, `${id} 缺少证据标准答案`)
    const rules = readJson(path.join(DATASET, 'expected', id, 'expected-rules.json')).rules
    // 表格样本依赖的是结构化单元格，不标 imageDependent，但必须引用证据。
    assert.ok(rules.some((rule) => rule.imageDependent === true || (rule.evidenceRefs || []).length),
      `${id} 没有任何视觉/表格证据引用`)
    const evidence = readJson(path.join(DATASET, 'outputs', dataset.defaultRun, id, 'evidence.json'))
    assert.ok(evidence.items.length > 0, `${id} 候选输出没有 evidence.json`)
    const candidateRules = readJson(path.join(DATASET, 'outputs', dataset.defaultRun, id, 'rules.json')).rules
    assert.ok(candidateRules.some((rule) => (rule.evidenceRefs || []).length), `${id} 的候选规则没有引用任何证据`)
    // 证据引用必须指向真实存在的证据编号
    const ids = new Set(evidence.items.map((item) => item.evidenceId))
    for (const rule of candidateRules) for (const ref of rule.evidenceRefs || []) {
      assert.ok(ids.has(ref.evidenceId), `${id} 规则 ${rule.id} 引用了不存在的证据 ${ref.evidenceId}`)
    }
  }
})

test('多模态指标在默认运行上可算，且不是「全 100 分」', () => {
  const dataset = readJson(path.join(DATASET, 'dataset.json'))
  const results = dataset.samples.filter((sample) => (dataset.multimodalSamples || []).includes(sample.id)).map((sample) => {
    const read = (file) => readJson(path.join(DATASET, 'cases', sample.id, file))
    const goldRead = (file) => readJson(path.join(DATASET, 'expected', sample.id, file), { optional: true })
    const outRead = (file) => readJson(path.join(DATASET, 'outputs', dataset.defaultRun, sample.id, file), { optional: true })
    const raw = { index: outRead('index.json'), rules: outRead('rules.json'), plan: outRead('plan.json'), coverage: outRead('coverage-plan.json'),
      coverageMap: outRead('coverage-map.json'), models: outRead('models.json'), gaps: outRead('capability-gaps.json'),
      evidence: outRead('evidence.json'), results: outRead('results.json'), accepted: outRead('accepted.json') }
    return measureSample({ sampleId: sample.id, document: read('document.json'), index: read('index.json'),
      gold: { rules: goldRead('expected-rules.json'), plan: goldRead('expected-plan.json'), cases: goldRead('expected-cases.json'),
        gaps: goldRead('expected-gaps.json'), equivalence: goldRead('equivalence.json'), evidence: goldRead('expected-evidence.json') },
      candidate: normalizeOutput(raw), output: raw, catalog })
  })
  const metrics = aggregate(results)
  for (const key of ['imageEvidenceCoverage', 'imageDependencyAccuracy', 'ocrTextAccuracy', 'visualFactSourceAccuracy',
    'imageAnalysisFailureDetectionRate', 'evidenceRefCompleteness', 'imageRuleLinkAccuracy']) {
    assert.ok(typeof metrics[key] === 'number', `${key} 应当可算，实际 ${metrics[key]}`)
  }
  assert.ok(metrics.imageEvidenceCoverage < 1, '样本里故意留了缺图/低清晰度，覆盖率不该是 1')
  assert.ok(metrics.ocrTextAccuracy < 1, 'OCR 故意漏字，准确率不该是 1')
})

test('指标台账为每个多模态指标写明公式与分母', () => {
  const multimodal = Object.entries(METRIC_DEFS).filter(([, def]) => def.group === 'F.多模态')
  assert.equal(multimodal.length, 9)
  for (const [key, def] of multimodal) {
    assert.ok(def.formula && def.denominator, `${key} 缺少公式或分母说明`)
  }
})

test('基准记录草案标准答案与显式确认状态', () => {
  const baseline = readJson(path.join(ROOT, 'eval/baselines/approved-v1.json'))
  assert.ok(Array.isArray(baseline.pendingGoldApproval))
  assert.ok(baseline.pendingGoldApproval.length >= 8)
  assert.match(baseline.goldAcknowledgement, /显式确认/)
  assert.equal(baseline.sampleIds.length, 20)
})
