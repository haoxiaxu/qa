/**
 * 项目级路由配置：只放「会随版本 / 模块变化」的事实，不放测试断言和选择器。
 *
 * 约束：
 *   - 这里不读 process.env，不决定 BASE_URL/TOKEN 等秘密；
 *   - 这里不定义「什么算通过」，只定义版本去哪、模块怎么匹配；
 *   - spec 里的用例编号、标签、断言仍然是唯一契约，不在这里复制一份。
 */
export const DEFAULT_VERSION = '1.8.1'

/**
 * 版本档案。
 *
 * 当前**只维护 1.8.1 一个版本**：1.6 / 1.7 / 1.8 的需求不在本轮测试范围内，
 * 用例也不再按它们打标签。新增版本时在这里加一行即可，其它地方都从
 * `requiredTag` 推导，不再各自维护一份版本→标签的映射。
 */
export const VERSIONS = {
  '1.8.1': {
    pattern: /1\.8\.1(?![.\d])/i,
    env: '181',
    /**
     * 版本标签：**一个版本一个标签，一对一**。
     *
     * 端层由 @api / @ui / @track / @visual 表达，版本只由 @181 表达，两者正交。
     * 不接受 '@181ui @181api' 这种把端层塞进版本标签的写法：一个版本对应多个
     * 必测集合，集合边界就不可言说了（历史上曾因此静默漏掉 16 条接口用例）。
     */
    requiredTag: '@181',
    failureLedger: 'docs/known-failures-1.8.1.json',
    skipLedger: 'docs/known-skips-1.8.1.json',
    baseline: 'docs/baseline/1.8.1.json'
  }
}

/** 环境档位只描述「键名」，地址和 token 仍来自 .env */
export const ENV_KEYS = {
  '181': 'BASE_URL_181',
  default: 'BASE_URL'
}

/**
 * 模块只描述「怎么把一句话/业务名路由到测试范围」。
 * 键必须与 config/modules.mjs 的模块前缀一一对应，别名面向人工输入。
 */
/**
 * 一句话意图 → 测试范围的路由表。
 *
 * 键**必须与 config/modules.mjs 的模块前缀一致**（2026-12-04 起为
 * AI / MARKET / GOVERN / OUTCOME / ACTIVITY / ORG / TRACK）。
 * 历史：这里曾用 MK/DG/OM/AM/SM/TR 这套两字母缩写，模块前缀改成可读英文词之后
 * 这份表没跟着改，于是「跑一下成果集市」永远识别不到模块，只能退化成全量。
 *
 * `grep` 用**编号前缀**而不是中文模块名：spec 标题是
 * `成果集市｜3.3.1 成果详情 @181 › MARKET-001 …`，用中文名匹配会同时命中
 * describe 标题，语义上没错但换成 `MARKET-` 更精确——它精确对应「这个模块的所有用例」。
 */
export const ROUTES = {
  AI: {
    aliases: ['AI 助手', 'AI助手', '智能助手', '科小创', '智能数据分析', '价值画像', '查重', '知识库'],
    grep: 'AI-'
  },
  MARKET: { aliases: ['成果集市', '我要应用', '意向确认', '成果详情'], grep: 'MARKET-' },
  GOVERN: { aliases: ['数据治理', '溯源', '大屏'], grep: 'GOVERN-' },
  OUTCOME: { aliases: ['我的成果', '成果管理', '分公司自主成果', '合规审查'], grep: 'OUTCOME-' },
  ACTIVITY: { aliases: ['活动管理', '活动补推', '批量导入', '5G消息'], grep: 'ACTIVITY-' },
  ORG: { aliases: ['组织管理', '系统管理', 'IHR', '同步'], grep: 'ORG-' },
  TRACK: { aliases: ['埋点', '运营埋点', '事件字典'], grep: 'TRACK-' }
}

export function versionProfile(version) {
  const key = String(version || '').trim()
  return VERSIONS[key] || null
}

/** 按最长别名匹配，避免「成果」这种短词先吃掉「成果集市」 */
const ALIAS_INDEX = Object.entries(ROUTES)
  .flatMap(([id, route]) => route.aliases.map((alias) => ({ id, alias, route })))
  .sort((a, b) => b.alias.length - a.alias.length)

export function findModule(text) {
  const raw = String(text || '')
  const hit = ALIAS_INDEX.find(({ alias }) => raw.includes(alias))
  return hit ? { id: hit.id, ...hit.route } : null
}

export function findVersion(text) {
  const raw = String(text || '')
  for (const [version, profile] of Object.entries(VERSIONS)) {
    if (profile.pattern.test(raw)) return { version, ...profile }
  }
  return null
}
