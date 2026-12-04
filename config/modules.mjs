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
 *   sections  承接的需求章节号（docs/requirements/1.8.1.txt 的 3.x 编号）
 *   pages     该模块覆盖的页面/入口（仅作文档与路由提示，不参与编号生成）
 */
export const MODULES = {
  AI: {
    name: 'AI 助手',
    sections: ['3.1.1', '3.1.2', '3.1.3', '3.1.4', '3.1.5', '3.1.6', '3.1.7', '3.1.8', '3.1.9', '3.1.10', '3.1.11', '3.1.12', '3.1.13', '3.1.14'],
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
    sections: ['3.3.1'],
    pages: ['成果详情', '我要应用', '意向确认弹窗', '跨地市转化分流', '商机确认邮件']
  },
  GOVERN: {
    name: '数据治理',
    sections: ['3.2.1'],
    pages: ['成果流程数据溯源大屏', '溯源视图', '数据权限']
  },
  OUTCOME: {
    name: '成果管理',
    sections: ['3.4.1', '3.4.2'],
    pages: ['我的成果（新建/编辑）', '分公司自主成果', '申报材料预览', '合规审查']
  },
  ACTIVITY: {
    name: '活动管理',
    sections: ['3.5.1', '3.5.2'],
    pages: ['5G 消息对接', '活动补推', '用户名单批量导入', '推送范围选人']
  },
  ORG: {
    name: '系统管理',
    sections: ['3.6.1'],
    pages: ['组织管理', 'IHR 同步', '同步结果报告']
  },
  TRACK: {
    name: '运营埋点',
    sections: ['3.7.1'],
    pages: ['公共属性', '分模块事件清单', '活动详情页埋点']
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

/** 需求章节号 → 模块前缀 */
export const MODULE_BY_SECTION = Object.freeze(
  Object.entries(MODULES).reduce((acc, [prefix, m]) => {
    for (const s of m.sections) acc[s] = prefix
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

/** 需求章节号 → 模块定义 */
export function moduleOfSection(section) {
  const prefix = MODULE_BY_SECTION[String(section || '').trim()]
  return prefix ? MODULE_BY_PREFIX[prefix] : null
}

/**
 * 校验注册表自身合法：
 *   - 前缀格式、唯一性；
 *   - 需求章节不能挂在两个模块下（否则用例归属不唯一）。
 */
export function validateRegistry() {
  const problems = []
  const seenSection = new Map()

  for (const prefix of MODULE_PREFIXES) {
    if (!/^[A-Z]{2,10}$/.test(prefix)) problems.push(`前缀 "${prefix}" 必须是 2-10 个大写字母`)
    if (!MODULES[prefix].name) problems.push(`${prefix}: 缺 name`)
    if (!Array.isArray(MODULES[prefix].sections)) problems.push(`${prefix}: sections 必须是数组`)
    if (!Array.isArray(MODULES[prefix].pages)) problems.push(`${prefix}: pages 必须是数组`)

    for (const s of MODULES[prefix].sections || []) {
      if (seenSection.has(s)) {
        problems.push(`需求章节 ${s} 同时挂在 ${seenSection.get(s)} 与 ${prefix} 下`)
      } else {
        seenSection.set(s, prefix)
      }
    }
  }
  return problems
}
