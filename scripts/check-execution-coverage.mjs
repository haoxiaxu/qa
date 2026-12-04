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
import { expandCatalog } from './lib/catalog.mjs'
import { describe, scanSpecs, summarize } from './lib/implemented.mjs'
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

  const scan = scanSpecs(SPECS)
  const impl = summarize(scan)
  const total = expandCatalog().length
  const implementedIds = impl.implementedIds
  const problems = []

  // --list：把「哪些编号被算成已实现」原样打出来。门禁报数对不上时，
  // 第一步要看的就是这份名单，而不是回头猜扫描规则。
  if (process.argv.includes('--list')) {
    for (const id of implementedIds) console.log(`${id}  ${path.relative(ROOT, scan.cases.get(id).file)}`)
    console.log(`合计 ${implementedIds.length} 条已实现｜${describe(impl)}`)
    return 0
  }

  if (implementedIds.length === 0) {
    problems.push('已实现用例为 0：全部是骨架或挂起，静态检查再绿也不代表测过任何东西')
  }

  // 分母自检：specs 扫出来的编号数必须等于清单编号数。不等说明有人改了一边没改另一边，
  // 这时无论报「92.9% 挂起」还是「12 条已实现」都不可信，先修口径再谈通过率。
  if (impl.total !== total) {
    problems.push(`用例分母不一致：清单 ${total} 条 / specs 扫描 ${impl.total} 条（先跑 npm run specs:check 对齐）`)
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
  const suspendedTotal = total - implementedIds.length
  const k = impl.byKind
  console.log(
    `执行覆盖率｜版本 ${version}｜用例 ${total} 条｜已实现 ${implementedIds.length}` +
      `｜挂起/骨架 ${suspendedTotal}（${Math.round((suspendedTotal / Math.max(total, 1)) * 1000) / 10}%）`
  )
  console.log(
    `  挂起构成：需求缺口 ${k.notImplemented} / 样本缺失 ${k.missingSample} / 已知缺陷 ${k.knownDefect}` +
      ` / 定位漂移 ${k.locatorDrift} / 空骨架 ${k.skeleton}` +
      (impl.duplicates.length ? `｜多实例编号 ${impl.duplicates.length} 条` : '')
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
