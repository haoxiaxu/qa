/**
 * 项目级路由配置：只放「会随版本 / 模块变化」的事实，不放测试断言和选择器。
 *
 * 这是当前规模的单文件方案：先用一个文件消除 intent-plan / flow-state 里的重复映射；
 * 等真的出现第二个项目、多个团队共同维护，再升级成 catalog + schema + generator。
 *
 * 约束：
 *   - 这里不读 process.env，不决定 BASE_URL/TOKEN 等秘密；
 *   - 这里不定义「什么算通过」，只定义版本去哪、模块怎么匹配；
 *   - spec 里的用例编号、标签、断言仍然是唯一契约，不在这里复制一份。
 */
export const DEFAULT_VERSION = '1.8.1'

export const VERSIONS = {
  '1.8.0-r': {
    pattern: /1\.8\.0(?:-r)?(?![.\d])/i,
    normalizedFrom: '1.8.0',
    env: '180',
    requiredTag: '@r180ui @r180api',
    failureLedger: 'docs/known-failures-1.8.0-r.json',
    skipLedger: 'docs/known-skips-1.8.0-r.json',
    baseline: 'docs/baseline/1.8.0-r.json'
  },
  '1.8.1': {
    pattern: /1\.8\.1(?![.\d])/i,
    env: '181',
    requiredTag: '@181',
    failureLedger: 'docs/known-failures-1.8.1.json',
    skipLedger: 'docs/known-skips-1.8.1.json',
    baseline: 'docs/baseline/1.8.1.json'
  },
  '1.7': {
    pattern: /(^|[^\d])1\.7(?![.\d])/,
    env: '181',
    requiredTag: '@170',
    failureLedger: 'docs/known-failures-1.7.json',
    skipLedger: 'docs/known-skips-1.7.json',
    baseline: 'docs/baseline/1.7.json'
  }
}

/** 环境档位只描述「键名」，地址和 token 仍来自 .env */
export const ENV_KEYS = {
  '180': 'BASE_URL_180',
  '181': 'BASE_URL_181',
  default: 'BASE_URL'
}

/**
 * 模块只描述「怎么把一句话/业务名路由到测试范围」。
 * grep 是 Playwright 标题正则，project 对应 playwright.config.ts 的 project。
 */
export const MODULES = {
  market: {
    aliases: ['成果集市', '我要应用', '意向确认'],
    grep: '成果集市',
    project: 'ui'
  },
  promotion: {
    aliases: ['成果推广'],
    grep: '成果推广',
    project: 'ui'
  },
  activity: {
    aliases: ['活动详情'],
    grep: '活动详情',
    project: 'ui'
  },
  aiAssistant: {
    aliases: ['AI 助手', 'AI助手', '智能助手'],
    grep: 'AI',
    project: 'ui'
  }
}

export function versionProfile(version) {
  const key = String(version || '').trim()
  return VERSIONS[key] || null
}

/** 按最长别名匹配，避免「成果」这种短词先吃掉「成果集市」 */
const ALIAS_INDEX = Object.entries(MODULES)
  .flatMap(([id, module]) => module.aliases.map((alias) => ({ id, alias, module })))
  .sort((a, b) => b.alias.length - a.alias.length)

export function findModule(text) {
  const raw = String(text || '')
  const hit = ALIAS_INDEX.find(({ alias }) => raw.includes(alias))
  return hit ? { id: hit.id, ...hit.module } : null
}

export function findVersion(text) {
  const raw = String(text || '')
  for (const [version, profile] of Object.entries(VERSIONS)) {
    if (profile.pattern.test(raw)) return { version, ...profile }
  }
  return null
}
