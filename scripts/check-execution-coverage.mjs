/**
 * 执行覆盖率门禁（check-execution-coverage）。
 *
 * 为什么需要：静态检查（catalog / spec-sync / assertion / data-coupling）全绿，
 * 但 168 条用例里 0 条实现、全部 test.fixme，一样能「通过」。那是骨架绿、内容空——
 * 1.8.1 重建时真实发生过的状态。本脚本补的正是这一步：**写完的用例有没有真的跑过、跑过的是不是绿的**。
 *
 * 三条规则（都只看「已实现」的用例，挂起的不算，避免需求缺口把门禁逼成红灯）：
 *   C1 已实现用例必须有实跑结果：不能停在 NOT_RUN（写完不跑等于没写完）
 *   C2 已实现用例的 PASS 率不得低于阈值（默认 80%，可用 QA_MIN_PASS_RATE 覆盖）
 *   C3 已实现用例里出现 FAIL 时，必须能在 docs/known-failures-<版本>.json 认领，
 *      否则属于「新红未登账」——跑出红却没人接，是流程断点，不是测试结果
 *
 * 刻意**不**对挂起率设上限：需求缺口是否阻塞发布是产品裁决，属人工口径，
 * 不该由脚本替人决定。挂起率只打印出来供评审看。
 *
 * 用法：
 *   node scripts/check-execution-coverage.mjs
 *   node scripts/check-execution-coverage.mjs --version 1.8.1 --today 2026-12-04
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { idOf } from './lib/case-id.mjs'
import { expandCatalog } from './lib/catalog.mjs'
import { VERSIONS } from '../config/project.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = path.join(ROOT, 'specs')
const DOCS = path.join(ROOT, 'docs')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--version') out.version = argv[++i]
    else if (argv[i].startsWith('--version=')) out.version = argv[i].slice('--version='.length)
    else if (argv[i] === '--today') out.today = argv[++i]
  }
  return out
}

/**
 * 用例标题行：与 validate-ledger 保持同一表达式，避免两处规则分叉。
 *
 * 必须连 `apiTest(` / 任何 `*Test(` 一起认。只认 `test(` 时，参数化用例的
 * `for (const p of PARAMS) { test(...) }` 会被并进上一条用例的 body，
 * 于是上一条明明实现了却被判成挂起（AI-003/AI-008 曾因此从名单里消失），
 * 覆盖率数字凭空少 3 条——这类漏判比报错更难发现。
 */
const TEST_START = /^\s*(?:test|[A-Za-z_$][\w$]*Test)(?:\.describe)?\(\s*[`'"]([^`'"]*)[`'"]/gm

/**
 * 扫描 specs：把每个用例编号判定成「已实现」或「未实现」。
 *
 * 判定依据只有一条：用例体内有没有真断言。
 * 挂起（blocked.* / test.fixme）与空骨架都算未实现——它们的共同点是「跑了也判不出对错」，
 * 区别只在台账语义，那是 validate-ledger 的事，不是覆盖率的事。
 */
function scanImplementations() {
  /** @type {Map<string, {implemented: boolean, file: string}>} */
  const byId = new Map()
  const files = []
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name)
      if (ent.isDirectory()) walk(p)
      else if (/\.spec\.ts$/.test(ent.name)) files.push(p)
    }
  }
  walk(SPECS)

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8')
    const starts = [...src.matchAll(TEST_START)].map((m) => ({ index: m.index, title: m[1] }))
    for (let i = 0; i < starts.length; i++) {
      const from = starts[i].index
      const to = i + 1 < starts.length ? starts[i + 1].index : src.length
      const body = src.slice(from, to)
      const id = idOf(starts[i].title)
      if (!id) continue
      // 挂了就是没实现，无论后面还写了什么（防止「先 blocked 再补一句断言」两头讨好）
      const suspended = /\bblocked\.\w+\s*\(|\btest\.(fixme|skip)\s*\(/.test(body)
      // 断言识别：should*/must*/sanity* 三族；Playwright 的 await expect（含 expect.poll 换行）；
      // 以及 await expectXxx(...) 这类封装断言（如 market 的 expectIntentDialog：
      // 不认它就会把「用封装写断言」误判成没断言，MARKET-003 曾因此被算成未实现）。
      const hasAssertion =
        /\b(should|must|sanity)[A-Z]\w*\s*\(/.test(body) ||
        /\bawait\s+expect\b/.test(body) ||
        /\bawait\s+expect[A-Z]\w*\s*\(/.test(body)
      const implemented = !suspended && hasAssertion
      const prev = byId.get(id)
      // 同一编号多实例：任一实例实现即视为该编号已实现（参数化实例同进同退）
      byId.set(id, { implemented: implemented || Boolean(prev?.implemented), file })
    }
  }
  return byId
}

function readJson(file) {
  if (!fs.existsSync(file)) return null
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`JSON 解析失败 ${path.relative(ROOT, file)}：${e.message}`)
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const version = args.version || VERSIONS[VERSIONS.length - 1] || '1.8.1'
  const today = args.today || new Date().toISOString().slice(0, 10)
  const minPass = Number(process.env.QA_MIN_PASS_RATE || 80)

  const results = readJson(path.join(DOCS, `results-${version}.json`))
  if (!results) {
    console.error(`✗ 找不到 docs/results-${version}.json：没有任何执行结果，覆盖率门禁无从判定`)
    return 1
  }
  const ledger = readJson(path.join(DOCS, `known-failures-${version}.json`)) || {}
  const claimed = new Set([
    ...(ledger.failures || []).map((e) => e.id),
    ...(ledger.knownDefects || []).map((e) => e.id)
  ])

  const impl = scanImplementations()
  const total = expandCatalog().length
  const implementedIds = [...impl.entries()].filter(([, v]) => v.implemented).map(([k]) => k)
  const problems = []

  // --list：把「哪些编号被算成已实现」原样打出来。门禁报数对不上时，
  // 第一步要看的就是这份名单，而不是回头猜扫描规则。
  if (process.argv.includes('--list')) {
    for (const id of implementedIds.sort()) console.log(`${id}  ${path.relative(ROOT, impl.get(id).file)}`)
    console.log(`合计 ${implementedIds.length} 条已实现`)
    return 0
  }

  if (implementedIds.length === 0) {
    problems.push('已实现用例为 0：全部是骨架或挂起，静态检查再绿也不代表测过任何东西')
  }

  let pass = 0
  let fail = 0
  for (const id of implementedIds) {
    const rec = results.cases?.[id]
    const status = rec?.result || 'NOT_RUN'
    if (status === 'NOT_RUN') {
      problems.push(`${id} 已实现但没有执行结果（停在 NOT_RUN）：写完不跑，等于没写完`)
      continue
    }
    if (status === 'PASS') pass += 1
    else if (status === 'FAIL') {
      fail += 1
      if (!claimed.has(id)) problems.push(`${id} 执行失败，但 known-failures-${version}.json 里没有认领条目（新红未登账）`)
    } else if (status === 'SKIP') {
      // 实现过却整条跳过：多数是样本/环境问题，属提示，不阻断
      problems.push(`!${id} 已实现但结果是 SKIP：检查是否被 skip 守卫吞掉`)
    }
  }

  const ran = pass + fail
  const passRate = ran ? Math.round((pass / ran) * 1000) / 10 : 0
  const suspended = total - implementedIds.length
  console.log(
    `执行覆盖率｜版本 ${version}｜用例 ${total} 条｜已实现 ${implementedIds.length}｜挂起/骨架 ${suspended}` +
      `（${Math.round((suspended / Math.max(total, 1)) * 1000) / 10}%）`
  )
  console.log(`  实跑 ${ran} 条：PASS ${pass} / FAIL ${fail}｜PASS 率 ${passRate}%（阈值 ${minPass}%）`)

  const blocking = problems.filter((p) => !p.startsWith('!'))
  const advisory = problems.filter((p) => p.startsWith('!'))
  for (const p of advisory) console.log(`  ${p.slice(1)}`)

  if (ran === 0) blocking.push('已实现用例一条都没跑：PASS 率无法计算')
  else if (passRate < minPass) {
    blocking.push(`PASS 率 ${passRate}% 低于阈值 ${minPass}%（FAIL ${fail} 条，其中已登账 ${[...claimed].filter((i) => results.cases?.[i]?.result === 'FAIL').length} 条）`)
  }

  if (blocking.length) {
    console.error(`\n✗ 执行覆盖率未达标（${blocking.length} 项）：`)
    for (const p of blocking) console.error(`  ${p}`)
    return 1
  }
  console.log('✓ 执行覆盖率达标')
  return 0
}

process.exit(main())
