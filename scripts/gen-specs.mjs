#!/usr/bin/env node
/**
 * 从用例清单生成 specs 骨架。
 *
 * 清单（config/case-catalog.mjs）是唯一事实源；spec 是它的产物。
 * 每个模块一个目录、按需求章节一个文件：
 *
 *   specs/ai/3.1.1-智能数据分析.spec.ts
 *   specs/market/3.3.1-成果详情.spec.ts
 *
 * 生成出来的用例体是**可执行的骨架**：标题、编号、需求溯源、端层标签、
 * 优先级都齐，断言处留 `test.fixme` 并写明待补，绝不会假装通过。
 * 后续实现只需要把 fixme 换成真断言，编号与标题不用再动。
 *
 * 关键约束：**本脚本不执行任何测试**，只写文件。
 *
 * 用法：
 *   node scripts/gen-specs.mjs --dry     只看将生成哪些文件与条数
 *   node scripts/gen-specs.mjs           只补缺失文件；**已存在的 spec 原样保留**
 *   node scripts/gen-specs.mjs --force   全量重写（会先删掉 specs/ 下旧的 .spec.ts）
 *
 * 为什么不默认重写：spec 里的断言是人工实现，重写会把实现抹掉。
 * 新增用例若落在已有章节，gen 不会替你追加（避免误改已有文件）；
 * 用 `npm run specs:check` 能立刻看到「清单有、spec 没有」的缺口，再手工补一行。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expandCatalog, PARAM_SEPARATOR } from './lib/catalog.mjs'
import { MODULES, MODULE_PREFIXES } from '../config/modules.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = path.join(ROOT, 'specs')
const INDEX = path.join(ROOT, 'docs', 'requirements', 'index.json')
const DRY = process.argv.includes('--dry')
const FORCE = process.argv.includes('--force')

const index = JSON.parse(fs.readFileSync(INDEX, 'utf8'))
const cases = expandCatalog()

const TIER_TAG = { api: '@api', ui: '@ui', track: '@track', visual: '@visual' }

/** 转义进模板字符串的标题：反引号与 ${ 会把生成的代码弄坏 */
function escapeTemplate(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')
}

/** 端层 → 该层需要的 fixture 名 */
const FIXTURE = {
  api: 'api',
  ui: 'ui',
  track: 'page',
  visual: 'page'
}

/** 需求编号 → 所属章节号；EVT-/PUB- 都归 3.7.1 */
function sectionOf(reqId) {
  if (reqId.startsWith('REQ-')) {
    const body = reqId.slice(4).split('-')[0] // 311 / 3110 / 361
    // 章节号去掉小数点：3.1.1→311，3.1.10→3110，3.7.1→371
    // 反查索引里的真实章节，避免手写还原规则出错
    const hit = index.requirements.find((r) => r.id === reqId)
    return hit ? hit.section : body
  }
  return '3.7.1'
}

/** 章节号 → 目录名（章节标题去掉标点，便于人看） */
function fileOf(section) {
  const hit = index.sections.find((s) => s.section === section)
  const title = hit ? hit.title : section
  const safe = title.replace(/[\\/:*?"<>|、，。]/g, '-').replace(/\s+/g, '')
  return `${section}-${safe}.spec.ts`
}

/** 目录名 = 模块前缀小写 */
const dirOf = (prefix) => prefix.toLowerCase()

/** 按 模块 → 章节 两级分桶 */
function bucket() {
  const out = new Map()
  for (const c of cases) {
    const section = sectionOf(c.reqs[0])
    const key = `${c.prefix}|${section}`
    if (!out.has(key)) out.set(key, { prefix: c.prefix, section, cases: [] })
    out.get(key).cases.push(c)
  }
  return [...out.values()].sort((a, b) => {
    const pa = MODULE_PREFIXES.indexOf(a.prefix)
    const pb = MODULE_PREFIXES.indexOf(b.prefix)
    if (pa !== pb) return pa - pb
    return a.section.localeCompare(b.section, 'en', { numeric: true })
  })
}

const groups = bucket()

/**
 * 一个 spec 文件里允许同时有 api 与 ui 两种端层（同一需求章节的两条路径）。
 * 这时用 ui 那份 test 做主体，api 用例通过 `apiTest` 单独声明——
 * Playwright 允许同一个文件里用不同扩展出来的 test 对象，各带各的 fixture。
 */
function renderFile(group) {
  const { prefix, section } = group
  const mod = MODULES[prefix]
  const secTitle = (index.sections.find((s) => s.section === section) || {}).title || section
  const label = '@181'

  const tiers = new Set(group.cases.map((c) => c.tier))
  const hasApi = tiers.has('api')
  const hasUi = [...tiers].some((t) => t !== 'api')

  const lines = []
  if (hasUi) lines.push("import { test } from '../../src/fixtures/ui'")
  if (hasApi && hasUi) lines.push("import { test as apiTest } from '../../src/fixtures/api'")
  else if (hasApi) lines.push("import { test } from '../../src/fixtures/api'")
  // 有挂起用例才引入 blocked：挂起必须带台账认得的 category 前缀（[未实现·需求缺口] / [样本缺失] …），
  // 直接写 test.fixme('随便一句原因') 会让台账无法归类，挂起就变成“静默跳过”。
  const needBlocked = group.cases.some((c) => c.blocked)
  if (needBlocked) lines.push("import { blocked } from '../../src/fixtures/status'")
  lines.push('')
  lines.push('/**')
  lines.push(` * ${mod.name}｜${section} ${secTitle}`)
  lines.push(' *')
  lines.push(' * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：')
  lines.push(' * 要加/改用例请改清单，然后重新生成。用例体里的 test.fixme 是待实现标记，')
  lines.push(' * 实现时把 fixme 换成真断言即可，编号与 @req 溯源不用动。')
  lines.push(' */')
  lines.push('')
  lines.push(`test.describe('${mod.name}｜${section} ${secTitle} ${label}', () => {`)

  for (const c of group.cases) {
    const tags = [`@${c.prio}`, TIER_TAG[c.tier]].join(' ')
    const t = c.tier === 'api' && hasUi ? 'apiTest' : 'test'

    if (!c.params) {
      lines.push(`  ${t}('${c.id} ${c.title} ${tags}', async ({ ${FIXTURE[c.tier]} }) => {`)
      lines.push(`    // @req ${c.reqs.join(' ')}`)
      if (c.why) lines.push(`    // 目的：${c.why}`)
      if (c.data) lines.push(`    // 数据：${c.data}`)
      if (c.blocked) lines.push(`    blocked.notImplemented(${JSON.stringify(c.blocked)}, '${c.reqs[0]}')`)
      else lines.push(`    test.fixme(true, '待实现：本用例由用例清单派生，断言尚未实现')`)
      lines.push('  })')
      lines.push('')
      continue
    }

    /**
     * 参数化：清单里**一条**用例 → 这里**N 个同名实例**。
     *
     * 用 `for (const p of PARAMS)` 逐个声明，而不是 `test.describe` + beforeEach 传参，
     * 理由：
     *   1) 编号在标题里，逐个声明才能让每个实例都有「编号 + 后缀」的独立标题，
     *      报告、证据目录、门禁认领都按标题走；
     *   2) 失败定位精确到「哪个数据组」，而不是「这个 describe 里某一条」。
     * 不用 Playwright 的 `test.describe.parallel` / test.step 参数化模板，
     * 是因为模板会把编号挤进一个共享标题里，实例之间就无法区分了。
     */
    const constName = `${c.id.replace(/-/g, '_')}_PARAMS`
    lines.push(`  // ${c.id} 参数化：${c.params.length} 组数据 → ${c.params.length} 个同名实例`)
    lines.push(`  const ${constName} = [`)
    for (const p of c.params) {
      const argsJson = JSON.stringify(p.args)
      // 参数里的年月是数据不是断言；允许放行，但必须留下来源，避免成为隐形硬编码
      const allow = /'\d{4}-\d{1,2}('|-\d{1,2}')/.test(argsJson) || /\d{4}-\d{2}/.test(argsJson)
        ? ' // data-coupling-allow: 样本月份由 config/params.mjs 提供，换环境可覆盖'
        : ''
      lines.push(`    { key: ${JSON.stringify(p.key)}, label: ${JSON.stringify(p.label)}, args: ${argsJson} },${allow}`)
    }
    lines.push('  ]')
    lines.push('')
    lines.push(`  for (const p of ${constName}) {`)
    lines.push(
      `    ${t}(\`${c.id} ${escapeTemplate(c.title)}${PARAM_SEPARATOR}\${p.label} ${tags}\`, async ({ ${FIXTURE[c.tier]} }) => {`
    )
    lines.push(`      // @req ${c.reqs.join(' ')}`)
    lines.push('      // @param ${p.key}')
    if (c.why) lines.push(`      // 目的：${c.why}`)
    if (c.data) lines.push(`      // 数据：${c.data}`)
    if (c.blocked) lines.push(`      blocked.notImplemented(${JSON.stringify(c.blocked)}, '${c.reqs[0]}')`)
    else lines.push(`      test.fixme(true, \`待实现（数据组 \${p.key}）：本用例由用例清单派生，断言尚未实现\`)`)
    lines.push('    })')
    lines.push('  }')
    lines.push('')
  }

  lines.push('})')
  lines.push('')
  return lines.join('\n')
}

// ---------------------------------------------------------------- 主流程

const planned = groups.map((g) => ({
  file: path.join(SPECS, dirOf(g.prefix), fileOf(g.section)),
  group: g
}))

console.log('=== 生成 specs ===')
const byModule = {}
for (const p of planned) {
  const rel = path.relative(ROOT, p.file).replace(/\\/g, '/')
  byModule[p.group.prefix] = (byModule[p.group.prefix] || 0) + p.group.cases.length
  console.log(`  ${rel.padEnd(56)} ${String(p.group.cases.length).padStart(3)} 条`)
}
console.log(`\n合计 ${planned.length} 个文件 / ${cases.length} 条用例`)
console.log(`按模块：${Object.entries(byModule).map(([k, v]) => `${k} ${v}`).join(' / ')}`)

if (DRY) {
  console.log('\n（--dry：未写盘）')
  process.exit(0)
}

// 清掉上一轮的 .spec.ts（只删 spec 文件，不动目录里的其它东西）
function cleanSpecs(dir) {
  if (!fs.existsSync(dir)) return 0
  let n = 0
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) n += cleanSpecs(full)
    else if (e.name.endsWith('.spec.ts')) {
      fs.unlinkSync(full)
      n++
    }
  }
  // 顺手删空目录
  if (dir !== SPECS && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
  return n
}

const removed = FORCE ? cleanSpecs(SPECS) : 0
if (removed) console.log(`\n已删除旧 spec ${removed} 个（--force）`)

let written = 0
let skipped = 0
for (const p of planned) {
  if (fs.existsSync(p.file) && !FORCE) {
    skipped += 1
    continue
  }
  fs.mkdirSync(path.dirname(p.file), { recursive: true })
  fs.writeFileSync(p.file, renderFile(p.group), 'utf8')
  written += 1
}
console.log(`\n写入 ${written} 个 spec 文件；保留已存在 ${skipped} 个（实现不会被覆盖）`)
if (skipped && !FORCE) console.log('  提示：新增到已有章节的用例不会自动追加，请按 specs:check 的缺口手工补，或确认后 --force 重写')
if (!FORCE) {
  const plannedFiles = new Set(planned.map((p) => p.file))
  const orphans = specFiles(SPECS).filter((f) => !plannedFiles.has(f))
  if (orphans.length) {
    console.log(`  警告：${orphans.length} 个 spec 不在当前清单中（未删除）：${orphans.map((f) => path.relative(ROOT, f).replace(/\\/g, '/')).join('、')}`)
  }
}

function specFiles(dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...specFiles(full))
    else if (e.name.endsWith('.spec.ts')) out.push(full)
  }
  return out
}
