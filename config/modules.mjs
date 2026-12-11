/**
 * 模块注册表 —— 用例编号前缀的**唯一事实源**。
 *
 * 编号 = `模块 × 模块内序号`，如 `AI-07`、`MK-12`。
 * 模块是**产品能力域**（需求文档的 3.x 章节就是它的边界），不是页面、也不是端层。
 *
 
 * 端层（接口/界面/埋点/视觉）由标签表达：@api / @ui / @track / @visual。
 * 版本同理，由 @181 / @r180 / @170 表达，与端层正交。
 *
 * 约束：
 *   - 键即前缀；2-6 个大写字母，全局唯一；
 *   - `sections` 声明该模块**承接**哪些需求章节，这是需求→用例的唯一挂载点；
 *   - 一旦有文档/台账引用过某前缀，**不要改名**（改名等于让所有历史结论失效）；
 *   - 这里不定义「哪些用例属本模块」——那是 spec 的 describe 标签说了算。
 */

/**
 * 模块定义。键就是编号前缀（用例标题形如 `AI-07 …`、`MARKET-03 …`）。
 *
 * 前缀命名规则：**用一眼能读懂的业务英文词，不用自造缩写**。
 *   AI / MARKET / GOVERN / OUTCOME / ACTIVITY / ORG / TRACK
 *新增页面仍然只是给已有模块
 * 加序号，不需要新增前缀；只有新增**能力域**（需求文档里新开一个 3.x 大节）
 * 才需要在这里加一行。
 *
 * 字段含义：
 *   name      中文模块名，用于报告与用例表的模块分组
 *   sections  承接的需求章节号。**按版本登记**：`{ '1.8.1': [...], '1.8.0': [...] }`
 *   pages     该模块覆盖的页面/入口（仅作文档与路由提示，不参与编号生成）
 *
 * 为什么 sections 要按版本分开：
 *   各版本文档的 3.x 章节号会整体平移。1.8.0 的成果集市在 `3.2`、数据治理在 `3.3.1`；
 *   1.8.1 的成果集市在 `3.3.1`、数据治理在 `3.2.1`。若章节表是一维的，
 *   `3.3.1` 会同时是「成果集市」和「数据治理」，模块归属必然错一个。
 *   需求编号里的版本段让两版可以共存，这里再让章节归属也能共存。
 */
import { PROJECT_CONFIG } from './project-settings.mjs'
const DEFAULT_MODULES = {
  AI: {
    name: 'AI 助手',
    sections: {
      '1.8.1': ['3.1.1', '3.1.2', '3.1.3', '3.1.4', '3.1.5', '3.1.6', '3.1.7', '3.1.8', '3.1.9', '3.1.10', '3.1.11', '3.1.12', '3.1.13', '3.1.14'],
      '1.8.0': ['3.1.1']
    },
    pages: [
      'AI 助手首页',
      '智能数据分析（固定指标 / 自由提问）',
      '可信知识底座',
      '价值画像',
      '经济效益测算',
      '潜力挖掘',
      '漏斗诊断',
      '推广复盘',
      '情感洞察',
      '用户留存',
      '行业简报',
      '报告工作台',
      '成果查重',
      '成果知识库',
      '查重历史'
    ]
  },
  MARKET: {
    name: '成果集市',
    sections: {
      '1.8.1': ['3.3.1'],
      '1.8.0': ['3.2']
    },
    pages: ['成果详情', '我要应用', '意向确认弹窗', '跨地市转化分流', '商机确认邮件']
  },
  PROMOTION: {
    name: '成果推广',
    sections: {
      '1.8.1': ['1.7-3.4', '1.7-3.4.1'],
      // 1.8.0 文档没有成果推广章节（仅数据治理埋点提及），故不登记章节。
      // 该模块的用例仍以 1.7 需求编号存在，见 docs/requirements/index.json。
      '1.8.0': []
    },
    pages: ['活动列表', '活动详情', '我要申报', '历史申报', '推广统计']
  },
  // 1.8.1 需求文档新增的能力域（3.2 / 3.4 / 3.5 / 3.6 / 3.7）。
  // 重新开始后按 1.8.1 文档重新生成用例，这些前缀承接对应章节的需求编号。
  GOVERN: {
    name: '数据治理',
    sections: { '1.8.1': ['3.2.1'] },
    pages: ['成果流程数据溯源大屏']
  },
  OUTCOME: {
    name: '成果管理',
    sections: { '1.8.1': ['3.4.1', '3.4.2'] },
    pages: ['我的成果-新建/编辑', '审批全流程', '合规审查', '分公司自主成果']
  },
  ACTIVITY: {
    name: '活动管理',
    sections: { '1.8.1': ['3.5.1', '3.5.2'] },
    pages: ['5G 消息对接', '活动补推', '推送范围选人弹窗', '任务中心']
  },
  ORG: {
    name: '系统管理',
    sections: { '1.8.1': ['3.6.1'] },
    pages: ['组织管理', '用户管理', '同步配置']
  },
  TRACK: {
    name: '运营数据埋点',
    sections: { '1.8.1': ['3.7.1'] },
    pages: ['首页', '成果集市', '成果详情', '资讯专区', 'AI 助手', '活动详情']
  }
}

export const MODULES = PROJECT_CONFIG.modules
  ? Object.fromEntries(Object.entries(PROJECT_CONFIG.modules).map(([key, value]) => [key, { sections: {}, pages: [], ...value }])) : DEFAULT_MODULES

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

/** 需求章节号 → 模块前缀，**按版本嵌套**：{ '1.8.1': { '3.3.1': 'MARKET' }, '1.8.0': { '3.2': 'MARKET' } } */
export const MODULE_BY_SECTION = Object.freeze(
  Object.entries(MODULES).reduce((acc, [prefix, m]) => {
    for (const [version, sections] of Object.entries(m.sections || {})) {
      acc[version] = acc[version] || {}
      for (const s of sections) acc[version][s] = prefix
    }
    return acc
  }, {})
)

/** 取模块定义；未知前缀返回 null */
export function moduleOf(prefix) {
  return MODULE_BY_PREFIX[String(prefix || '').toUpperCase()] || null
}

/** 编号 → 模块定义（如 'AI-07' → AI 模块） */
export function moduleOfId(id) {
  const m = /^([A-Z]{2,10})-\d+$/.exec(String(id || ''))
  return m ? moduleOf(m[1]) : null
}

/**
 * 需求章节号 → 模块定义。
 *
 * **必须传版本**：同一个章节号在不同版本下归属不同模块（1.8.0 的 `3.3.1` 是数据治理，
 * 1.8.1 的 `3.3.1` 是成果集市）。不传版本时无法判断，返回 null 而不是猜一个。
 */
export function moduleOfSection(section, version) {
  const key = String(section || '').trim()
  const ver = String(version || '').trim()
  if (!key || !ver) return null
  const prefix = (MODULE_BY_SECTION[ver] || {})[key]
  return prefix ? MODULE_BY_PREFIX[prefix] : null
}

/** 某个版本的章节号集合（用于判断「这个章节在本版是否有主人」） */
export function sectionsOfVersion(version) {
  return Object.freeze({ ...(MODULE_BY_SECTION[String(version || '').trim()] || {}) })
}

/**
 * 校验注册表自身合法：
 *   - 前缀格式、唯一性；
 *   - sections 必须是「版本 → 章节数组」的对象；
 *   - **同一版本内**需求章节不能挂在两个模块下（否则用例归属不唯一）。
 *     跨版本同名章节是正常的（章节号会随版本平移），不视为冲突。
 */
export function validateRegistry() {
  const problems = []
  const seenSection = new Map()

  for (const prefix of MODULE_PREFIXES) {
    if (!/^[A-Z]{2,10}$/.test(prefix)) problems.push(`前缀 "${prefix}" 必须是 2-10 个大写字母`)
    if (!MODULES[prefix].name) problems.push(`${prefix}: 缺 name`)
    const sections = MODULES[prefix].sections
    const okSections =
      sections && typeof sections === 'object' && !Array.isArray(sections) &&
      Object.values(sections).every((v) => Array.isArray(v))
    if (!okSections) problems.push(`${prefix}: sections 必须是 { '版本': ['章节', …] } 形式`)
    if (!Array.isArray(MODULES[prefix].pages)) problems.push(`${prefix}: pages 必须是数组`)

    for (const [version, list] of Object.entries(okSections ? sections : {})) {
      for (const s of list) {
        const key = `${version}|${s}`
        if (seenSection.has(key)) {
          problems.push(`${version} 的章节 ${s} 同时挂在 ${seenSection.get(key)} 与 ${prefix} 下`)
        } else {
          seenSection.set(key, prefix)
        }
      }
    }
  }
  return problems
}
