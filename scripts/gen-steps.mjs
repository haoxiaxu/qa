#!/usr/bin/env node
/**
 * 用例 → 测试步骤 / 输入数据 / 预期结果 的批量生成。
 *
 * 为什么单独一个入口：Python 只负责排版，规则必须只有 JS 一份实现
 * （scripts/lib/case-steps.mjs）。本脚本把 168 条用例的配方一次性算出来，
 * 以 JSON 打到 stdout，由 build_xlsx.py 读回来填表。
 *
 * 用法：
 *   node scripts/gen-steps.mjs                # 输出全部用例（含参数化实例）
 *   node scripts/gen-steps.mjs --id AI-004    # 只看一条，给人读
 *   node scripts/gen-steps.mjs --audit        # 只做自检：多少条还带【人工补充】
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expandCatalog } from './lib/catalog.mjs'
import { caseRecipe, auditRecipes } from './lib/case-steps.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function loadContext() {
  const p = path.join(ROOT, 'docs', 'requirements', 'index.json')
  if (!fs.existsSync(p)) throw new Error(`缺少 ${path.relative(ROOT, p)}，先跑 npm run req:index`)
  const index = JSON.parse(fs.readFileSync(p, 'utf8'))
  /**
   * 章节按「版本|章节号」建索引：同名章节号在不同版本是不同小节，
   * 只用章节号做键会让后一版覆盖前一版（1.8.0 的 3.3.1 是数据治理，
   * 1.8.1 的 3.3.1 是成果集市）。
   */
  const sections = {}
  for (const s of index.sections || []) sections[`${s.version || ''}|${s.section}`] = s
  return {
    reqs: Object.fromEntries(index.requirements.map((r) => [r.id, r])),
    sections
  }
}

const ctx = loadContext()
const cases = expandCatalog()

if (process.argv.includes('--audit')) {
  const a = auditRecipes(cases, ctx)
  const total = cases.reduce((n, c) => n + Math.max(1, (c.params || []).length), 0)
  console.log(`用例 ${cases.length} 条，实例 ${total} 个`)
  console.log(`  步骤/预期为空：${a.missing}`)
  console.log(`  仍含【人工补充】：${a.placeholder}`)
  const left = []
  for (const c of cases) {
    const insts = c.params && c.params.length ? c.params.map((p) => ({ key: p.key, label: p.label || p.key, args: p.args })) : [null]
    for (const inst of insts) {
      const r = caseRecipe(c, ctx, inst)
      if (r.steps.some((s) => s.includes('【人工补充】')) || r.expected.some((s) => s.includes('【人工补充】'))) {
        left.push(c.id)
        break
      }
    }
  }
  if (left.length) console.log(`  待补：${left.join('、')}`)
  process.exit(0)
}

const idArg = process.argv.indexOf('--id')
if (idArg > 0) {
  const id = process.argv[idArg + 1]
  const c = cases.find((x) => x.id === id)
  if (!c) throw new Error(`清单里没有 ${id}`)
  const insts = c.params && c.params.length ? c.params.map((p) => ({ key: p.key, label: p.label || p.key, args: p.args })) : [null]
  console.log(`${id} ${c.title}  [${c.tier}/${c.prio}]  ${c.reqs.join(' ')}`)
  for (const inst of insts) {
    const r = caseRecipe(c, ctx, inst)
    if (inst) console.log(`\n── 数据组 ${inst.key}：${inst.label}`)
    console.log('  步骤：')
    r.steps.forEach((s, i) => console.log(`    ${i + 1}. ${s}`))
    console.log('  输入数据：')
    r.inputs.forEach((s) => console.log(`    - ${s}`))
    console.log('  预期结果：')
    r.expected.forEach((s) => console.log(`    - ${s}`))
  }
  process.exit(0)
}

// 默认：输出全量 JSON 供 build_xlsx.py 使用
const out = {}
for (const c of cases) {
  const insts = c.params && c.params.length ? c.params.map((p) => ({ key: p.key, label: p.label || p.key, args: p.args })) : [null]
  out[c.id] = insts.map((inst) => ({
    key: inst ? inst.key : '',
    recipe: caseRecipe(c, ctx, inst)
  }))
}
process.stdout.write(JSON.stringify(out))
