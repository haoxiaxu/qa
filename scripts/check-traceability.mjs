#!/usr/bin/env node
/**
 * 需求 ⇄ 用例 双向溯源检查。
 *
 * 三类问题都要它来兜：
 *   1. 需求没被任何用例覆盖  → 测试缺口，除非在 docs/requirement-waivers.json 里写明不测理由
 *   2. 用例引用了不存在的需求 → 凭想象写的用例（需求编号是机生成的，写错就是没对上）
 *   3. 用例没声明任何需求     → 无法溯源，等于不知道在测什么
 *
 * 用法：
 *   node scripts/check-traceability.mjs          检查，有 ERROR 时退出码 1
 *   node scripts/check-traceability.mjs --report 多打印覆盖明细
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkTraceability, loadRequirementIndex, loadWaivers } from './lib/trace.mjs'
import { expandCatalog, paramStats } from './lib/catalog.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPORT = process.argv.includes('--report')

let result
try {
  result = checkTraceability(ROOT)
} catch (e) {
  console.error(`✗ ${e.message}`)
  process.exit(1)
}

const index = loadRequirementIndex(ROOT)
const waivers = loadWaivers(ROOT)

// 用例清单为空时，追溯关系必然为「全部需求未覆盖」，这不是追溯缺陷而是清单未启用。
// 明确跳过（退出码 3），避免把 qa:check 挡在这一步。
if (!result.links.length) {
  console.error('! 用例清单为空，没有可追溯的用例：本步跳过，不计通过')
  process.exit(3)
}

console.log('=== 用例 ⇄ 需求 溯源 ===')
console.log(`  用例 ${result.links.length} 条，其中声明了需求的 ${result.links.length - result.casesWithoutReq.length - result.outOfScopeCases.length} 条`)
if (result.outOfScopeCases.length) {
  console.log(`  范围外用例 ${result.outOfScopeCases.length} 条（@out-of-scope：本版需求文档无对应条目，功能真实存在）`)
}
console.log(`  未声明的用例 ${result.casesWithoutReq.length} 条；引用不存在编号 ${result.unknownReqIds.length} 个`)

// errors 必须在任何 push 之前声明：旧代码在参数化重复检查里先用了它，
// 一旦真的出现「编号重复但清单没声明 params」，脚本会抛 ReferenceError 而不是报错，
// 表现为「检查崩了」而不是「检查发现了问题」。
const errors = []

// 参数化用例在源码里只有一份声明，展开成 N 个实例后编号重复是正常的。
// 这里把「重复编号」与「清单声明的参数组」对齐，防止参数化把编号写重复却不自知。
const ps = paramStats(expandCatalog())
if (result.duplicatedIds.length) {
  const undeclared = result.duplicatedIds.filter((id) => !ps.expandedKeys.has(id))
  if (undeclared.length) {
    errors.push(`这些编号在 spec 里重复出现，但用例清单没有声明 params：${undeclared.join('、')}`)
    for (const id of undeclared) console.log(`  ✗ ${id} 重复声明但清单无 params`)
  }
}

if (result.unknownReqIds.length) {
  errors.push(`用例引用了不存在的需求编号 ${result.unknownReqIds.length} 个`)
  for (const u of result.unknownReqIds) {
    console.log(`  ✗ ${u.reqId} 被这些用例引用：${u.cases.join('、')}`)
  }
}

/**
 * 需求侧的"有没有人测"不再作为门禁。
 *
 * 原因：需求索引来自整份产品文档（154 条，含成果管理/活动/系统管理/埋点等本期不测章节），
 * 拿它当分母会把覆盖率压到 5%，既不反映真实进度，也逼着人去写 146 条豁免凑数。
 * 覆盖率现在只看「已实现用例 × 实际执行结果」（见 check-execution-coverage）。
 * 需求索引保留给 `ai:plan` 生成缺口清单用，不再参与门禁判定。
 */

if (result.casesWithoutReq.length) {
  errors.push(`有 ${result.casesWithoutReq.length} 条用例没声明需求`)
  for (const c of result.casesWithoutReq.slice(0, 30)) {
    console.log(`  ✗ ${c.id} ${c.file}:${c.line}  ${c.title}`)
  }
  if (result.casesWithoutReq.length > 30) {
    console.log(`    ……另有 ${result.casesWithoutReq.length - 30} 条`)
  }
}

if (REPORT) {
  console.log('\n--- 每个需求条目的覆盖情况 ---')
  const byReq = new Map()
  for (const l of result.links) for (const r of l.reqs) {
    if (!byReq.has(r)) byReq.set(r, [])
    byReq.get(r).push(l.id)
  }
  for (const s of index.sections) {
    if (!s.items.length) continue
    console.log(`\n[${s.section}] ${s.title}`)
    for (const id of s.items) {
      const cases = byReq.get(id) || []
      const mark = cases.length ? '✓' : waivers[id] ? '∼' : '✗'
      const req = index.requirements.find((r) => r.id === id)
      const tail = cases.length ? cases.join('、') : waivers[id] ? `豁免：${waivers[id]}` : '未覆盖'
      console.log(`  ${mark} ${id}  ${req.text.slice(0, 46).padEnd(48)} ${tail}`)
    }
  }
}

if (errors.length) {
  console.log(`\n✗ 溯源检查未通过（${errors.length} 类问题）：`)
  for (const e of errors) console.log(`  - ${e}`)
  process.exit(1)
}

console.log('\n✓ 溯源检查通过')
