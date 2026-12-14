import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { normalizeDataRef } from '../../config/samples.mjs'
import { dataPreflight, checkCaseData, loadSamplePools } from '../workflow/data-preflight.mjs'
import { preflight } from '../workflow/preflight.mjs'

const root = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(root, { recursive: true })
const temp = () => fs.mkdtempSync(path.join(root, 'u4-'))

const items = (n, fields = ['id', 'name', 'status']) => Array.from({ length: n }, (_, i) => ({
  id: `ID-${i + 1}`, name: `成果${i + 1}`, status: 'online'
})).slice(0, n).map((item) => Object.fromEntries(fields.map((f) => [f, item[f]])))

const caseWith = (refs, over = {}) => ({ id: 'AI-001', dataRefs: refs, ...over })

test('dataRef 契约：kind/minCount/fields 校验，缺省字段有默认值', () => {
  assert.deepEqual(normalizeDataRef({ id: 'SAMPLE-001', kind: 'collection' }),
    { id: 'SAMPLE-001', kind: 'collection', expect: { minCount: 1, fields: [] } })
  assert.throws(() => normalizeDataRef({ id: 'SAMPLE-001', kind: 'sql' }), /kind 不合法/)
  assert.throws(() => normalizeDataRef({ id: '', kind: 'collection' }), /缺少 id/)
  assert.throws(() => normalizeDataRef({ id: 'S', kind: 'collection', expect: { minCount: -1 } }), /minCount/)
  assert.throws(() => normalizeDataRef({ id: 'S', kind: 'collection', expect: { fields: [1] } }), /fields/)
})

test('正常数据：集合数量与字段满足 → READY，并写 data-readiness.json', () => {
  const dir = temp()
  fs.writeFileSync(path.join(dir, 'samples.json'), JSON.stringify({
    'SAMPLE-001': { kind: 'collection', items: items(6) }
  }))
  const result = dataPreflight({ dir, cases: [caseWith([{ id: 'SAMPLE-001', kind: 'collection',
    expect: { minCount: 5, fields: ['id', 'name', 'status'] } }])], env: {} })
  assert.equal(result.checks.length, 1)
  assert.equal(result.checks[0].status, 'READY')
  assert.equal(result.checks[0].actualCount, 6)
  assert.deepEqual(result.checks[0].missingFields, [])
  assert.deepEqual(result.blocked, {})
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'data-readiness.json'), 'utf8'))
  assert.equal(saved.checks[0].expectedCount, 5)
  assert.equal(saved.checks[0].actualCount, 6)
  assert.equal(saved.checks[0].status, 'READY')
})

test('期望 5 实际 2：BLOCKED，不是 FAIL', () => {
  const dir = temp()
  fs.writeFileSync(path.join(dir, 'samples.json'), JSON.stringify({
    'SAMPLE-001': { kind: 'collection', items: items(2) }
  }))
  const result = dataPreflight({ dir, cases: [caseWith([{ id: 'SAMPLE-001', kind: 'collection', expect: { minCount: 5 } }])], env: {} })
  assert.equal(result.checks[0].status, 'BLOCKED')
  assert.equal(result.checks[0].actualCount, 2)
  assert.match(result.checks[0].reason, /样本不足：期望至少 5 条，实际 2 条/)
  assert.ok(result.blocked['AI-001'])
})

test('引用不存在 / 提供器不可用 / 字段缺失 分别 BLOCKED', () => {
  const dir = temp()
  fs.writeFileSync(path.join(dir, 'samples.json'), JSON.stringify({
    'SAMPLE-002': { kind: 'collection', items: items(3) },
    'SAMPLE-003': { kind: 'collection', items: items(3, ['id', 'name']) }
  }))
  const pools = loadSamplePools({ dir, env: {}, warnings: [] })
  const missing = checkCaseData(caseWith([{ id: 'SAMPLE-404', kind: 'collection' }]), { pools })
  assert.equal(missing[0].status, 'BLOCKED')
  assert.match(missing[0].reason, /引用不存在/)
  const badProvider = checkCaseData(caseWith([{ id: 'SAMPLE-002', kind: 'record' }]), { pools })
  assert.equal(badProvider[0].status, 'BLOCKED')
  assert.match(badProvider[0].reason, /提供器登记为 collection|不是单条记录/)
  const fields = checkCaseData(caseWith([{ id: 'SAMPLE-003', kind: 'collection', expect: { fields: ['status'] } }]), { pools })
  assert.equal(fields[0].status, 'BLOCKED')
  assert.deepEqual(fields[0].missingFields, ['status'])
})

test('旧用例没有 dataRefs：跳过，不写文件、不阻塞', () => {
  const dir = temp()
  const result = dataPreflight({ dir, cases: [{ id: 'OLD-001' }], env: {} })
  assert.deepEqual(result.checks, [])
  assert.deepEqual(result.blocked, {})
  assert.equal(fs.existsSync(path.join(dir, 'data-readiness.json')), false)
})

test('受控引用 $SAMPLE.main 作为 record 可用；非法 JSON 只告警不伪造', () => {
  const dir = temp()
  const pools = loadSamplePools({ dir, env: {}, warnings: [] })
  const controlled = checkCaseData(caseWith([{ id: '$SAMPLE.main', kind: 'record', expect: { fields: ['name', 'id'] } }]), { pools })
  assert.equal(controlled[0].status, 'READY')
  assert.equal(controlled[0].source, 'referenceProviders')

  const badDir = temp()
  fs.writeFileSync(path.join(badDir, 'samples.json'), '{ bad json')
  const warnings = []
  const badPools = loadSamplePools({ dir: badDir, env: {}, warnings })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /不可用/)
  const missing = checkCaseData(caseWith([{ id: 'SAMPLE-001', kind: 'collection' }]), { pools: badPools })
  assert.equal(missing[0].status, 'BLOCKED')
})

test('非法 dataRefs 配置落 BLOCKED，不抛穿预检', () => {
  const result = dataPreflight({ dir: temp(), cases: [caseWith([{ id: 'SAMPLE-001', kind: 'sql' }])], env: {} })
  assert.equal(result.checks[0].status, 'BLOCKED')
  assert.match(result.checks[0].reason, /dataRefs 配置非法/)
  assert.ok(result.blocked['AI-001'])
})

test('数据预检执行异常：声明 dataRefs 的用例 BLOCKED，不能按原流程放行', () => {
  const dir = temp()
  // 让 data-preflight 的落盘失败（同名目录占位），模拟「预检执行异常」。
  fs.mkdirSync(path.join(dir, 'data-readiness.json'))
  const testCase = { id: 'AI-001', module: 'AI助手', title: '列表', reqs: ['REQ-1'], tier: 'ui', prio: 'P1',
    dimension: 'positive', fingerprint: 'fp-u4-error', preconditions: [], inputs: [],
    steps: [{ id: 'S1', text: '打开', action: 'open.market' }],
    expected: [{ id: 'E1', text: '展示', check: { ref: 'dialog.root', pred: 'visible' } }],
    assert: { type: 'ui.expect' }, executionMode: 'script', sideEffects: 'read',
    dataRefs: [{ id: '$SAMPLE.main', kind: 'record' }] }
  const result = preflight({ dir, cases: [testCase], env: { TOKEN: 'x' } })
  assert.ok(result.blocked['AI-001'])
  assert.match(result.blocked['AI-001'].reasons.join('；'), /数据预检执行异常/)
  // 没有 dataRefs 的旧用例不受影响：预检异常不能扩大成全局阻断。
  const old = preflight({ dir, cases: [{ ...testCase, id: 'OLD-001', dataRefs: undefined }], env: { TOKEN: 'x' } })
  assert.equal(old.blocked['OLD-001'], undefined)
})

test('preflight 在 U4 存在时合并数据阻塞原因', () => {
  const dir = temp()
  fs.writeFileSync(path.join(dir, 'samples.json'), JSON.stringify({ 'SAMPLE-001': { items: items(2) } }))
  const testCase = { id: 'AI-001', module: 'AI助手', title: '列表', reqs: ['REQ-1'], tier: 'ui', prio: 'P1',
    dimension: 'positive', fingerprint: 'fp-u4', preconditions: [], inputs: [],
    steps: [{ id: 'S1', text: '打开', action: 'open.market' }],
    expected: [{ id: 'E1', text: '展示', check: { ref: 'dialog.root', pred: 'visible' } }],
    assert: { type: 'ui.expect' }, executionMode: 'script', sideEffects: 'read',
    dataRefs: [{ id: 'SAMPLE-001', kind: 'collection', expect: { minCount: 5 } }] }
  const result = preflight({ dir, cases: [testCase], env: { TOKEN: 'x' } })
  assert.ok(result.blocked['AI-001'])
  assert.match(result.blocked['AI-001'].reasons.join('；'), /样本不足/)
  assert.match(result.blocked['AI-001'].reasons.join('；'), /SAMPLE-001/)
})
