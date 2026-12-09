#!/usr/bin/env node
/**
 * 用例清单校验 + 预览。
 *
 * 清单（config/case-catalog.mjs）是所有用例的唯一来源：编号、标题、覆盖需求、
 * 端层、优先级都在这里定，spec 文件与用例表都从它派生。
 *
 * 这个脚本负责在生成任何产物之前，把「清单本身写错了」这类问题挡下来：
 *   - 模块键写错（用例会静默消失）
 *   - 引用了不存在的需求编号
 *   - 端层/优先级不在白名单
 *   - 标了 blocked 却没写原因
 *   - 同模块内标题重复（复制粘贴忘改）
 *   - 有需求没有被任何用例覆盖
 *
 * 用法：
 *   node scripts/check-catalog.mjs            校验，有 ERROR 时退出码 1
 *   node scripts/check-catalog.mjs --list     按模块列出全部用例编号与标题
 *   node scripts/check-catalog.mjs --stats    只看统计
 *   node scripts/check-catalog.mjs --version 1.8.1
 *       覆盖检查按哪个版本的需求单元算分母；不传取 config/project.mjs 的 DEFAULT_VERSION。
 *       需求索引是整份文档的累积（含 1.8.0 等历史版本），不按版本收口会把历史章节
 *       当成一百多条假缺口，最后只能用豁免把它们盖掉。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expandCatalog, validateCatalog, catalogStats, orphanCatalogKeys, paramStats, scopeRequirements } from './lib/catalog.mjs'
import { loadWaivers } from './lib/trace.mjs'
import { MODULES, MODULE_PREFIXES, validateRegistry } from '../config/modules.mjs'
import { DEFAULT_VERSION, VERSIONS, versionProfile } from '../config/project.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const INDEX = path.join(ROOT, 'docs', 'requirements', 'index.json')
const args = process.argv.slice(2)

/** 取 `--flag value` / `--flag=value` 的值；没传返回空串 */
function argValue(flag) {
  const plain = args.indexOf(flag)
  if (plain >= 0 && args[plain + 1] && !args[plain + 1].startsWith('--')) return args[plain + 1]
  const inline = args.find((a) => a.startsWith(`${flag}=`))
  return inline ? inline.slice(flag.length + 1) : ''
}

const version = argValue('--version') || DEFAULT_VERSION
if (!versionProfile(version)) {
  console.error(`✗ 版本 ${version} 不在 config/project.mjs 的 VERSIONS 中；已维护：${Object.keys(VERSIONS).join('、')}`)
  process.exit(2)
}

if (!fs.existsSync(INDEX)) {
  console.error('缺少 docs/requirements/index.json，先跑 node scripts/req-index.mjs')
  process.exit(1)
}
const index = JSON.parse(fs.readFileSync(INDEX, 'utf8'))
const cases = expandCatalog()

if (args.includes('--list')) {
  for (const prefix of MODULE_PREFIXES) {
    const list = cases.filter((x) => x.prefix === prefix)
    if (!list.length) continue
    console.log(`\n【${MODULES[prefix].name}】${prefix}  ${list.length} 条`)
    for (const x of list) {
      const tags = `${x.tier}/${x.prio}`
      const reqs = x.reqs.join(',')
      console.log(`  ${x.id.padEnd(13)} ${x.title.padEnd(42)} ${tags.padEnd(9)} ${reqs}`)
    }
  }
  console.log(`\n合计 ${cases.length} 条`)
  process.exit(0)
}

const stats = catalogStats(cases)

if (args.includes('--stats')) {
  console.log(`用例合计 ${cases.length} 条`)
  console.log('\n按模块：')
  for (const [k, v] of Object.entries(stats.byModule)) console.log(`  ${k.padEnd(8)} ${v} 条`)
  console.log('\n按端层：', stats.byTier)
  console.log('按优先级：', stats.byPrio)
const pst = paramStats(cases)
console.log(`参数化：${pst.parametrized} 条用例 → ${pst.expanded} 个实例；用例 ${pst.cases} 条，实际执行 ${pst.instances} 条`)
  process.exit(0)
}

const registryProblems = validateRegistry()
const { problems, warnings } = validateCatalog(index, { version })
const scoped = scopeRequirements(index, version)

// 未覆盖的需求：扣除已在 waiver 里登记过理由的
const waivers = loadWaivers(ROOT)
const unwaived = warnings.filter((w) => {
  const id = w.split(' ')[0]
  return !waivers[id] || String(waivers[id]).trim().length < 8
})

console.log('=== 用例清单校验 ===')
console.log(`  模块 ${MODULE_PREFIXES.length} 个，用例 ${cases.length} 条，需求单元 ${index.requirements.length} 条`)
console.log(`  覆盖口径：${version} 版 ${scoped.length} 条参与检查；其余 ${index.requirements.length - scoped.length} 条为历史版本，不计缺口`)
console.log(`  按模块：${Object.entries(stats.byModule).map(([k, v]) => `${k} ${v}`).join(' / ')}`)
console.log(`  按端层：${Object.entries(stats.byTier).map(([k, v]) => `${k} ${v}`).join(' / ')}`)
console.log(`  按优先级：${Object.entries(stats.byPrio).map(([k, v]) => `${k} ${v}`).join(' / ')}`)
// 参数化：真实执行的是「实例」。用例数保持不变，实例数才是 Playwright 会跑出的条数。
const ps = paramStats(cases)
if (ps.parametrized) {
  console.log(`  参数化：${ps.parametrized} 条用例展开成 ${ps.expanded} 个实例 → 实际执行 ${ps.instances} 条`) 
} else {
  console.log(`  参数化：无（用例数 = 实例数 = ${ps.instances}）`)
}

const allProblems = [...registryProblems, ...problems]
if (orphanCatalogKeys().length) {
  console.log(`\n  ⚠ 清单里多余模块键：${orphanCatalogKeys().join('、')}`)
}
if (unwaived.length) {
  console.log(`\n  未被任何用例覆盖、也没登记豁免的需求 ${unwaived.length} 条：`)
  for (const w of unwaived.slice(0, 40)) console.log(`    ${w}`)
  if (unwaived.length > 40) console.log(`    ……另有 ${unwaived.length - 40} 条`)
}
const waivedCount = warnings.length - unwaived.length
if (waivedCount) console.log(`\n  已登记豁免 ${waivedCount} 条（见 docs/requirement-waivers.json）`)

if (allProblems.length) {
  console.log(`\n✗ 清单校验未通过（${allProblems.length} 个问题）：`)
  for (const p of allProblems.slice(0, 60)) console.log(`  - ${p}`)
  if (allProblems.length > 60) console.log(`  ……另有 ${allProblems.length - 60} 个`)
  process.exit(1)
}

if (unwaived.length) {
  console.log('\n✗ 存在未被覆盖的需求（未覆盖需在 docs/requirement-waivers.json 登记理由）')
  process.exit(1)
}

console.log('\n✓ 清单校验通过')
