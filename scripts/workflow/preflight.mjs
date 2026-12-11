/**
 * 执行前置检查（任务级）。
 *
 * 目的不是「多跑一遍检查」，而是把「环境没准备好」从 FAIL 里拆出来：
 * 缺 VIEWER_TOKEN、缺邮件通道、写操作没开 ALLOW_WRITE，这些都不该被记成产品缺陷。
 *
 * 检查口径与运行时夹具保持同一组环境变量（见 src/fixtures/roles.ts、mail.ts、data-ns.ts）：
 *   admin    → TOKEN（AUTO_LOGIN=1 时允许运行时登录换取）
 *   provider → PROVIDER_TOKEN
 *   viewer   → VIEWER_TOKEN（权限类用例，绝不能悄悄用管理员身份）
 *   mail     → MAIL_ARCHIVE_URL / MAIL_SAMPLE_DIR
 *   write    → ALLOW_WRITE=1
 *
 * 只做静态可判定项；样本可访问性这类需要调接口的，记 warning 并在失败时归 environment，
 * 不假装已经验证过。
 */
import fs from 'node:fs'
import path from 'node:path'
import { read, write } from './model.mjs'
import { assertionRequiresWrite } from '../../config/assert-contract.mjs'
import { executionModeOf, caseRequiresWrite, validateVerification } from '../../src/domain/case-model.mjs'
import { executionPolicy, DEFAULT_MAX_WRITE_REQUESTS } from './execution-policy.mjs'

const TOKEN_ENV = { admin: 'TOKEN', provider: 'PROVIDER_TOKEN', viewer: 'VIEWER_TOKEN' }
const truthy = (value) => ['1', 'true', 'yes'].includes(String(value || '').trim().toLowerCase())
const token = (env, role) => Boolean(String(env[TOKEN_ENV[role]] || '').trim())

/** 批准时冻结的执行策略优先；缺失时按当前环境推导，避免旧任务无策略可读。 */
function reviewedPolicy(env) {
  const raw = String(env.QA_AGENT_POLICY || '').trim()
  if (!raw) return executionPolicy(env)
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('不是对象')
    return { maxWriteRequests: DEFAULT_MAX_WRITE_REQUESTS, writePaths: [], ...parsed }
  } catch (error) {
    throw new Error(`QA_AGENT_POLICY 不是合法 JSON：${error.message}`)
  }
}

/** 用例的机器可检查依赖：优先读任务级 preflight.json 的声明，否则按断言/前置文本推断。 */
export function dependenciesOf(testCase, declared = {}) {
  const type = String(testCase?.assert?.type || '')
  const text = [
    ...(testCase?.preconditions || []),
    ...(testCase?.steps || []).map((step) => step?.text || ''),
    ...(testCase?.expected || []).map((item) => item?.text || '')
  ].join(' ')
  return {
    identity: testCase.identity || declared.identity || (/permission|permissionGuard|permissionEntry/.test(type)
      || /越权|无权限|普通账号|viewer/i.test(text) ? 'viewer' : 'admin'),
    channel: declared.channel || (type === 'api.mailLink' ? 'mail' : 'none'),
    sample: declared.sample || (/crossCity/.test(String(testCase?.assert?.outcome || ''))
      || /跨地市/.test(text) ? 'crossCity' : 'none'),
    data: caseRequiresWrite(testCase) || assertionRequiresWrite(testCase?.assert) ? 'write' : declared.data || 'none'
  }
}

/** 执行前判定：返回 { blocked: {caseId: {reasons}}, warnings, checked }。 */
export function preflight({ dir, cases, env = process.env }) {
  const declaredFile = path.join(dir, 'preflight.json')
  const declared = fs.existsSync(declaredFile) ? read(declaredFile) : {}
  const policy = reviewedPolicy(env)
  const blocked = {}
  const warnings = []
  for (const testCase of cases) {
    const deps = dependenciesOf(testCase, declared.cases?.[testCase.id] || {})
    const reasons = []
    const agent = executionModeOf(testCase) === 'agent'
    const storageKey = deps.identity === 'admin' ? 'QA_AGENT_STORAGE_STATE' : `QA_AGENT_${deps.identity.toUpperCase()}_STORAGE_STATE`
    const storage = agent && env[storageKey]
    if (executionModeOf(testCase) === 'manual') reasons.push(`人工执行：${testCase.manualReason}`)
    // 验证契约是「凭什么判通过」的唯一依据：没有契约的 Agent 预期无法产生可信结果，
    // 必须在开浏览器之前拦下，而不是跑完再给一个 INCONCLUSIVE。
    if (agent) {
      for (const item of testCase.expected || []) {
        if (!item.verification) { reasons.push(`预期 ${item.id} 缺少已审核的验证契约；请重新生成用例并审核「验证方式」`); continue }
        try { validateVerification(item) } catch (error) { reasons.push(`预期 ${item.id} 的验证契约不合法：${error.message}`) }
      }
    }
    if (storage && !fs.existsSync(path.resolve(storage))) reasons.push(`登录态文件不存在：${storageKey}`)
    const authNeeded = !agent || !['none', 'storage'].includes(env.QA_AGENT_AUTH_MODE || 'kec')
    if (agent && authNeeded && ['viewer','provider'].includes(deps.identity) && !env[`QA_AGENT_${deps.identity.toUpperCase()}_USER_INFO`]) reasons.push(`缺少 QA_AGENT_${deps.identity.toUpperCase()}_USER_INFO，不能复用管理员身份信息`)
    if (agent && env.QA_AGENT_AUTH_MODE === 'storage' && deps.identity !== 'anonymous' && !storage) reasons.push(`缺少 ${storageKey}`)
    if (authNeeded && deps.identity === 'viewer' && !token(env, 'viewer')) reasons.push('缺少 VIEWER_TOKEN（普通账号）')
    if (authNeeded && deps.identity === 'admin' && !token(env, 'admin') && !truthy(env.AUTO_LOGIN)) {
      reasons.push('缺少 TOKEN（管理员账号），且未开启 AUTO_LOGIN')
    }
    if (authNeeded && deps.identity === 'provider' && !token(env, 'provider')) reasons.push('缺少 PROVIDER_TOKEN')
    if (deps.channel === 'mail') {
      const sampleDir = String(env.MAIL_SAMPLE_DIR || '').trim()
      const archive = String(env.MAIL_ARCHIVE_URL || '').trim()
      if (!sampleDir && !archive) reasons.push('缺少邮件通道（MAIL_SAMPLE_DIR / MAIL_ARCHIVE_URL）')
      else if (!archive) warnings.push(`${testCase.id}：只有离线邮件样本，只能验证解析与链接规则，不能证明真实发信链路`)
    }
    if (deps.data === 'write') {
      if (!policy.allowWrite) reasons.push('写操作需要 ALLOW_WRITE=1 且 QA_TEST_ENVIRONMENT=1（以批准时冻结的执行策略为准）')
      warnings.push(`${testCase.id}：写操作产生的实体需按 QA- 前缀检索清理（当前无删除接口，不能假定环境自动恢复）`)
      if (agent) {
        warnings.push(`${testCase.id}：写请求预算 ${policy.maxWriteRequests ?? DEFAULT_MAX_WRITE_REQUESTS} 条；` +
          `写路径白名单 ${policy.writePaths?.length ? policy.writePaths.join('、') : '未配置（仅按 origin 与方法拦截）'}`)
      }
    }
    if (deps.sample === 'crossCity') {
      const id = String(env.FIXTURE_CROSS_CITY_OUTCOME_ID || '').trim()
      if (id && !/^\d{6,}$/.test(id)) reasons.push('FIXTURE_CROSS_CITY_OUTCOME_ID 不是有效记录 ID')
      warnings.push(`${testCase.id}：跨地市样本可访问性未静态验证，执行失败时按 environment 归因`)
    }
    if (reasons.length) blocked[testCase.id] = { reasons, dependencies: deps }
  }
  const result = { at: new Date().toISOString(), checked: cases.length, blocked, warnings }
  write(path.join(dir, 'preflight-result.json'), result)
  return result
}
