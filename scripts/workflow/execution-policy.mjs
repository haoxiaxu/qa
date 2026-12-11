/** One reviewed policy supplies preflight, script fixtures and browser tools. */
const flag = (value) => ['1', 'true'].includes(String(value || '').toLowerCase())
const list = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean)

/** 单条用例的写请求预算默认值：够「创建→修改→删除」的常见链路，又不至于一次误操作打爆环境。 */
export const DEFAULT_MAX_WRITE_REQUESTS = 8

function writeBudget(env) {
  const raw = String(env.QA_AGENT_MAX_WRITE_REQUESTS ?? '').trim()
  if (!raw) return DEFAULT_MAX_WRITE_REQUESTS
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 50) throw new Error('QA_AGENT_MAX_WRITE_REQUESTS 必须是 1–50 的整数')
  return value
}

function writePathsOf(env) {
  const paths = list(env.QA_AGENT_WRITE_PATHS)
  if (paths.some((item) => !item.startsWith('/') || item.includes('?') || item.includes('#'))) {
    throw new Error('QA_AGENT_WRITE_PATHS 必须是完整路径（可用末尾 * 作前缀），不支持查询串或通配符中缀')
  }
  return [...new Set(paths)].sort()
}

export function executionPolicy(env) {
  if (!['kec', 'none', 'storage'].includes(env.QA_AGENT_AUTH_MODE || 'kec')) throw new Error('QA_AGENT_AUTH_MODE 必须为 kec/none/storage')
  const origins = list(env.QA_AGENT_ALLOWED_ORIGINS).map((value) => {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('QA_AGENT_ALLOWED_ORIGINS 只允许 HTTP(S) origin')
    return url.origin
  })
  const readPostPaths = list(env.QA_AGENT_READ_POST_PATHS)
  if (readPostPaths.some((item) => !item.startsWith('/') || item.includes('?') || item.includes('#'))) throw new Error('QA_AGENT_READ_POST_PATHS 必须是完整路径，不支持通配符')
  return { allowWrite: flag(env.ALLOW_WRITE) && flag(env.QA_TEST_ENVIRONMENT),
    testEnvironment: flag(env.QA_TEST_ENVIRONMENT), allowedOrigins: [...new Set(origins)].sort(), readPostPaths: [...new Set(readPostPaths)].sort(),
    // 写预算与写路径白名单在批准时冻结，之后改 .env 也不会改变已批准批次的执行策略。
    maxWriteRequests: writeBudget(env), writePaths: writePathsOf(env),
    authMode: env.QA_AGENT_AUTH_MODE || 'kec',
    storageStates: Object.fromEntries(['QA_AGENT_STORAGE_STATE', 'QA_AGENT_VIEWER_STORAGE_STATE', 'QA_AGENT_PROVIDER_STORAGE_STATE'].map((key) => [key, env[key] || ''])) }
}
