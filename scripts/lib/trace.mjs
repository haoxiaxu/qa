/**
 * 用例 ↔ 需求的双向溯源 —— 唯一规则来源。
 *
 * 编号 REQ-xxxx 由 `scripts/req-index.mjs` 从需求文档机械生成，只依赖章节结构，
 * 不依赖人工；spec 只负责声明「这条用例覆盖哪几条需求」。
 *
 * 于是两件事都变成可机检的：
 *   - 某条需求没有任何用例引用 → 测试缺口（check-traceability 报 ERROR）；
 *   - 某条用例引用了不存在的编号 → 凭想象写的用例（同样 ERROR）。
 *
 * 约定细节
 *   - 一条用例可以覆盖多条需求（一个交互同时验证「展示」与「校验」）；
 *   - 多条用例覆盖同一条需求是正常的（界面一条、接口一条、埋点一条）；
 *   - **不要求**每条需求都有用例：需求文档里存在 P2/延后项，未覆盖的必须显式
 *     登记在 docs/requirement-waivers.json，写明不测的理由，而不是悄悄放过。
 */
import fs from 'node:fs'
import path from 'node:path'

/**
 * 需求单元编号形态。全部带**三位版本段**，版本段在最前：
 *   REQ-<版本段>-<章节号去点>-<两位序号>   3.x 章节里的一条需求  例：REQ-181-311-02、REQ-180-32-01
 *   PUB-<版本段>-<两位序号>                3.7.1 的公共属性      例：PUB-181-01
 *   EVT-<版本段>-<两位序号>                3.7.1 的埋点事件      例：EVT-181-18
 * 埋点章节的正文是表格，属性与事件各占一个维度，用独立前缀比硬塞进 REQ-371-xx
 * 更贴近文档结构，也让「一个事件一条用例」的对应关系一眼可见。
 *
 * 版本段的存在使同一章节号在不同版本下不会撞号：`REQ-180-331-01` 是 1.8 的数据治理大屏，
 * `REQ-181-331-01` 是 1.8.1 的成果详情，两者语义完全不同。
 *
 * 仍接受**旧的未带版本形态**（`REQ-311-02` / `PUB-01` / `EVT-18`）：
 * 历史用例与台账里写的是旧编号，索引升级后它们必须继续能被读出来，
 * 否则一次升级会让全部既有用例变成「引用了不存在的需求」。
 */
export const REQ_ID =
  /(?:REQ-\d{3}-\d{3,5}-\d{2}|PUB-\d{3}-\d{2}|EVT-\d{3}-\d{2}|REQ-\d{3,5}-\d{2}|PUB-\d{2}|EVT-\d{2})/g

/** 声明行：`// @req REQ-311-02 REQ-311-03`（允许出现在用例体内任意位置，通常紧跟标题） */
const REQ_DECL = /^\s*\/\/\s*@req\s+(.+)$/

/**
 * 扫 specs 目录，抽取每条用例的编号与它声明的需求。
 *
 * 只做文本层解析：用例体以 `test(...)` 起、到下一个 `})` 或下一个 `test(` 止。
 * 足够覆盖本仓库的写法，且比 AST 更容易解释与排错。
 *
 * @returns {{ id: string, reqs: string[], file: string, line: number, title: string }[]}
 */
export function scanRequirementLinks(rootDir) {
  const specsDir = path.join(rootDir, 'specs')
  if (!fs.existsSync(specsDir)) return []

  const out = []
  for (const file of walk(specsDir)) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/')
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    let i = 0
    while (i < lines.length) {
      const line = lines[i]
      /**
       * 支持三种声明形态：
       *   test('…')         普通
       *   test.only('…')    聚焦等修饰
       *   apiTest('…')      用别名导入的 test（同一文件里既要 ui 又要 api 时，
       *                     `import { test as apiTest } from '../../src/fixtures/api'`）
       * 漏掉第三种会让整份文件的接口用例静默掉出溯源与门禁。
       */
      const m = line.match(
        /^\s*(?:test(?:\.[a-zA-Z]+)?|[a-zA-Z]+Test)\(\s*(['"`])([A-Z]{2,10}-\d{3})\s+([^@'"`]*)/
      )
      if (!m) {
        i += 1
        continue
      }
      const start = i
      i += 1
      // 括号平衡找出用例体结束位置。参数化用例体内含模板字符串，
      let depth = 0
      const body = []
      while (i < lines.length) {
        const l = lines[i]
        body.push(l)
        for (const ch of l) {
          if (ch === '{') depth += 1
          else if (ch === '}') depth -= 1
        }
        i += 1
        if (depth <= 0 && i > start) break
      }
      out.push({
        id: m[2],
        reqs: body.flatMap((l) => (l.match(REQ_DECL) || ['', ''])[1].match(REQ_ID) || []),
        // 范围外用例：显式声明「本版需求文档无此条目」，不算「没声明需求」。
        // 它没有 reqs 是刻意的 —— 编一个不存在的编号会让溯源链假装完整。
        outOfScope: body.some((l) => /^\s*\/\/\s*@out-of-scope\s+\S+/.test(l)),
        file: rel,
        line: start + 1,
        title: m[3].trim()
      })
    }

    // 去掉重复需求引用（同一个用例体内多处声明）
    for (const link of out) if (link.file === rel) link.reqs = [...new Set(link.reqs)]
  }
  return out
}

function walk(dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(full))
    else if (e.name.endsWith('.spec.ts')) out.push(full)
  }
  return out
}

/**
 * 读取需求索引。没有索引时返回 null —— 调用方应提示先跑 req-index，
 * 而不是拿一份空索引把「所有需求都未覆盖」当成结论。
 */
export function loadRequirementIndex(rootDir) {
  const p = path.join(rootDir, 'docs', 'requirements', 'index.json')
  if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'))
  // 旧索引在切到 1.8 三页面口径时被移除；第五阶段的治理快照结构相同（requirements/
  // exclusions/notes），取最新版本兜底，避免整条追溯检查因「文件不在」而中止。
  const versions = path.join(rootDir, 'docs', 'requirement-governance', 'versions')
  if (!fs.existsSync(versions)) return null
  const latest = fs.readdirSync(versions, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().at(-1)
  const snapshot = latest ? path.join(versions, latest, 'index.json') : ''
  return snapshot && fs.existsSync(snapshot) ? JSON.parse(fs.readFileSync(snapshot, 'utf8')) : null
}

/** 读取豁免登记：{ "REQ-xxxx": "不测理由" } */
export function loadWaivers(rootDir) {
  const p = path.join(rootDir, 'docs', 'requirement-waivers.json')
  if (!fs.existsSync(p)) return {}
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf8'))
    return data.waivers || {}
  } catch {
    return {}
  }
}

/**
 * 交叉核对：需求 → 用例、用例 → 需求。
 *
 * @returns {{
 *   links: object[],
 *   unknownReqIds: {reqId: string, cases: string[]}[],
 *   uncovered: object[],
 *   uncoveredWithoutWaiver: object[],
 *   casesWithoutReq: object[],
 *   duplicatedIds: string[]
 * }}
 */
export function checkTraceability(rootDir) {
  const index = loadRequirementIndex(rootDir)
  if (!index) throw new Error('缺少 docs/requirements/index.json，先跑 node scripts/req-index.mjs')

  const links = scanRequirementLinks(rootDir)
  const known = new Set(index.requirements.map((r) => r.id))
  const waivers = loadWaivers(rootDir)

  // 用例 → 需求：引用了不存在的编号
  const unknownMap = new Map()
  for (const link of links) {
    for (const reqId of link.reqs) {
      if (known.has(reqId)) continue
      if (!unknownMap.has(reqId)) unknownMap.set(reqId, [])
      unknownMap.get(reqId).push(`${link.id}(${link.file}:${link.line})`)
    }
  }

  // 需求 → 用例：哪些需求没有任何用例引用
  const covered = new Set()
  for (const link of links) for (const reqId of link.reqs) if (known.has(reqId)) covered.add(reqId)

  const uncovered = index.requirements.filter((r) => !covered.has(r.id))
  const uncoveredWithoutWaiver = uncovered.filter((r) => !waivers[r.id])

  // 用例没声明任何需求。
  // 范围外用例（带 @out-of-scope 标记）不算在内：它们已显式说明「本版需求文档无此条目」，
  // 计入「没声明需求」会逼迫作者去编一个不存在的编号 —— 那才是真正的溯源断裂。
  const casesWithoutReq = links.filter((l) => l.reqs.length === 0 && !l.outOfScope)
  const outOfScopeCases = links.filter((l) => l.outOfScope)

  // 编号重复（同一个编号在多条用例里出现，需要显式认领实例数）
  const counts = new Map()
  for (const l of links) counts.set(l.id, (counts.get(l.id) || 0) + 1)
  const duplicatedIds = [...counts.entries()].filter(([, n]) => n > 1).map(([id]) => id)

  return {
    links,
    unknownReqIds: [...unknownMap.entries()].map(([reqId, cases]) => ({ reqId, cases })),
    uncovered,
    uncoveredWithoutWaiver,
    casesWithoutReq,
    outOfScopeCases,
    duplicatedIds
  }
}
