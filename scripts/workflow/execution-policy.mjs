/** One reviewed policy supplies preflight, script fixtures and browser tools. */
const flag = (value) => ['1', 'true'].includes(String(value || '').toLowerCase())
const list = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean)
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
    authMode: env.QA_AGENT_AUTH_MODE || 'kec',
    storageStates: Object.fromEntries(['QA_AGENT_STORAGE_STATE', 'QA_AGENT_VIEWER_STORAGE_STATE', 'QA_AGENT_PROVIDER_STORAGE_STATE'].map((key) => [key, env[key] || ''])) }
}
