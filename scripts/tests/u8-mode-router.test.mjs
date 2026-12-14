import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { normalizeCaseModel } from '../../src/domain/case-model.mjs'
import { scriptMappable, suggestMode, routeModes, main as routeMain, historyRuns } from '../workflow/mode-router.mjs'
import { convertAgentCase, convertCases, main as convertMain } from '../workflow/contract-to-script.mjs'

const root = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(root, { recursive: true })
const temp = () => fs.mkdtempSync(path.join(root, 'u8-'))

function agentCase(overrides = {}) {
  return {
    schemaVersion: 3, id: 'AI-001', module: 'AI助手', title: '申请入口可用', reqs: ['REQ-1'], tier: 'ui', prio: 'P1',
    dimension: 'positive', executionMode: 'agent', sideEffects: 'read', identity: 'admin',
    preconditions: [], inputs: [],
    steps: [{ id: 'S1', text: 'open.applyDialog' }],
    expected: [{ id: 'E1', text: '弹窗出现', verification: { kind: 'visible', targetHint: 'dialog.root' } }],
    ...overrides
  }
}

function history(result, times) {
  return Array.from({ length: times }, (_, index) => ({ runId: `R${index + 1}`, cases: { 'AI-001': { result } } }))
}

test('U8 模式建议：无历史走 agent，重复稳定且契约可映射走 script', () => {
  const fresh = suggestMode(agentCase(), { runs: [] })
  assert.equal(fresh.suggestedMode, 'agent')
  assert.equal(fresh.needsReview, true)
  assert.match(fresh.reason, /没有历史执行记录/)

  const stable = suggestMode(agentCase(), { runs: history('PASS', 3) })
  assert.equal(stable.suggestedMode, 'script')
  assert.ok(stable.confidence > 0.7 && stable.confidence <= 0.95)
  assert.equal(stable.evidence.passRate, 1)

  const flaky = suggestMode(agentCase(), { runs: [...history('PASS', 2), ...history('FAIL', 2)] })
  assert.equal(flaky.suggestedMode, 'agent')
})

test('U8 模式建议：当前已是 script 时不因缺历史被改回 agent', () => {
  const current = suggestMode(agentCase({ executionMode: 'script' }), { runs: [] })
  assert.equal(current.suggestedMode, 'script')
  assert.match(current.reason, /当前已是脚本模式/)
})

test('U8 模式建议：人工/视觉用例不被脚本建议覆盖；已有脚本资产优先', () => {
  assert.equal(suggestMode(agentCase({ executionMode: 'manual', tier: 'ui' }), { runs: history('PASS', 5) }).suggestedMode, 'manual')
  assert.equal(suggestMode(agentCase({ tier: 'visual' }), { runs: history('PASS', 5) }).suggestedMode, 'manual')
  const asset = suggestMode(agentCase(), { runs: history('PASS', 1), scriptAssets: { 'AI-001': 'specs/ui/ai.spec.ts' } })
  assert.equal(asset.suggestedMode, 'script')
  assert.match(asset.reason, /已有脚本资产/)
})

test('U8 契约可映射性：自然语言 targetHint 或未注册动作都不能直接转', () => {
  assert.equal(scriptMappable(agentCase()).ok, true)
  const natural = agentCase({ expected: [{ id: 'E1', text: '弹窗出现', verification: { kind: 'visible', targetHint: '页面上的申请按钮' } }] })
  assert.equal(scriptMappable(natural).ok, false)
  const badStep = agentCase({ steps: [{ id: 'S1', text: '打开申请弹窗' }] })
  assert.equal(scriptMappable(badStep).ok, false)
})

test('U8 Agent→Script：草稿通过 normalizeCaseModel，needsReview=true，不猜 ref', () => {
  const converted = convertAgentCase(agentCase())
  assert.equal(converted.unmappedTargets.length, 0)
  assert.equal(converted.draft.executionMode, 'script')
  assert.equal(converted.draft.needsReview, true)
  assert.deepEqual(converted.draft.assert.checks, [{ ref: 'dialog.root', pred: 'visible' }])
  const normalized = normalizeCaseModel(converted.draft)
  assert.equal(normalized.executionMode, 'script')
  assert.equal(normalized.assert.type, 'ui.expect')
})

test('U8 Agent→Script：任一项映射失败则整条不产出草稿，并留原因', () => {
  const bad = agentCase({ expected: [{ id: 'E1', text: '文本', verification: { kind: 'textEquals', targetHint: '页面标题', value: 'x' } }] })
  const converted = convertAgentCase(bad)
  assert.equal(converted.draft, null)
  assert.match(converted.unmappedTargets[0].reason, /不是已注册 ref/)
  const badStep = convertAgentCase(agentCase({ steps: [{ id: 'S1', text: '打开页面' }] }))
  assert.equal(badStep.draft, null)
  assert.match(badStep.unmappedTargets[0].reason, /没有对应的已注册/)
})

test('U8 批量转换：summary 与 unmappedTargets 来自实际用例', () => {
  const result = convertCases([
    agentCase(),
    agentCase({ id: 'AI-002', expected: [{ id: 'E1', text: 'x', verification: { kind: 'checked', targetHint: 'dialog.root', value: true } }] })
  ])
  assert.deepEqual(result.summary, { cases: 2, converted: 1, unmapped: 1 })
  assert.equal(result.unmappedTargets[0].caseId, 'AI-002')
})

test('U8 CLI：输出建议/草稿文件，且不修改 models.json 的 executionMode', () => {
  const dir = temp()
  fs.writeFileSync(path.join(dir, 'task.json'), JSON.stringify({ id: 'T-1' }))
  const models = [agentCase()]
  fs.writeFileSync(path.join(dir, 'models.json'), JSON.stringify(models))
  fs.mkdirSync(path.join(dir, 'runs/R1'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'runs/R1/normalized-results.json'), JSON.stringify({ runId: 'R1', cases: { 'AI-001': { result: 'PASS' } } }))
  const before = fs.readFileSync(path.join(dir, 'models.json'), 'utf8')

  const routed = routeMain(['--task', dir, '--out', path.join(dir, 'mode-suggestions.json')])
  assert.equal(routed.summary.total, 1)
  assert.ok(fs.existsSync(path.join(dir, 'mode-suggestions.json')))

  const converted = convertMain(['--task', dir, '--out', path.join(dir, 'script-drafts.json')])
  assert.equal(converted.summary.converted, 1)
  assert.ok(fs.existsSync(path.join(dir, 'script-drafts.json')))
  assert.equal(fs.readFileSync(path.join(dir, 'models.json'), 'utf8'), before)
})

test('U8 Agent→Script 保留业务前置：businessRole/dataRefs/args/verification 不能丢', () => {
  const converted = convertAgentCase(agentCase({
    businessRole: 'branchAdmin',
    dataRefs: [{ id: 'SAMPLE-001', kind: 'collection', expect: { minCount: 5 } }],
    steps: [{ id: 'S1', text: 'open.applyDialog', action: 'open.applyDialog', args: { sample: 'SAMPLE-001' } }],
    expected: [{ id: 'E1', text: '弹窗出现', verifies: 'ui.expect', ruleId: 'RULE-1',
      verification: { kind: 'visible', targetHint: 'dialog.root' } }]
  }))
  assert.equal(converted.unmappedTargets.length, 0)
  const draft = converted.draft
  assert.equal(draft.businessRole, 'branchAdmin')
  assert.deepEqual(draft.dataRefs, [{ id: 'SAMPLE-001', kind: 'collection', expect: { minCount: 5 } }])
  assert.deepEqual(draft.steps[0].args, { sample: 'SAMPLE-001' })
  assert.equal(draft.expected[0].verification, undefined)
  assert.equal(draft.conversion.verifications.E1.kind, 'visible')
  assert.equal(draft.expected[0].ruleId, 'RULE-1')
  assert.deepEqual(draft.assert.setup, [{ action: 'open.applyDialog', args: { sample: 'SAMPLE-001' } }])
  const normalized = normalizeCaseModel(draft)
  assert.equal(normalized.businessRole, 'branchAdmin')
  assert.equal(normalized.dataRefs.length, 1)
})

test('U8 模式建议读取跨任务历史：新任务目录也能复用上个版本的重复执行', () => {
  const root = temp()
  const current = path.join(root, 'T-CURRENT')
  const previous = path.join(root, 'T-PREVIOUS')
  fs.mkdirSync(current, { recursive: true })
  fs.mkdirSync(previous, { recursive: true })
  fs.writeFileSync(path.join(current, 'task.json'), JSON.stringify({ id: 'T-CURRENT' }))
  fs.writeFileSync(path.join(previous, 'task.json'), JSON.stringify({ id: 'T-PREVIOUS' }))
  fs.writeFileSync(path.join(current, 'models.json'), JSON.stringify([agentCase()]))
  fs.mkdirSync(path.join(previous, 'runs/R1'), { recursive: true })
  fs.writeFileSync(path.join(previous, 'runs/R1/normalized-results.json'), JSON.stringify({ runId: 'R1', cases: { 'AI-001': { result: 'PASS' } } }))
  fs.mkdirSync(path.join(previous, 'runs/R2'), { recursive: true })
  fs.writeFileSync(path.join(previous, 'runs/R2/normalized-results.json'), JSON.stringify({ runId: 'R2', cases: { 'AI-001': { result: 'PASS' } } }))
  const before = process.env.QA_TASK_ROOT
  process.env.QA_TASK_ROOT = root
  try {
    const history = historyRuns({ excludeDir: current, caseIds: ['AI-001'] })
    assert.equal(history.runs.length, 2)
    assert.ok(history.runs.every((run) => run.taskId === 'T-PREVIOUS'))
    const routed = routeMain(['--task', current, '--out', path.join(current, 'mode-suggestions.json')])
    assert.equal(routed.suggestions[0].suggestedMode, 'script')
    assert.equal(routed.evidence.historyRuns, 2)
  } finally {
    if (before === undefined) delete process.env.QA_TASK_ROOT
    else process.env.QA_TASK_ROOT = before
  }
})
