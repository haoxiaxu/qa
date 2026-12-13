/**
 * 业务角色与认证身份分开。
 *
 * 现有四种 identity（admin/provider/viewer/anonymous）回答的是「用哪个账号登录」，
 * 回答不了「这个账号在业务上是谁、能看到多大范围的数据」。同是管理员，分公司管理员
 * 只能看本分公司，创新管理员能看创新池，运营管理员管运营位——这些不能用 admin 顶替。
 *
 * 约束：
 *   - 每个角色必须显式映射 identity / tokenEnv / storageEnv / userInfoEnv / dataScope；
 *   - 环境键只做映射，不内置任何账号、不内置默认 token；
 *   - 角色没配账号时沿用现有 BLOCKED 语义，不回退管理员账号。
 *
 * 现有 .env.example 只有 TOKEN / PROVIDER_TOKEN / VIEWER_TOKEN，因此除成果提供方
 * （复用 PROVIDER_TOKEN）外，其余角色的环境键在补齐账号前都会是未配置状态；
 * role-review.json 会把这些明确列成 BLOCKED，而不是假装可用。
 */
export const BUSINESS_ROLES = Object.freeze({
  outcomeProvider: {
    label: '成果提供方',
    identity: 'provider',
    tokenEnv: 'PROVIDER_TOKEN',
    storageEnv: 'QA_AGENT_PROVIDER_STORAGE_STATE',
    userInfoEnv: 'QA_AGENT_PROVIDER_USER_INFO',
    dataScope: 'ownOutcomes'
  },
  innovationAdmin: {
    label: '创新管理员',
    identity: 'admin',
    tokenEnv: 'INNOVATION_ADMIN_TOKEN',
    storageEnv: 'QA_AGENT_INNOVATION_ADMIN_STORAGE_STATE',
    userInfoEnv: 'QA_AGENT_INNOVATION_ADMIN_USER_INFO',
    dataScope: 'innovationPool'
  },
  branchAdmin: {
    label: '分公司管理员',
    identity: 'admin',
    tokenEnv: 'BRANCH_ADMIN_TOKEN',
    storageEnv: 'QA_AGENT_BRANCH_ADMIN_STORAGE_STATE',
    userInfoEnv: 'QA_AGENT_BRANCH_ADMIN_USER_INFO',
    dataScope: 'ownBranch'
  },
  operationAdmin: {
    label: '运营管理员',
    identity: 'admin',
    tokenEnv: 'OPERATION_ADMIN_TOKEN',
    storageEnv: 'QA_AGENT_OPERATION_ADMIN_STORAGE_STATE',
    userInfoEnv: 'QA_AGENT_OPERATION_ADMIN_USER_INFO',
    dataScope: 'operation'
  },
  leader: {
    label: '分管领导',
    identity: 'admin',
    tokenEnv: 'LEADER_TOKEN',
    storageEnv: 'QA_AGENT_LEADER_STORAGE_STATE',
    userInfoEnv: 'QA_AGENT_LEADER_USER_INFO',
    dataScope: 'allBranches'
  }
})

export const BUSINESS_ROLE_KEYS = Object.freeze(Object.keys(BUSINESS_ROLES))
export const DATA_SCOPES = Object.freeze([...new Set(Object.values(BUSINESS_ROLES).map((role) => role.dataScope))])

export function roleOf(key) {
  const name = String(key || '').trim()
  return BUSINESS_ROLES[name] ? { key: name, ...BUSINESS_ROLES[name] } : null
}

/** 角色在当前环境下的配置状态。只报告键是否配置，不读取/回显任何密钥值。 */
export function roleEnvStatus(role, env = process.env, { requireToken = true, requireStorage = false } = {}) {
  if (!role) return { configured: false, reason: '角色未定义' }
  const token = Boolean(String(env[role.tokenEnv] || '').trim())
  const storage = Boolean(String(env[role.storageEnv] || '').trim())
  const userInfo = Boolean(String(env[role.userInfoEnv] || '').trim())
  const missing = []
  if (requireToken && !token) missing.push(role.tokenEnv)
  if (requireStorage && !storage) missing.push(role.storageEnv)
  return {
    configured: missing.length === 0,
    tokenConfigured: token,
    storageConfigured: storage,
    userInfoConfigured: userInfo,
    missing,
    reason: missing.length ? `未配置 ${missing.join('、')}` : '环境键已配置'
  }
}
