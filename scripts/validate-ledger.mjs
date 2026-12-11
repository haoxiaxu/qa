/**
 * 台账静态校验（validate-ledger）。
 *
 * 为什么需要：release-gate 只在「跑完之后」校验台账，而台账本身的错误
 * （分类写错、过期没续、gap 编号在 baseline 里找不到、代码里的跳过语义和台账分类不一致）
 * 在跑之前就已经存在于仓库里。这类错误不会让门禁变红，只会让门禁「放行了本不该放行的东西」，
 * 或者让报表把「需求缺口」统计成「样本缺失」——正是 S2/S3 暴露出来的问题。
 *
 * 本脚本纯静态、不需要跑用例、不需要网络，几秒内结束，因此可以直接进 qa:check 与 CI。
 *
 * 校验项：
 *   L1 台账版本与文件名一致，updatedAt 可解析
 *   L2 skips/failures/knownDefects 条目必填字段齐全，id 符合框架编号规则
 *   L3 category 不得为 test/harness，且必须来自已知分类表
 *   L4 category ↔ 代码语义一致：specs 里调用 status.ts 的哪个方法，台账就必须写哪个分类
 *      （这是 S2 的核心规则，也是唯一能自动发现「把产品缺口写成 skip」的检查）
 *   L5 expires 不得早于今天；缺 expires 视为永久豁免，必须显式说明
 *   L6 failures/knownDefects 必须能追溯到 baseline 或明确的 requirement 出处
 *   L7 同一版本内同一用例不得同时出现在 failures 与 knownDefects
 *   L8 同一版本内不得出现重复条目
 *
 * 用法：
 *   node scripts/validate-ledger.mjs                  # 校验全部已知版本
 *   node scripts/validate-ledger.mjs --version 1.8.1  # 只校验指定版本
 *   node scripts/validate-ledger.mjs --today 2026-12-01  # 复现历史状态（CI 固定日期用）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isValidCaseId, idOf } from './lib/case-id.mjs'
import { VERSIONS as VERSION_PROFILES } from '../config/project.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DOCS = path.join(ROOT, 'docs')

/**
 * 要校验的台账版本 = config/project.mjs 里登记的全部版本。
 *
 * 这里刻意**不再硬编码已退役版本**：1.6/1.7/1.8.0 的台账已随各自那一轮发布清理掉，
 * 再在代码里留一份「跳过 1.8.0」的名单，等于给一个已经不存在的对象维护状态。
 * 新增版本时只改 config/project.mjs 一处。
 */
const VERSIONS = Object.keys(VERSION_PROFILES)

/**
 * 分类表：category → 允许的 status.ts 调用方法。
 * 空数组表示「台账侧专有分类，代码里不应出现对应调用」（例如 sample 无专属方法已被合并）。
 * 这张表是 S2「语义收敛」的唯一事实来源，check 与 validate 都读它。
 */
const CATEGORY_METHODS = {
  'write-guard': ['requireWritePermission'],
  env: ['envBlocked'],
  sample: ['missingSample'],
  'out-of-scope': ['outOfScope'],
  'requirement-gap': ['notImplemented'],
  'locator-drift': ['locatorBroken'],
  regression: [],
  defect: [],
  'known-defect': []
}

/** 台账侧允许出现在 failures/knownDefects 里的分类（failures 不走 skip 语义） */
const FAILURE_CATEGORIES = new Set([
  'regression',
  'requirement-gap',
  'defect',
  'known-defect',
  'locator-drift',
  'env',
  'sample'
])

const FORBIDDEN_CATEGORIES = new Set(['test', 'harness'])

/** 必填字段 */
const REQUIRED = {
  skips: ['id', 'category', 'reason'],
  failures: ['id', 'category', 'checkpoint', 'errorType', 'signature', 'reason'],
  knownDefects: ['id', 'category', 'reason']
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--version') out.version = argv[++i]
    else if (argv[i].startsWith('--version=')) out.version = argv[i].slice('--version='.length)
    else if (argv[i] === '--today') out.today = argv[++i]
    else if (argv[i].startsWith('--today=')) out.today = argv[i].slice('--today='.length)
    else if (argv[i] === '--quiet') out.quiet = true
  }
  return out
}

function readJson(file) {
  if (!fs.existsSync(file)) return null
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`JSON 解析失败 ${path.relative(ROOT, file)}：${e.message}`)
  }
}

/**
 * 扫描 specs：用例编号 → 该用例体内调用过的 status.ts 方法名集合。
 * 规则与 gate 共用 case-id.mjs 的编号表达式，避免再出现「登记表 102 / 脚本 119」那种规则分叉。
 */
function scanSpecSkipCalls() {
  const specsDir = path.join(ROOT, 'specs')
  /** @type {Map<string, Set<string>>} */
  const byId = new Map()
  /** 未登记到编号的全局调用（beforeEach 之外难以归属），单独收集用于提示 */
  const files = []
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name)
      if (ent.isDirectory()) walk(p)
      else if (/\.spec\.ts$/.test(ent.name)) files.push(p)
    }
  }
  // specs/ 不存在时不能直接 readdir 抛 ENOENT：当前仓库切到工作流动态生成 spec 后
  // 仓库根没有 specs 目录，这一步会把 qa:check 在第 4 步挡死，后面 20 步全部跑不到。
  // 台账本身（JSON）仍然照常校验，只是「spec 侧调用扫描」为空。
  if (fs.existsSync(specsDir)) walk(specsDir)

  const TEST_START = /^\s*test(?:\.describe)?\(\s*[`'"]([^`'"]*)[`'"]/gm
  const METHOD_CALL = /\bblocked\.(outOfScope|notImplemented|missingSample|envBlocked|locatorBroken|knownDefect)\s*\(/g
  const WRITE_CALL = /\brequireWritePermission\s*\(/g
  /**
   * 裸 test.fail(true, 'GAP-…') —— 没走 status.ts 的历史写法。
   * 1.8.0 接口层 6 条已知缺陷就是这种写法：它们在台账里完全不存在，
   * 意味着门禁跑到它们时按「新失败」处理或直接漏判。这里把它们识别出来并给出提示，
   * 让「代码里有缺陷登记、台账里没有」这件事在跑用例之前就暴露。
   */
  const BARE_FAIL = /\btest\.fail\(\s*true\s*,\s*[`'"]([^`'"]*)[`'"]/g
  /**
   * fixture 级跳过：用例解构了某个「缺前置就 skip」的 fixture，等价于调用了 envBlocked。
   * 目前只有 providerApi / viewerApi（fixtures/api.ts 内 testInfo.skip）。不识别这一条，
   * KB-02 这种「跳过发生在 fixture 里、spec 里一行守卫都没有」的用例会被误判成台账脱钩。
   */
  const FIXTURE_SKIPS = {
    providerApi: 'envBlocked',
    viewerApi: 'envBlocked'
  }
  /** 编号 → 裸 test.fail 的 reason（含 GAP 号） */
  const bareFails = new Map()

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8')
    const starts = [...src.matchAll(TEST_START)].map((m) => ({ index: m.index, title: m[1] }))
    for (let i = 0; i < starts.length; i++) {
      const from = starts[i].index
      const to = i + 1 < starts.length ? starts[i + 1].index : src.length
      const body = src.slice(from, to)
      const id = idOf(starts[i].title)
      if (!id) continue
      const methods = new Set()
      for (const m of body.matchAll(METHOD_CALL)) methods.add(m[1])
      if (WRITE_CALL.test(body)) methods.add('requireWritePermission')
      WRITE_CALL.lastIndex = 0
      for (const m of body.matchAll(BARE_FAIL)) {
        methods.add('testFailBare')
        bareFails.set(id, m[1])
      }
      // fixture 级跳过：用例签名里解构了会 skip 的 fixture
      const sig = (body.match(/test\([^,]*,\s*async\s*\(\s*\{([^}]*)\}/) || [])[1] || ''
      for (const [fixtureName, semantic] of Object.entries(FIXTURE_SKIPS)) {
        if (new RegExp(`\\b${fixtureName}\\b`).test(sig)) methods.add(semantic)
      }
      if (methods.size) {
        const prev = byId.get(id) || new Set()
        for (const m of methods) prev.add(m)
        byId.set(id, prev)
      }
    }
  }
  return { byId, bareFails }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const today = args.today || new Date().toISOString().slice(0, 10)
  const versions = args.version ? [args.version] : VERSIONS
  const problems = []
  const warnings = []
  const { byId: skipCalls, bareFails } = scanSpecSkipCalls()

  let checkedLedgers = 0
  let checkedEntries = 0

  const baselineGaps = (version) => {
    const file = path.join(DOCS, 'baseline', `${version}.json`)
    if (!fs.existsSync(file)) return null
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      // baseline 的 gaps 有两种写法：对象 {GAP-xx: 描述}（人工维护，便于加备注）
      // 与数组 [{id, desc}]（脚本导出）。两种都要认，否则换个写法整个校验就失效。
      const g = raw.gaps
      if (!g) return new Set()
      if (Array.isArray(g)) return new Set(g.map((x) => x.id || x.gap).filter(Boolean))
      return new Set(Object.keys(g))
    } catch {
      return null
    }
  }

  for (const version of versions) {
    const skipsFile = path.join(DOCS, `known-skips-${version}.json`)
    const failuresFile = path.join(DOCS, `known-failures-${version}.json`)
    const skipsDoc = readJson(skipsFile)
    const failDoc = readJson(failuresFile)

    if (!skipsDoc) problems.push(`[${version}] 缺少跳过台账 known-skips-${version}.json`)
    if (!failDoc) problems.push(`[${version}] 缺少失败台账 known-failures-${version}.json`)
    if (!skipsDoc && !failDoc) continue
    checkedLedgers++

    // L1 版本一致 + updatedAt 可解析
    for (const [name, doc] of [
      ['known-skips', skipsDoc],
      ['known-failures', failDoc]
    ]) {
      if (!doc) continue
      if (doc.version !== version) {
        problems.push(`[${version}] ${name} 内 version=${doc.version} 与文件名不一致`)
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(doc.updatedAt || ''))) {
        problems.push(`[${version}] ${name} updatedAt 缺失或格式非 YYYY-MM-DD：${doc.updatedAt}`)
      } else if (doc.updatedAt > today) {
        warnings.push(`[${version}] ${name} updatedAt=${doc.updatedAt} 晚于今天 ${today}（可能是未来日期）`)
      }
    }

    const gaps = baselineGaps(version)

    // ---- 三类条目统一逐条校验 ----
    const sections = [
      ['skips', skipsDoc?.skips || [], 'skip'],
      ['knownDefects', failDoc?.knownDefects || [], 'knownDefect'],
      ['failures', failDoc?.failures || [], 'failure']
    ]
    const seenBySection = new Map()

    for (const [section, list, kind] of sections) {
      const seen = new Set()
      seenBySection.set(section, seen)
      for (const entry of list) {
        checkedEntries++
        const where = `[${version}] ${section} ${entry.id || '(无id)'}`

        // L2 必填字段
        for (const field of REQUIRED[section]) {
          if (entry[field] === undefined || entry[field] === '') {
            problems.push(`${where} 缺必填字段 ${field}`)
          }
        }
        if (entry.id && !isValidCaseId(entry.id)) {
          problems.push(`${where} 编号不符合框架规则 <PREFIX>-<2位>[小写后缀]`)
        }

        // L8 重复
        if (entry.id) {
          if (seen.has(entry.id)) problems.push(`${where} 在同版本 ${section} 内重复`)
          seen.add(entry.id)
        }

        // L3 分类合法
        const cat = entry.category
        if (!cat) continue
        if (FORBIDDEN_CATEGORIES.has(cat)) {
          problems.push(`${where} category=${cat} 是禁用分类（测试自身/框架问题不得登账）`)
          continue
        }
        if (!(cat in CATEGORY_METHODS)) {
          problems.push(`${where} category=${cat} 不在已知分类表：${Object.keys(CATEGORY_METHODS).join(' / ')}`)
          continue
        }
        if (kind !== 'skip' && !FAILURE_CATEGORIES.has(cat)) {
          problems.push(`${where} ${section} 不允许使用 category=${cat}`)
        }

        // L4 category ↔ 代码语义
        if (entry.id) {
          const calls = skipCalls.get(entry.id)
          /**
           * 「实例认领条」：台账显式写了 instanceCount 的条目。
           *
           * 它存在的唯一理由是让门禁知道「AIA-A02 按 16 个指标码展开、编号同名」，
           * 从而在结果归集时按实例额度认领，而不是把同名编号的全部失败一律放行。
           * 它**不是**产品缺口声明，所以不要求 spec 里有 status.ts 调用、也不要求绑 gap：
           * 产品缺口该登的条目仍然要按 L5/L6 正常登（AIA-A02 目前是绿的，不需要登）。
           * 只要它一旦声称了 requirement-gap 缺口，仍按 L6 强制绑 gap。
           */
          const isInstanceClaim = Number(entry.instanceCount) > 0
          if (!calls || calls.size === 0) {
            if (isInstanceClaim) {
              // 认领条不绑定代码语义，只做一次提示，避免被当成"漏登"
              warnings.push(
                `${where} 是实例认领条（instanceCount=${entry.instanceCount}），不在 spec 里对应 status.ts 调用；` +
                  `若该编号出现真实缺口，需另写一条带 gap 的缺陷条目`
              )
            } else if (kind === 'skip' || kind === 'knownDefect') {
              problems.push(
                `${where} 台账登记了 ${cat}，但 specs 里找不到该编号对应的 status.ts 调用（台账与代码已脱钩）`
              )
            }
          } else {
            const allowed = new Set(CATEGORY_METHODS[cat] || [])
            // knownDefect 在台账里可能登记成 requirement-gap 或 known-defect，两种都合法
            if (kind === 'knownDefect') {
              allowed.add('knownDefect')
              // 历史遗留：1.8.0 接口层用裸 test.fail(true, 'GAP-…') 表达需求缺口，
              // 语义与 blocked.knownDefect 等价，只要台账分类正确就放行（逐条提示，建议统一到 status.ts）
              if (calls.has('testFailBare') && cat === 'requirement-gap') {
                allowed.add('testFailBare')
                warnings.push(
                  `${where} 用裸 test.fail(true, …) 表达需求缺口（未走 status.ts），建议统一为 blocked.knownDefect；` +
                    `reason=${String(bareFails.get(entry.id) || '').slice(0, 40)}…`
                )
              }
            }
            const hit = [...calls].some((m) => allowed.has(m))
            if (!hit) {
              problems.push(
                `${where} 分类与代码语义不一致：台账 category=${cat}（对应方法 ${[...allowed].join('/') || '无'}），` +
                  `代码实际调用 ${[...calls].join('/')}`
              )
            }
            // fixme 语义（notImplemented / locatorBroken）不应出现在 failures 里
            if (kind === 'failure' && [...calls].some((m) => m === 'notImplemented' || m === 'locatorBroken')) {
              warnings.push(`${where} 代码用 fixme 表达，却登记在 failures（建议移到 knownDefects 或 skips）`)
            }
          }
        }

        // L5 expires
        if (entry.expires === undefined) {
          if (kind !== 'skip') {
            problems.push(`${where} 缺 expires：失败/缺陷类豁免必须绑定复查期限，否则会永久沉底`)
          }
        } else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(entry.expires))) {
          problems.push(`${where} expires 格式非 YYYY-MM-DD：${entry.expires}`)
        } else if (entry.expires < today) {
          problems.push(`${where} expires=${entry.expires} 已过期（今天 ${today}）：必须续期或删除该条`)
        } else {
          const days = Math.round((Date.parse(entry.expires) - Date.parse(today)) / 86_400_000)
          if (days <= 14) warnings.push(`${where} expires=${entry.expires} 将在 ${days} 天内过期`)
        }

        // L6 gap 可追溯
        if (entry.gap) {
          if (gaps === null) {
            problems.push(`${where} 声明 gap=${entry.gap}，但 docs/baseline/${version}.json 不存在，无法追溯`)
          } else if (!gaps.has(entry.gap)) {
            problems.push(`${where} 声明 gap=${entry.gap}，但 baseline/${version}.json 内没有该缺口编号`)
          }
        } else if (kind === 'knownDefect' && entry.category === 'requirement-gap' && !(Number(entry.instanceCount) > 0)) {
          problems.push(`${where} category=requirement-gap 必须绑定 gap=<baseline 缺口编号>，否则无法追溯裁决状态`)
        }
      }
    }

    // L7 同一用例不得同时是「会失败」与「会跳过」
    const failSet = new Set((failDoc?.failures || []).map((e) => e.id))
    for (const kd of failDoc?.knownDefects || []) {
      if (failSet.has(kd.id)) {
        problems.push(`[${version}] ${kd.id} 同时出现在 failures 与 knownDefects`)
      }
    }
    const skipSet = new Set((skipsDoc?.skips || []).map((e) => e.id))
    for (const id of failSet) {
      if (skipSet.has(id)) problems.push(`[${version}] ${id} 同时出现在 skips 与 failures`)
    }
  }

  // ---- 汇总 ----
  if (!args.quiet) {
    console.log(
      `台账静态校验｜版本 ${versions.join(' / ')}｜台账 ${checkedLedgers} 份 / 条目 ${checkedEntries} 条｜今天 ${today}`
    )
    if (warnings.length) {
      console.log(`\n提示（${warnings.length} 条，不阻断）：`)
      for (const w of warnings) console.log(`  ! ${w}`)
    }
  }
  if (problems.length) {
    // 一份台账都没有时，校验的不是「台账写错了」而是「台账还没建立」。
    // 这不该伪装成通过（发布门禁仍然会因为没有台账而拒绝），也不该把 qa:check 挡死：
    // 单列为「跳过」，退出码 3。
    if (!checkedLedgers && problems.every((p) => /缺少.*台账/.test(p))) {
      console.error('\n! 尚未建立任何版本台账（known-failures / known-skips）：本步跳过，不计通过')
      for (const p of problems) console.error(`  - ${p}`)
      return 3
    }
    console.error(`\n✗ 台账校验未通过（${problems.length} 项）：`)
    for (const p of problems) console.error(`  ${p}`)
    return 1
  }
  if (!args.quiet) console.log('✓ 台账校验通过')
  return 0
}

process.exit(main())
