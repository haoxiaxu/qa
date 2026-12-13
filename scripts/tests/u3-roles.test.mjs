import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { BUSINESS_ROLES, BUSINESS_ROLE_KEYS, roleOf, roleEnvStatus } from '../../config/roles.mjs'
import { normalizeCaseModel } from '../../src/domain/case-model.mjs'
import { preflight } from '../workflow/preflight.mjs'

const root = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(root, { recursive: true })
const temp = () => fs.mkdtempSync(path.join(root, 'u3-'))

const baseCase = (over = {}) => ({
  id: 'AI-001', module: 'AI助手', title: '分公司管理员查看本分公司成果', reqs: ['REQ-1'],
  tier: 'ui', prio: 'P1', dimension: 'permission', fingerprint: 'fp-u3-1',
  preconditions: ['已登录'], inputs: [], steps: [{ id: 'S1', text: '打开成果列表', action: 'open.market' }],
  expected: [{ id: 'E1', text: '仅展示本分公司成果', check: { ref: 'dialog.root', pred: 'visible' } }],
  assert: { type: 'ui.expect' },
  executionMode: 'script', sideEffects: 'read', identity: 'admin',
  ...over
})

test('业务角色契约完整：五个角色各自映射身份、环境键与数据范围', () => {
  assert.deepEqual([...BUSINESS_ROLE_KEYS].sort(), ['branchAdmin', 'innovationAdmin', 'leader', 'operationAdmin', 'outcomeProvider'])
  for (const key of BUSINESS_ROLE_KEYS) {
    const role = BUSINESS_ROLES[key]
    for (const field of ['label', 'identity', 'tokenEnv', 'storageEnv', 'userInfoEnv', 'dataScope']) {
      assert.equal(typeof role[field], 'string')
      assert.ok(role[field].length > 0, `${key}.${field}`)
    }
    assert.ok(['admin', 'provider', 'viewer', 'anonymous'].includes(role.identity))
  }
  assert.equal(roleOf('branchAdmin').dataScope, 'ownBranch')
  assert.equal(roleOf('branchAdmin').tokenEnv, 'BRANCH_ADMIN_TOKEN')
  assert.equal(roleOf('nope'), null)
  const missing = roleEnvStatus(roleOf('branchAdmin'), {}, { requireToken: true })
  assert.equal(missing.configured, false)
  assert.deepEqual(missing.missing, ['BRANCH_ADMIN_TOKEN'])
})

test('case model 序列化保留 businessRole 与 dataRefs，旧用例不新增字段', () => {
  const model = normalizeCaseModel(baseCase({ businessRole: 'branchAdmin',
    dataRefs: [{ id: 'SAMPLE-001', kind: 'collection' }] }))
  assert.equal(model.businessRole, 'branchAdmin')
  assert.deepEqual(model.dataRefs, [{ id: 'SAMPLE-001', kind: 'collection' }])
  assert.equal(model.schemaVersion, 3)
  const old = normalizeCaseModel(baseCase())
  assert.equal('businessRole' in old, false)
  assert.equal('dataRefs' in old, false)
  assert.throws(() => normalizeCaseModel(baseCase({ businessRole: '   ' })), /businessRole/)
  assert.throws(() => normalizeCaseModel(baseCase({ dataRefs: 'SAMPLE-001' })), /dataRefs/)
})

test('角色未配置账号：BLOCKED，且不使用 TOKEN 顶替', () => {
  const dir = temp()
  const env = { TOKEN: 'admin-token' }
  const result = preflight({ dir, cases: [baseCase({ businessRole: 'branchAdmin' })], env })
  assert.ok(result.blocked['AI-001'])
  assert.match(result.blocked['AI-001'].reasons.join('；'), /BRANCH_ADMIN_TOKEN/)
  assert.match(result.blocked['AI-001'].reasons.join('；'), /不回退 TOKEN/)
  const review = JSON.parse(fs.readFileSync(path.join(dir, 'role-review.json'), 'utf8'))
  assert.equal(review.roles.length, 1)
  assert.equal(review.roles[0].status, 'BLOCKED')
  assert.equal(review.roles[0].tokenConfigured, false)
  assert.equal(review.roles[0].dataScope, 'ownBranch')
})

test('角色账号配置后放行；身份不一致仍 BLOCKED', () => {
  const dir = temp()
  const ok = preflight({ dir, cases: [baseCase({ businessRole: 'branchAdmin' })],
    env: { TOKEN: 'admin-token', BRANCH_ADMIN_TOKEN: 'branch-token' } })
  assert.equal(ok.blocked['AI-001'], undefined)
  const review = JSON.parse(fs.readFileSync(path.join(dir, 'role-review.json'), 'utf8'))
  assert.equal(review.roles[0].status, 'READY')

  const dir2 = temp()
  const mismatch = preflight({ dir: dir2, cases: [baseCase({ businessRole: 'branchAdmin', identity: 'viewer' })],
    env: { TOKEN: 'admin-token', VIEWER_TOKEN: 'viewer-token', BRANCH_ADMIN_TOKEN: 'branch-token' } })
  assert.ok(mismatch.blocked['AI-001'])
  assert.match(mismatch.blocked['AI-001'].reasons.join('；'), /不一致/)
})

test('未定义角色 BLOCKED；不写 role-review 的旧用例保持原行为', () => {
  const dir = temp()
  const unknown = preflight({ dir, cases: [baseCase({ businessRole: 'ghostRole' })], env: { TOKEN: 'x' } })
  assert.match(unknown.blocked['AI-001'].reasons.join('；'), /未定义/)

  const dir2 = temp()
  const old = preflight({ dir: dir2, cases: [baseCase()], env: { TOKEN: 'x' } })
  assert.equal(old.blocked['AI-001'], undefined)
  assert.equal(fs.existsSync(path.join(dir2, 'role-review.json')), false)
})

test('成果提供方复用现有 PROVIDER_TOKEN，而不是管理员账号', () => {
  const dir = temp()
  const blocked = preflight({ dir, cases: [baseCase({ businessRole: 'outcomeProvider', identity: 'provider' })], env: { TOKEN: 'admin' } })
  assert.match(blocked.blocked['AI-001'].reasons.join('；'), /PROVIDER_TOKEN/)
  const dir2 = temp()
  const ok = preflight({ dir: dir2, cases: [baseCase({ businessRole: 'outcomeProvider', identity: 'provider' })],
    env: { TOKEN: 'admin', PROVIDER_TOKEN: 'provider' } })
  assert.equal(ok.blocked['AI-001'], undefined)
})
