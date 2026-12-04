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
const total = index.requirements.length
const coveredCount = total - result.uncovered.length
const pct = total ? ((coveredCount / total) * 100).toFixed(1) : '0.0'

console.log('=== 需求 ⇄ 用例 溯源 ===')
console.log(`  需求条目 ${total} 条，已被覆盖 ${coveredCount} 条（${pct}%）`)
console.log(`  用例 ${result.links.length} 条，其中声明了需求的 ${result.links.length - result.casesWithoutReq.length} 条`)
console.log(`  豁免登记 ${Object.keys(waivers).length} 条`)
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

const errors = []

if (result.unknownReqIds.length) {
  errors.push(`用例引用了不存在的需求编号 ${result.unknownReqIds.length} 个`)
  for (const u of result.unknownReqIds) {
    console.log(`  ✗ ${u.reqId} 被这些用例引用：${u.cases.join('、')}`)
  }
}

if (result.uncoveredWithoutWaiver.length) {
  errors.push(`有 ${result.uncoveredWithoutWaiver.length} 条需求既没有用例也没登记豁免`)
  for (const r of result.uncoveredWithoutWaiver) {
    console.log(`  ✗ ${r.id} [${r.section}] ${r.text.slice(0, 60)}`)
  }
}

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
