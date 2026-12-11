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
import { loadCaseFile } from './case-source.mjs'

/** 端层白名单，与 config/modules.mjs 的 TIERS 保持一致 */
export const CATALOG_TIERS = ['api', 'ui', 'track', 'visual']
const PRIOS = ['P0', 'P1', 'P2']

/**
 * 用例清单的**唯一展开入口**。
 *
 * 事实源是「测试用例表」（docs/测试用例表-<版本>-*.xlsx，人工签署过的那张）。
 * `config/case-catalog.mjs` 只在两种情况下使用：
 *   1. 还没有表（首次 clone / 新版本 bootstrap）；
 *   2. 显式传 `{ source: 'seed' }`（`table:build` 首次生成表时不能从表读表）。
 *
 * 返回形状与旧的种子展开完全一致，上层脚本不需要知道自己读的是表还是种子。
 * 这样 gen-specs / check-spec-sync / check-oracle / coverage / sync-registry
 * 全部自动切到同一份数据，不会再出现「表改了、spec 不知道」的第二事实源。
 *
 * @param {{ source?: 'auto'|'table'|'seed' }} [opts]
 * @returns {{ id: string, module: string, prefix: string, seq: number,
 *             title: string, reqs: string[], tier: string, prio: string,
 *             params?: { key: string, args: object, label: string }[],
 *             instances: number, paramKeys: string[],
 *             blocked?: string, why?: string, data?: string,
 *             source?: 'table'|'seed' }[]}
 */
export function expandCatalog(opts = {}) {
  const source = opts.source || 'auto'
  if (source === 'seed') return expandSeed()
  try {
    return expandTable()
  } catch (e) {
    if (source === 'table' || process.env.CASE_TABLE || !String(e.message).startsWith('找不到用例表')) throw e
    process.stderr.write(`[catalog] 读用例表失败，回退种子清单：${e.message}\n`)
    return expandSeed()
  }
}

let tableCache = null

/** 用例表 → 与种子展开一致的形状（编号、模块、参数组都在这里补齐） */
function expandTable() {
  const { cases, file } = loadCaseFile()
  tableCache = cases.map((c) => ({
    ...c,
    id: c.id,
    module: c.module,
    prefix: c.prefix,
    seq: Number(c.id.split('-')[1]) || 0,
    title: String(c.title || '').trim(),
    reqs: c.reqs,
    tier: c.tier,
    prio: c.prio,
    ...(c.params ? { params: c.params, paramKeys: c.paramKeys } : {}),
    instances: c.instances,
    ...(c.assert ? { assert: c.assert } : {}),
    // 表里「需求出处」留空的行，case-source 会合成 outOfScope；原样带出，溯源检查才认
    ...(c.outOfScope ? { outOfScope: c.outOfScope } : {}),
    source: 'table',
    tableFile: file
  }))
  return tableCache
}

/** 清缓存：同一进程里改完表再读（AI 合并草稿、CLI 连续命令）用 */
export function resetCatalogCache() {
  tableCache = null
}

/** 种子清单展开（仅 bootstrap 与 table:build 使用） */
function expandSeed() {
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
        // 范围外：本版需求文档里没有该条目，但页面功能真实存在（历史版本继承）。
        // 必须显式写 { source, reason }，既不伪造需求编号，也不让用例静默脱离需求覆盖统计。
        ...(e.outOfScope ? { outOfScope: e.outOfScope } : {}),
        // assert 是「验什么」的语义声明，由 src/capabilities/oracles 解释执行；
        // spec 必须原样带上它，否则用例退回「只跑链路不验语义」。
        ...(e.assert ? { assert: e.assert } : {}),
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

/**
 * 清单里哪些编号声明了 assert —— 供 scripts/lib/implemented.mjs 判定「委托式断言算不算已实现」。
 *
 * 单独提供一个函数而不是让调用方自己读 CATALOG：编号有「显式 id / 侧车映射 / 顺序」三种来源，
 * 只有 expandCatalog 知道最终编号。调用方拿错口径就会出现「清单有 assert、扫描却认不出」的假挂起。
 *
 * @returns {(id: string) => boolean}
 */
export function catalogAssertPredicate() {
  const withAssert = new Set(expandCatalog().filter((c) => c.assert).map((c) => c.id))
  return (id) => withAssert.has(id)
}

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
 * 需求条目的版本归属。
 *
 * 以条目自带的 `version` 为准；老索引没有这个字段时，退回编号里的版本段
 * （REQ-181-xxx → 1.8.1）。两者都取不到返回 null —— 归属不明的条目不能被悄悄排除，
 * 调用方应当照常把它算进覆盖检查。
 */
export function requirementVersion(requirement) {
  const tagged = String((requirement && requirement.version) || '').trim()
  if (tagged) return tagged
  const m = /^REQ-(\d)(\d)(\d)-/.exec(String((requirement && requirement.id) || ''))
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null
}

/**
 * 按版本取需求单元 —— 覆盖检查的分母。
 *
 * 需求索引是整份产品文档的累积（当前 1.8.0 的 102 条 + 1.8.1 的 154 条都在里面），
 * blob 里还混着 1.6/1.7 的章节；而用例表、台账、门禁只维护当前版本。
 * 拿全量当分母会产出一百多条「无对应用例」的假缺口——它们不是漏测，
 * 是本轮不维护的历史版本，逼着人去写豁免反而把真实缺口埋掉。
 */
export function scopeRequirements(requirementIndex, version) {
  const all = (requirementIndex && requirementIndex.requirements) || []
  const wanted = String(version || '').trim()
  if (!wanted) return all
  return all.filter((r) => {
    const tagged = requirementVersion(r)
    return tagged === null || tagged === wanted
  })
}

/**
 * 校验清单本身。
 * @param {object} requirementIndex docs/requirements/index.json 的内容
 * @param {{ version?: string }} [opts] version 只影响「覆盖」这一项的分母；编号引用仍对全量索引校验
 * @returns {{ problems: string[], warnings: string[] }}
 */
export function validateCatalog(requirementIndex, { version } = {}) {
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
    //
    // 两种合法形态，二者只能取一：
    //   A. 覆盖本版需求 → reqs 里每个编号都必须在需求索引中存在
    //   B. 明确声明范围外 → outOfScope: { source, reason }，reqs 必须为空
    //
    // 为什么需要 B：PROMOTION 的 4 条用例断言的是真实存在的页面功能（/promotionManage
    // 活动列表、关键词检索、详情跳转），但 1.8.1 需求文档里没有「成果推广活动列表」这一节
    // ——它来自更早的版本。旧清单给它们编了 REQ-1734-01/02 这种不存在的编号，
    // 校验报错后看起来像「清单写错了」，真实原因是「需求文档里没有」。
    // 编造编号会让溯源链断开（用例→需求→文档 全对不上），比不覆盖更糟。
    const outOfScope = x.outOfScope
    if (outOfScope) {
      if (!outOfScope.source || !String(outOfScope.source).trim()) {
        problems.push(`${at}: 声明了 outOfScope 但没写 source（该功能出自哪份需求/哪个版本）`)
      }
      if (!outOfScope.reason || String(outOfScope.reason).trim().length < 8) {
        problems.push(`${at}: 声明了 outOfScope 但 reason 太短，说不清为什么不在本版需求范围内`)
      }
      if (Array.isArray(x.reqs) && x.reqs.length) {
        problems.push(`${at}: 同时声明了 outOfScope 和 reqs，二者只能取一（范围外就不该挂需求编号）`)
      }
    } else {
      if (!Array.isArray(x.reqs) || !x.reqs.length) problems.push(`${at}: 没有声明覆盖的需求编号`)
      for (const r of x.reqs || []) {
        if (!known.has(r)) problems.push(`${at}: 引用了不存在的需求编号 ${r}`)
      }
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
        } else if (!Object.keys(p.args).length && x.source !== 'table') {
          // 表里只登记参数组 key，具体 args 由用例体按 key 取样本；种子清单才要求写 args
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
  // 需求覆盖：每个单元至少一条用例。分母按版本收口，否则历史版本的章节会变成假缺口。
  const covered = new Set()
  for (const x of cases) for (const r of x.reqs || []) if (known.has(r)) covered.add(r)
  for (const r of scopeRequirements(requirementIndex, version)) {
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

/** 按编号取一条用例；找不到时抛出可执行的错误，而不是返回 undefined 让 spec 崩在别处 */
export function caseById(id) {
  const hit = expandCatalog().find((c) => c.id === id)
  if (!hit) {
    throw new Error(
      `用例清单 config/case-catalog.mjs 里没有 ${id}。修法：改清单后重新生成 spec（npm run specs:gen），不要手写编号。`
    )
  }
  if (!hit.assert && !['agent', 'manual'].includes(hit.executionMode)) {
    throw new Error(
      `用例 ${id} 没有 assert 字段（只跑了链路、没验语义）。修法：在 config/case-catalog.mjs 里为该用例补 assert: { type: '...', ... }。`
    )
  }
  return hit
}
