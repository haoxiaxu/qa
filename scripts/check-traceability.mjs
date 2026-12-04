/**
 * 用例追溯检查：
 * 1) 登记表（docs/case-registry.json）内编号唯一；
 * 2) 每个编号都能在 specs 中找到对应 test；
 * 3) specs 里没有登记表之外的孤编号；
 * 4) 需求出处能在对应版本的需求正文里找到章节；
 * 5) 归档编号（registry.archivedCases）不得再次出现在 specs 里，否则说明「复活」了旧编号。
 *
 * 归档为什么必须是一等公民：
 *   20 轮回归计划里的 20 条 RG-* 编号实现时全部改用 AIA-*，登记表一直留着它们，
 *   于是 check-traceability 长期 exit 1 —— 而一个长期红的检查等于没有检查。
 *   直接删除会丢掉「曾经规划过、被谁替代」这段溯源，所以改成归档：
 *   归档条目保留原字段 + archivedReason + replacedBy，不参与集合一致性，但参与「不得复活」校验。
 *
 * 用法：
 *   node scripts/check-traceability.mjs                 # 默认 1.8.1
 *   node scripts/check-traceability.mjs --version 1.8.0 # 换需求正文与章节校验
 *   node scripts/check-traceability.mjs --fix-hint      # 只报告需要补登记/补章节的清单
 *
 * 与 release-gate 共用 scripts/lib/case-id.mjs 的编号规则：
 * 旧版这里用 `[A-Z]{2,4}-\d{2}`，把 PC-04b / RG-18c 漏掉并误并成 PC-04 / RG-18，
 * 于是「登记表 102 条 / 脚本 119 个编号」既少了 3 条又报了假重复。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareCaseId, idOf } from './lib/case-id.mjs'
import { scanSpecs } from './lib/required-set.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REGISTRY = path.join(ROOT, 'docs', 'case-registry.json')

/** 版本 → 需求正文。新增版本在这里登记，不要只改路径常量。 */
const REQ_DOC_BY_VERSION = {
  '1.7': 'scripts/case-table/需求正文-1.7.txt',
  '1.8.0': 'scripts/case-table/需求正文-1.8.0.txt',
  '1.8.1': 'scripts/case-table/需求正文-1.8.1.txt'
}

/**
 * 跨版本章节号碰撞：同一个「3.5.1」在 1.8.0 是「分公司自主成果转化（后台管理页）」，
 * 在 1.8.1 是「5G消息对接」。只按当前 --version 的正文做校验，会把引用了另一版章节的
 * 用例判成「章节不存在」，或者更糟——两边都存在、语义完全不同而无人发现。
 *
 * 约定：requirement 字段可以用「1.8.1 §3.5」这种前缀显式声明出处版本。
 * 声明了就按声明版本校验；没声明按当前 --version 校验。
 */
const VERSION_PREFIX = /^\s*(\d+\.\d+\.\d+)\s*§?\s*(.*)$/

function loadHeadings(rel) {
  const p = path.join(ROOT, rel)
  if (!fs.existsSync(p)) return null
  return new Set(
    fs
      .readFileSync(p, 'utf8')
      .split(/\r?\n/)
      .map((l) => (l.match(/^(\d+(?:\.\d+)*)\s+/) || [])[1])
      .filter(Boolean)
  )
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--version') out.version = argv[++i]
    else if (argv[i].startsWith('--version=')) out.version = argv[i].slice('--version='.length)
    else if (argv[i] === '--fix-hint') out.fixHint = true
  }
  return out
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const version = args.version || '1.8.1'
  const problems = []
  const hints = []

  const registry = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'))
  const cases = registry.cases || []
  const archived = registry.archivedCases || []

  // 0) 归档与在用不得交叉
  const liveSet = new Set(cases.map((c) => c.id))
  const archivedSet = new Set(archived.map((c) => c.id))
  const both = [...archivedSet].filter((id) => liveSet.has(id))
  if (both.length) problems.push(`编号同时出现在在用与归档：${both.join(', ')}`)

  // 1) 编号唯一
  const ids = cases.map((c) => c.id)
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i)
  if (dup.length) problems.push(`登记表编号重复：${[...new Set(dup)].join(', ')}`)

  // 2) 需求章节存在（按版本选文档；requirement 可用「1.8.1 §3.5」前缀覆盖出处版本）
  const reqRel = REQ_DOC_BY_VERSION[version]
  if (!reqRel) {
    problems.push(`未登记版本 ${version} 的需求正文路径（见 REQ_DOC_BY_VERSION）`)
  } else {
    /** @type {Map<string, Set<string>|null>} */
    const headingCache = new Map()
    const headingsOf = (v) => {
      if (!headingCache.has(v)) {
        const rel = REQ_DOC_BY_VERSION[v]
        headingCache.set(v, rel ? loadHeadings(rel) : null)
      }
      return headingCache.get(v)
    }

    if (!headingsOf(version)) {
      problems.push(`需求正文不存在：${reqRel}`)
    } else {
      for (const c of cases) {
        const raw = String(c.requirement || '')
        if (!raw || raw === '发版基线') continue

        // 显式出处版本优先：「1.8.1 §3.5 活动管理」→ 按 1.8.1 正文校验。
        // 注意 body 必须一律用前缀后的内容：即使声明版本与当前版本相同，
        // 也不能把「1.8.1」当成章节号去查。
        const prefixed = raw.match(VERSION_PREFIX)
        const hasValidPrefix = prefixed && REQ_DOC_BY_VERSION[prefixed[1]]
        const sourceVersion = hasValidPrefix ? prefixed[1] : version
        const body = hasValidPrefix ? prefixed[2] : raw
        const headings = headingsOf(sourceVersion)

        const section = (body.match(/\d+(?:\.\d+)*/) || [])[0]
        if (!section) {
          problems.push(`${c.id} 需求出处无章节号：${raw}`)
        } else if (!headings) {
          problems.push(
            `${c.id} 声明出处为 ${sourceVersion}，但未登记该版本正文（见 REQ_DOC_BY_VERSION）`
          )
        } else if (!headings.has(section)) {
          hints.push(
            `${c.id} 需求章节 ${section} 不在 ${sourceVersion} 正文中（当前校验版本 ${version}）`
          )
        }
      }
    }
  }

  // 3) 脚本中的编号（与门禁共用扫描器，避免规则再次分叉）
  const scanned = scanSpecs(ROOT)
  const specIds = scanned.map((s) => s.id)
  const specSet = new Set(specIds)
  const regSet = new Set(ids)

  const missingInSpec = ids.filter((id) => !specSet.has(id))
  const extraInSpec = [...specSet].filter((id) => !regSet.has(id))
  if (missingInSpec.length) problems.push(`登记表有、脚本无：${missingInSpec.join(', ')}`)
  if (extraInSpec.length) {
    problems.push(`脚本有、登记表无（共 ${extraInSpec.length} 条）：${extraInSpec.sort(compareCaseId).join(', ')}`)
  }

  // 5) 归档编号不得复活：复活意味着编号被复用，历史报告会指向错误用例
  const revived = [...specSet].filter((id) => archivedSet.has(id))
  if (revived.length) {
    problems.push(
      `已归档编号在 specs 中复活（应改用新编号，或把归档条目恢复为在用）：${revived.sort(compareCaseId).join(', ')}`
    )
  }

  const dupSpec = specIds.filter((id, i) => specIds.indexOf(id) !== i)
  if (dupSpec.length) problems.push(`脚本编号重复：${[...new Set(dupSpec)].join(', ')}`)

  console.log(
    `版本：${version}｜登记表：${cases.length} 条 / 脚本：${specSet.size} 个编号 / 扫描文件内用例：${specIds.length} 条 / 归档：${archived.length} 条`
  )
  if (hints.length) {
    console.log(`\n提示（${hints.length} 条，不阻断）：`)
    for (const h of hints.slice(0, 20)) console.log(`  ! ${h}`)
  }
  if (problems.length) {
    console.error('\n✗ 追溯检查未通过：')
    for (const p of problems) console.error(`  ${p}`)
    return 1
  }
  console.log('✓ 追溯检查通过')
  return 0
}

process.exit(main())
