/**
 * 用例清单的展开与校验 —— 把 config/case-catalog.mjs 变成带编号的用例列表。
 *
 * 编号规则：`<模块前缀>-<三位序号>`。稳定编号由 `config/case-ids.json` 侧车固定
 * （见 scripts/lib/case-ids.mjs）：同一「前缀 + 标题」永远拿同一个号，中间插入不再后移。
 * 侧车不存在时退回旧的「按清单出现顺序编号」，保证首次 clone 可生成。
 */
import { CATALOG } from '../../config/case-catalog.mjs'
import { MODULES, MODULE_PREFIXES } from '../../config/modules.mjs'
import { isValidCaseId } from './case-id.mjs'
import { keyOf, loadIdDoc, nextSeqFactory } from './case-ids.mjs'

/** 端层白名单，与 config/modules.mjs 的 TIERS 保持一致 */
export const CATALOG_TIERS = ['api', 'ui', 'track', 'visual']
const PRIOS = ['P0', 'P1', 'P2']

/**
 * 展开清单：给每条用例分配编号，并把 params 展开成实例。
 * @returns {{ id: string, module: string, prefix: string, seq: number,
 *             title: string, reqs: string[], tier: string, prio: string,
 *             params?: { key: string, args: object, label: string }[],
 *             instances: number, paramKeys: string[],
 *             blocked?: string, why?: string, data?: string }[]}
 */
export function expandCatalog() {
  const out = []
  const idDoc = loadIdDoc()
  const frozen = Object.keys(idDoc.ids).length > 0
  const used = new Set(Object.values(idDoc.ids))
  for (const prefix of MODULE_PREFIXES) {
    for (const e of CATALOG[prefix] || []) if (e.id) used.add(e.id)
  }
  const nextId = nextSeqFactory(used)

  for (const prefix of MODULE_PREFIXES) {
    const entries = CATALOG[prefix]
    if (!entries) continue
    entries.forEach((e, i) => {
      const seq = i + 1
      const legacy = `${prefix}-${String(seq).padStart(3, '0')}`
      // 显式 id > 侧车映射 > 模块最大号 +1（未冻结时退回出现顺序）
      const id = e.id || (frozen ? idDoc.ids[keyOf(prefix, e.title)] || nextId(prefix) : legacy)
      out.push({
        id,
        module: MODULES[prefix].name,
        prefix,
        seq,
        title: e.title,
        reqs: e.reqs,
        tier: e.tier,
        prio: e.prio,
        // 参数化：一条用例按数据组展开成 N 个同名实例
        ...(e.params
          ? {
              params: e.params.map((p) => ({ key: p.key, args: p.args, label: p.label || p.key })),
              paramKeys: e.params.map((p) => p.key)
            }
          : {}),
        instances: e.params ? e.params.length : 1,
        ...(e.blocked ? { blocked: e.blocked } : {}),
        ...(e.why ? { why: e.why } : {}),
        ...(e.data ? { data: e.data } : {}),
        // table 是人工设计的步骤/输入/预期，必须原样带到 recipe，否则又退回按标题套模板
        ...(e.table ? { table: e.table } : {})
      })
    })
  }
  return out
}

/**
 * 实例标题后缀。gen-specs 生成标题、required-set 解析实例都走这一个函数，
 * 保证「生成时的拼法」与「解析时的认法」永远一致。
 */
export const PARAM_SEPARATOR = '｜'

/** 某条参数化用例的第 N 个实例的完整标题（不含标签） */
export function instanceTitle(caseRec, instance) {
  return `${caseRec.id} ${caseRec.title}${PARAM_SEPARATOR}${instance.label}`
}

/** 统计：用例数 / 实例数 / 参数化用例数 */
export function paramStats(cases) {
  const parametrized = cases.filter((c) => c.instances > 1)
  return {
    cases: cases.length,
    instances: cases.reduce((a, c) => a + c.instances, 0),
    parametrized: parametrized.length,
    expanded: parametrized.reduce((a, c) => a + c.instances, 0),
    /** 清单里声明了 params（实例数 > 1）的编号，用于与 spec 里的重复编号对账 */
    expandedKeys: new Set(parametrized.map((c) => c.id))
  }
}

/** 清单里声明了但注册表没有的模块键（写错键名时用例会静默消失，必须报出来） */
export function orphanCatalogKeys() {
  return Object.keys(CATALOG).filter((k) => !MODULE_PREFIXES.includes(k))
}

/**
 * 校验清单本身。
 * @param {object} requirementIndex docs/requirements/index.json 的内容
 * @returns {{ problems: string[], warnings: string[] }}
 */
export function validateCatalog(requirementIndex) {
  const problems = []
  const warnings = []
  const known = new Set(requirementIndex.requirements.map((r) => r.id))
  const cases = expandCatalog()

  for (const k of orphanCatalogKeys()) {
    problems.push(`config/case-catalog.mjs 里的模块键 "${k}" 不在 config/modules.mjs 中`)
  }

  // 编号合法 + 唯一
  const seen = new Map()
  for (const x of cases) {
    if (!isValidCaseId(x.id)) problems.push(`${x.id}: 编号不合法（应为 前缀-三位序号）`)
    if (!x.id.startsWith(`${x.prefix}-`)) problems.push(`${x.id}: 编号前缀与模块 ${x.prefix} 不一致`)
    if (seen.has(x.id)) problems.push(`${x.id}: 编号重复（与第 ${seen.get(x.id)} 条冲突）`)
    seen.set(x.id, x.seq)
  }

  for (const x of cases) {
    const at = `${x.id} ${x.title}`

    // 标题
    if (!x.title || !x.title.trim()) problems.push(`${at}: 标题为空`)
    if (/@/.test(x.title)) problems.push(`${at}: 标题里不要写标签，标签由 tier/prio 生成`)

    // 需求
    if (!Array.isArray(x.reqs) || !x.reqs.length) problems.push(`${at}: 没有声明覆盖的需求编号`)
    for (const r of x.reqs || []) {
      if (!known.has(r)) problems.push(`${at}: 引用了不存在的需求编号 ${r}`)
    }

    // 端层与优先级
    if (!CATALOG_TIERS.includes(x.tier)) {
      problems.push(`${at}: tier="${x.tier}" 不在 ${CATALOG_TIERS.join('/')} 中`)
    }
    if (!PRIOS.includes(x.prio)) problems.push(`${at}: prio="${x.prio}" 不在 ${PRIOS.join('/')} 中`)

    // 挂了但没写原因，等于把「不知道为什么不测」留在仓库里
    if ('blocked' in x && !String(x.blocked || '').trim()) {
      problems.push(`${at}: 标了 blocked 但没写原因`)
    }

    // 参数化：key 必须唯一且能当文件名，args 必须是对象
    if (x.params) {
      if (!x.params.length) {
        problems.push(`${at}: params 是空数组。要么删掉 params，要么至少给一个数据组`)
      }
      const seenKey = new Map()
      for (const p of x.params) {
        if (!/^[A-Za-z0-9_]{1,32}$/.test(String(p.key || ''))) {
          problems.push(`${at}: 参数 key="${p.key}" 不合法（只能用字母/数字/下划线，≤32 字符，会用于测试数据文件名）`)
        }
        if (seenKey.has(p.key)) {
          problems.push(`${at}: 参数 key "${p.key}" 重复（第 ${seenKey.get(p.key)} 组与当前组冲突）`)
        }
        seenKey.set(p.key, p.key)
        if (!p.args || typeof p.args !== 'object' || Array.isArray(p.args)) {
          problems.push(`${at}: 参数 "${p.key}" 的 args 必须是对象`)
        } else if (!Object.keys(p.args).length) {
          problems.push(`${at}: 参数 "${p.key}" 的 args 是空对象，展开后每个实例都一模一样`)
        }
        // label 会进标题，不能带分隔符或标签，否则标题解析会错位
        if (p.label && (p.label.includes(PARAM_SEPARATOR) || /@/.test(p.label))) {
          problems.push(`${at}: 参数 "${p.key}" 的 label 不能包含 "${PARAM_SEPARATOR}" 或 "@"（会破坏标题解析）`)
        }
      }
    }
  }

  // 同模块内标题重复：多半是复制粘贴忘改
  const titleSeen = new Map()
  for (const x of cases) {
    const key = `${x.prefix}|${x.title.trim()}`
    if (titleSeen.has(key)) {
      problems.push(`${x.id} 与 ${titleSeen.get(key)} 同模块同标题："${x.title}"`)
    } else {
      titleSeen.set(key, x.id)
    }
  }

  // 需求覆盖：每个单元至少一条用例
  const covered = new Set()
  for (const x of cases) for (const r of x.reqs || []) if (known.has(r)) covered.add(r)
  for (const r of requirementIndex.requirements) {
    if (!covered.has(r.id)) warnings.push(`${r.id} [${r.section}] 无对应用例：${r.text.slice(0, 50)}`)
  }

  return { problems, warnings }
}

/** 统计：按模块与端层 */
export function catalogStats(cases) {
  const byModule = {}
  const byTier = {}
  const byPrio = {}
  const bySection = {}
  for (const x of cases) {
    byModule[x.module] = (byModule[x.module] || 0) + 1
    byTier[x.tier] = (byTier[x.tier] || 0) + 1
    byPrio[x.prio] = (byPrio[x.prio] || 0) + 1
    for (const r of x.reqs) {
      const sec = r.startsWith('REQ-') ? null : '3.7.1'
      const key = sec || null
      if (key) bySection[key] = (bySection[key] || 0) + 1
    }
  }
  return { byModule, byTier, byPrio }
}
