/**
 * 模块注册表 —— 用例编号前缀的**唯一事实源**。
 *
 * 为什么要有这个文件：
 *   旧体系有 35 个前缀（AC/AIA/AIQ/AS/MK/MKT/MS/PRM/DS/NAV/BNR/EC/PC/PO/FU/PR/SE/UR/IB/RB/DU/KB…），
 *   并且把这些前缀**按页面和端层切**（AIA-A=接口、AIA-B=界面、MKT=集市界面、MK=集市埋点）。
 *   结果是：新增一个页面就要再发明一个三字母缩写；缩略被占完后只能起 BD1/BD2 这种无语义的号；
 *   同一个页面「界面」和「埋点」分在两套前缀里，改版时各红各的，彼此不互相对照。
 *
 *   现在编号 = `模块 × 模块内序号`，模块是**产品能力域**，不是页面、也不是端层。
 *   端层（接口/界面/埋点）从编号里移出，改由标签表达（@api / @ui / @track）。
 *   这样：新增页面只是给某个已有模块加用例，编号规则不用变；
 *        新增能力域才需要在这里加一行，且必须显式声明前缀。
 *
 * 约束：
 *   - 键即前缀；2-6 个大写字母，全局唯一；
 *   - 一旦有文档/台账引用过某前缀，**不要改名**（改名等于让所有历史结论失效）；
 *   - 这里不定义「哪些用例属本模块」——那是 spec 的 describe 标签说了算。
 */

/**
 * 模块定义。键就是编号前缀（用例标题形如 `AI-07 …`）。字段含义：
 *   name    中文模块名，用于报告、用例表的模块分组
 *   pages   该模块覆盖的页面/入口（仅作文档与路由提示，不参与编号生成）
 *   legacy  旧前缀，只给「历史文档追溯」与一次性迁移脚本查表用；新代码不得产出这些前缀
 */
export const MODULES = {
  AI: {
    name: 'AI 助手',
    pages: ['AI 助手首页', '固定指标查询', '自由提问', '能力卡', '对话历史'],
    legacy: ['AI', 'AIA', 'AS', 'AIQ', 'CONV', 'NEWS']
  },
  MK: {
    name: '成果集市',
    pages: ['成果集市列表', '意向分流', '跨地市转化', '商机邮件', '我要应用'],
    legacy: ['MK', 'MKT', 'MS', 'FR']
  },
  PR: {
    name: '成果推广',
    pages: ['成果推广列表', '成果详情', 'Banner', '统计模块'],
    legacy: ['PRM', 'BNR', 'NAV', 'PS', 'PR']
  },
  AC: {
    name: '活动详情',
    pages: ['活动详情', '申报入口', 'MOA/H5'],
    legacy: ['AC', 'DT', 'DS']
  },
  AN: {
    name: '输出分析',
    pages: [
      '价值画像',
      '经济效益',
      '潜力挖掘',
      '漏斗诊断',
      '推广复盘',
      '情感洞察',
      '用户留存',
      '行业简报',
      '报告工作台',
      '查重',
      '知识库'
    ],
    // 旧前缀 PR 同属「推广复盘输出」，但 PR 在新体系里是「成果推广」。
    // 迁移顺序上必须先把 PR-01..03 归到 AN，再让 PRM/BNR/NAV/PS → PR。
    legacy: ['EC', 'PC', 'PO', 'FU', 'SE', 'UR', 'IB', 'RB', 'DU', 'KB', 'PR']
  },
  TR: {
    name: '埋点通用',
    pages: ['事件字典', '上报可靠性'],
    legacy: ['CF', 'RL']
  },
  CO: {
    name: '基础设施',
    pages: ['冒烟', '数据一致性', '能力命中', '增量契约'],
    legacy: ['SM', 'DATA', 'CAP', 'DELTA', 'UI']
  }
}

/** 端层：从编号里移出，改为标签。一个用例可以属于多个端层（如「三方一致」既查接口又查界面） */
export const TIERS = {
  api: { tag: '@api', name: '接口' },
  ui: { tag: '@ui', name: '界面' },
  track: { tag: '@track', name: '埋点' },
  visual: { tag: '@visual', name: '视觉基线' }
}

/** 所有合法的模块前缀（大写），顺序即用例表/报告的模块排序 */
export const MODULE_PREFIXES = Object.freeze(Object.keys(MODULES))

/** 前缀 → 模块定义 */
export const MODULE_BY_PREFIX = Object.freeze(
  Object.fromEntries(Object.entries(MODULES).map(([prefix, m]) => [prefix, { prefix, ...m }]))
)

/**
 * 旧前缀 → 新模块前缀。同一旧前缀被两个模块声明时（目前只有 PR），
 * 由 **LEGACY_ORDER** 顺序决定：先声明者优先。
 * PR 必须排在 PRM 所属的 PR 模块之前 —— PR-01..03 是「推广复盘输出」，归 AN；
 * 而「成果推广」的旧前缀 PRM/BNR/NAV/PS 不含歧义。
 */
const LEGACY_ORDER = ['AN', 'AI', 'MK', 'AC', 'PR', 'TR', 'CO']
export const LEGACY_PREFIX_MAP = Object.freeze(
  LEGACY_ORDER.filter((p) => MODULES[p]).reduce((acc, prefix) => {
    for (const old of MODULES[prefix].legacy) if (!(old in acc)) acc[old] = prefix
    return acc
  }, {})
)

/** 旧编号里带段字母（AIA-A01 / AIA-B17）的，统一映射到新前缀 + 原数字 */
export const LEGACY_TIERED = Object.freeze({
  AIA: { api: 'AI', ui: 'AI' }
})

/** 取模块定义；未知前缀返回 null */
export function moduleOf(prefix) {
  return MODULE_BY_PREFIX[String(prefix || '').toUpperCase()] || null
}

/** 编号 → 模块定义（如 'AI-07' → AI 模块） */
export function moduleOfId(id) {
  const m = /^([A-Z]{2,6})-\d+$/.exec(String(id || ''))
  return m ? moduleOf(m[1]) : null
}

/** 校验注册表自身合法：前缀格式、唯一性、旧前缀不与新前缀冲突 */
export function validateRegistry() {
  const problems = []
  for (const prefix of MODULE_PREFIXES) {
    if (!/^[A-Z]{2,6}$/.test(prefix)) problems.push(`前缀 "${prefix}" 必须是 2-6 个大写字母`)
    if (!MODULES[prefix].name) problems.push(`${prefix}: 缺 name`)
    if (!Array.isArray(MODULES[prefix].legacy)) problems.push(`${prefix}: legacy 必须是数组`)
  }
  for (const prefix of MODULE_PREFIXES) {
    const clash = MODULES[prefix].legacy.filter(
      (old) => MODULE_BY_PREFIX[old] && old !== prefix && LEGACY_PREFIX_MAP[old] !== prefix
    )
    if (clash.length) problems.push(`${prefix}: legacy 里含新体系前缀 ${clash.join('、')}，会造成歧义`)
  }
  return problems
}
