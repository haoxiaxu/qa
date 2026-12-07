/**
 * 端到端链路纯函数单测：状态迁移、计划哈希、审批有效性、环境档位。
 * 不 spawn 子进程、不碰真实环境，几毫秒结束。
 */
import assert from 'node:assert/strict'
import { canApprove, canTransition, isApproverRole, judgeAuthProbe, planHash, resolveApprover, resolveTarget, STATES } from './lib/flow-state.mjs'

let pass = 0
let fail = 0
const cases = []
function test(name, fn) {
  cases.push({ name, fn })
}

function basePlan(over = {}) {
  return {
    planVersion: 1,
    version: '1.8.1',
    env: '181',
    baseUrl: 'http://example.test:8861',
    mode: 'read',
    scope: 'full',
    grep: '@181',
    grepInvert: '@write',
    workers: 1,
    profile: 'local',
    playwrightArgs: ['--workers', '1', '--grep', '@181', '--grep-invert', '@write'],
    writeCases: ['MARKET-003', 'MARKET-004'],
    intent: '一句话原文',
    createdAt: '2026-12-03T00:00:00.000Z',
    runId: '20261203-000000',
    ...over
  }
}

function baseRun(over = {}) {
  return {
    state: STATES.AWAITING_APPROVAL,
    pendingGate: 'release',
    planHash: planHash(basePlan()),
    evidenceHash: 'ev-1',
    approvals: {},
    stages: { run: { status: 0 }, gate: { blocked: false } },
    ...over
  }
}

test('状态主链路全部合法', () => {
  const paths = [
    ['PLANNED', 'PREFLIGHT'],
    ['PREFLIGHT', 'RUNNING'],
    ['PREFLIGHT', 'AWAITING_APPROVAL'],
    ['RUNNING', 'EVIDENCE'],
    ['EVIDENCE', 'SYNCED'],
    ['SYNCED', 'GATE'],
    ['SYNCED', 'ARCHIVED'],
    ['EVIDENCE', 'GATE'],
    ['GATE', 'AWAITING_APPROVAL'],
    ['AWAITING_APPROVAL', 'RESUMED'],
    ['RESUMED', 'ARCHIVED'],
    ['AWAITING_APPROVAL', 'REJECTED']
  ]
  for (const [from, to] of paths) assert.equal(canTransition(from, to), true, `${from}→${to}`)
})

test('非法迁移被拒绝', () => {
  const bad = [
    ['PLANNED', 'RUNNING'],
    ['RUNNING', 'GATE'],
    ['EVIDENCE', 'ARCHIVED'],
    ['SYNCED', 'RUNNING'],
    ['ARCHIVED', 'SYNCED'],
    ['ARCHIVED', 'RESUMED'],
    ['REJECTED', 'RUNNING'],
    ['GATE', 'RUNNING']
  ]
  for (const [from, to] of bad) assert.equal(canTransition(from, to), false, `${from}→${to}`)
})

test('计划哈希与字段顺序无关、与 runId/createdAt/intent 无关', () => {
  const a = planHash(basePlan())
  const b = planHash(basePlan({ intent: '换一句话', createdAt: '2027-01-01', runId: '20270101-000000' }))
  assert.equal(a, b)
})

test('计划哈希对执行要素敏感', () => {
  const base = planHash(basePlan())
  for (const [key, value] of [
    ['version', '1.8.2'],
    ['env', 'default'],
    ['baseUrl', 'http://example.test:8863'],
    ['mode', 'write'],
    ['scope', 'targeted'],
    ['grep', '@181 and @P0'],
    ['workers', 2],
    ['profile', 'ci']
  ]) {
    assert.notEqual(planHash(basePlan({ [key]: value })), base, key)
  }
  assert.notEqual(planHash(basePlan({ writeCases: ['MARKET-004'] })), base, 'writeCases')
})

test('计划哈希对 writeCases 顺序不敏感', () => {
  assert.equal(planHash(basePlan({ writeCases: ['MARKET-003', 'MARKET-004'] })), planHash(basePlan({ writeCases: ['MARKET-004', 'MARKET-003'] })))
})

test('审批：计划变了就失效', () => {
  const run = baseRun()
  const changed = planHash(basePlan({ grep: '@181 and @P0' }))
  const r = canApprove(run, 'release', { planHash: changed, evidenceHash: 'ev-1' })
  assert.equal(r.ok, false)
  assert.match(r.reason, /计划已变更/)
})

test('审批：结果变了就失效', () => {
  const r = canApprove(baseRun(), 'release', { planHash: planHash(basePlan()), evidenceHash: 'ev-2' })
  assert.equal(r.ok, false)
  assert.match(r.reason, /结果\/证据已变更/)
})

test('审批：门不对、状态不对、重复审批都拒绝', () => {
  assert.equal(canApprove(baseRun(), 'write', { planHash: planHash(basePlan()), evidenceHash: 'ev-1' }).ok, false)
  assert.equal(canApprove(baseRun({ state: STATES.RUNNING }), 'release', { planHash: planHash(basePlan()), evidenceHash: 'ev-1' }).ok, false)
  assert.equal(
    canApprove(baseRun({ approvals: { release: { at: 'x' } } }), 'release', { planHash: planHash(basePlan()), evidenceHash: 'ev-1' }).ok,
    false
  )
})

test('审批：写操作审批必须在执行前', () => {
  const writeRun = baseRun({ pendingGate: 'write', evidenceHash: '', stages: { run: { status: 0 } } })
  const r = canApprove(writeRun, 'write', { planHash: planHash(basePlan()), evidenceHash: '' })
  assert.equal(r.ok, false)
  assert.match(r.reason, /执行前/)
})

test('审批：有效 release 审批通过', () => {
  const r = canApprove(baseRun(), 'release', { planHash: planHash(basePlan()), evidenceHash: 'ev-1' })
  assert.equal(r.ok, true)
})

test('环境档位：默认映射与显式覆盖', () => {
  const env = { BASE_URL: 'http://base:8861', BASE_URL_181: 'http://b:8861' }
  // 1.8.1 默认走自己的档位
  assert.deepEqual(resolveTarget('1.8.1', '', env), { env: '181', baseUrl: 'http://b:8861', source: 'BASE_URL_181', fallback: false })
  // 显式 --env default 覆盖到兜底键
  assert.deepEqual(resolveTarget('1.8.1', 'default', env), { env: 'default', baseUrl: 'http://base:8861', source: 'BASE_URL', fallback: false })
  // 未登记的版本必须直接报错，而不是悄悄回退到默认版本
  assert.throws(() => resolveTarget('1.8.0-r', '', env), /未知版本：1\.8\.0-r/)
})

test('环境档位：缺键回退 BASE_URL 并标记 fallback', () => {
  const env = { BASE_URL: 'http://base:8861' }
  assert.deepEqual(resolveTarget('1.8.1', '', env), { env: '181', baseUrl: 'http://base:8861', source: 'BASE_URL', fallback: true })
})

test('环境档位：未知档位直接报错', () => {
  assert.throws(() => resolveTarget('1.8.1', '999', { BASE_URL: 'http://base' }), /未知环境档位/)
})

test('审批人只接受角色码，个人姓名被拒绝', () => {
  for (const role of ['QA-值班', 'QA-duty', 'REL-manager', 'DEV-oncall', 'OPS-2', 'PM-lead']) {
    assert.equal(isApproverRole(role), true, role)
  }
  for (const name of ['张三', '李四', '个人姓名', '个人姓名-QA', 'admin', '']) {
    assert.equal(isApproverRole(name), false, name)
  }
  assert.throws(() => resolveApprover('个人姓名', {}), /只接受角色码/)
})

test('审批人解析：显式优先 → 环境变量 → 默认角色', () => {
  assert.equal(resolveApprover('DEV-oncall', { APPROVER_ROLE: 'QA-duty' }), 'DEV-oncall')
  assert.equal(resolveApprover('', { APPROVER_ROLE: 'REL-manager' }), 'REL-manager')
  assert.equal(resolveApprover('', {}), 'QA-值班')
})

test('鉴权探活：401/403/404/5xx 都判失败且给出原因', () => {
  for (const [status, expectText] of [
    [401, /无效或已过期/],
    [403, /无权限/],
    [404, /探活接口不存在/],
    [500, /HTTP 500/],
    [0, /无有效响应/]
  ]) {
    const r = judgeAuthProbe({ status, body: null })
    assert.equal(r.ok, false, String(status))
    assert.match(r.detail, expectText)
  }
})

test('鉴权探活：业务码 0 判通过，且 HTTP 200 + 非 0 判失败', () => {
  assert.equal(judgeAuthProbe({ status: 200, body: { code: 0, data: { account: 'qa' } } }).ok, true)
  assert.match(judgeAuthProbe({ status: 200, body: { code: 0, data: { account: 'qa' } } }).detail, /qa/)
  const bad = judgeAuthProbe({ status: 200, body: { code: 40101, msg: '登录已失效' } })
  assert.equal(bad.ok, false)
  assert.match(bad.detail, /40101/)
})

for (const c of cases) {
  try {
    c.fn()
    pass++
    console.log(`PASS  ${c.name}`)
  } catch (e) {
    fail++
    console.log(`FAIL  ${c.name}\n      ${e.message}`)
  }
}
console.log(`\nflow-unit：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
