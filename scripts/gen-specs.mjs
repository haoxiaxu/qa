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
 * 生成出来的用例体是**两行**：从清单取回本用例（编号是唯一入参），
 * 再把它交给语义断言解释器执行：
 *
 *   test('AI-012 推荐型提问返回卡片流 @P0 @ui', async ({ ui }, testInfo) => {
 *     // @req REQ-311-01
 *     await runUiAssertion(ui, await caseById('AI-012'), testInfo)
 *   })
 *
 * 为什么不再是 `test.fixme` 骨架：断言已经由 config/oracles.mjs + src/capabilities/oracles
 * 按「验什么」实现，spec 里再写断言就会重新出现「按编号分支 / 选择器泄漏 / 重复实现」。
 * 现在 spec 只承担三件事：编号溯源、端层标签、把夹具交给解释器。
 *
 * 关键约束：**本脚本不执行任何测试**，只写文件。
 *
 * 用法：
 *   node scripts/gen-specs.mjs --dry     只看将生成哪些文件与条数
 *   node scripts/gen-specs.mjs           只补缺失文件；**已存在的 spec 原样保留**
 *   node scripts/gen-specs.mjs --append  向已存在文件追加「清单有、spec 没有」的用例
 *   node scripts/gen-specs.mjs --force --yes  全量重写（先备份到 reports/spec-backup/）
 *
 * 为什么不默认重写：spec 里的断言是人工实现，重写会把实现抹掉。
 * 新增用例落在已有章节时用 `--append`：只追加缺失编号，不碰已有用例体；
 * 追加前会按编号去重，重复执行是幂等的。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expandCatalog, PARAM_SEPARATOR } from './lib/catalog.mjs'
import { readCases } from './lib/implemented.mjs'
import { MODULES, MODULE_PREFIXES } from '../config/modules.mjs'
import { assertionRequiresWrite } from '../config/assert-contract.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = path.join(ROOT, 'specs')
// 需求资产已迁到治理快照；旧路径只作为兼容回退，避免生成器指向一个已删除的文件。
const INDEX = [path.join(ROOT, 'docs', 'requirements', 'index.json'),
  path.join(ROOT, 'docs', 'requirement-governance', 'versions', '1.8.1', 'index.json')].find((file) => fs.existsSync(file))
if (!INDEX) { console.error('找不到需求索引：docs/requirements/index.json 或 docs/requirement-governance/versions/1.8.1/index.json'); process.exit(2) }
const DRY = process.argv.includes('--dry')
const FORCE = process.argv.includes('--force')
const APPEND = process.argv.includes('--append')
const YES = process.argv.includes('--yes')
if (FORCE && APPEND) {
  console.error('--force 与 --append 互斥：全量重写会抹掉实现，追加只补缺失编号')
  process.exit(2)
}
if (FORCE && !YES) {
  console.error('--force 会删除并重写 specs/ 下全部 .spec.ts。确认已提交或备份后，加 --yes 再执行。')
  process.exit(2)
}

const index = JSON.parse(fs.readFileSync(INDEX, 'utf8'))
const cases = expandCatalog()

const TIER_TAG = { api: '@api', ui: '@ui', track: '@track', visual: '@visual' }

/** spec 从清单取用例的唯一入口（与 src/capabilities 的 run*Assertion 配套） */
const RUNTIME_IMPORTS = ['caseById']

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
  // 范围外用例（outOfScope）没有需求编号，归到模块自己的「范围外」文件
  if (!reqId) return 'out-of-scope'
  if (reqId.startsWith('REQ-')) {
    const body = reqId.slice(4).split('-')[0] // 311 / 3110 / 361
    // 章节号去掉小数点：3.1.1→311，3.1.10→3110，3.7.1→371
    // 反查索引里的真实章节，避免手写还原规则出错
    const hit = index.requirements.find((r) => r.id === reqId)
    return hit ? hit.section : body
  }
  return '3.7.1'
}

/**
 * 章节号 → spec 文件名。
 *
 * 需要版本参与定位：同名章节号在不同版本是不同小节（1.8.0 的 3.3.1 是数据治理，
 * 1.8.1 的 3.3.1 是成果集市）。若只用章节号建文件名，两版会写进同一个 spec，
 * describe 标题也会互相覆盖。
 */
function fileOf(section, version) {
  // 范围外用例单独成文件，不与任何需求章节混在一起
  if (section === 'out-of-scope') return 'out-of-scope.spec.ts'
  const hit = sectionRecord(section, version)
  const title = hit ? hit.title : section
  const safe = title.replace(/[\\/:*?"<>|、，。]/g, '-').replace(/\s+/g, '')
  return `${section}-${safe}.spec.ts`
}

/**
 * 按「章节号 + 版本」取索引里的小节记录。
 *
 * 索引里同一章节号会出现多条（每版一条），因此**只传章节号是不安全的**。
 * 版本缺省时若该章节号唯一则仍可命中（兼容历史调用），不唯一时返回 null，
 * 让调用方退回只显示章节号，而不是静默取到另一版的小节。
 */
function sectionRecord(section, version) {
  const same = index.sections.filter((s) => s.section === section)
  if (!same.length) return null
  if (version) return same.find((s) => (s.version || '') === String(version)) || null
  return same.length === 1 ? same[0] : null
}

/** 目录名 = 模块前缀小写 */
const dirOf = (prefix) => prefix.toLowerCase()

/** 按 模块 → 版本 → 章节 三级分桶（版本参与分桶，避免同名章节跨版混写） */
function bucket() {
  const out = new Map()
  for (const c of cases) {
    const section = sectionOf(c.reqs[0])
    // 用例所属需求版本：取首条需求的版本，用于定位正确的小节标题与文件名
    const reqHit = index.requirements.find((r) => r.id === c.reqs[0])
    const version = reqHit ? reqHit.version || '' : ''
    const key = `${c.prefix}|${section}|${version}`
    if (!out.has(key)) out.set(key, { prefix: c.prefix, section, version, cases: [] })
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
 * 渲染单条用例（含参数化展开）。抽成独立函数，是为了让 `--append`
 * 能只渲染缺失编号，而不是整文件重排——已有实现一个字都不能动。
 *
 * 用例体固定两行：`await caseById('<编号>')` + `run<Ui|Api>Assertion(...)`。
 * 用例数据源是**测试用例表 xlsx**（人工审阅过的那张表），caseById 读表因此是异步的；
 * 解释器找不到实现时会在 check:oracle 阶段就失败，而不是留一个 fixme 永久挂起。
 */
function renderCase(c, hasUi) {
  const lines = []
  const tags = [`@${c.prio}`, TIER_TAG[c.tier], ...(assertionRequiresWrite(c.assert) ? ['@write'] : [])].join(' ')
  const t = c.tier === 'api' && hasUi ? 'apiTest' : 'test'
  const runner = c.tier === 'api' ? 'runApiAssertion' : 'runUiAssertion'
  const fixture = FIXTURE[c.tier]

  if (!c.params) {
    lines.push(`  ${t}('${c.id} ${c.title} ${tags}', async ({ ${fixture} }, testInfo) => {`)
    // 范围外用例没有需求编号，输出显式标记供溯源检查识别（不得伪造 @req）
    if (c.outOfScope) {
      lines.push(`    // @out-of-scope ${c.outOfScope.source}`)
      lines.push(`    // 范围外原因：${c.outOfScope.reason}`)
    } else {
      lines.push(`    // @req ${c.reqs.join(' ')}`)
    }
    if (c.why) lines.push(`    // 目的：${c.why}`)
    if (c.data) lines.push(`    // 数据：${c.data}`)
    if (c.blocked) lines.push(`    blocked.notImplemented(${JSON.stringify(c.blocked)}, '${c.reqs[0]}')`)
    else lines.push(`    await ${runner}(${fixture}, await caseById('${c.id}'), testInfo)`)
    lines.push('  })')
    lines.push('')
    return lines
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
    const argsJson = JSON.stringify(c.source === 'table' ? {} : p.args)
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
    `    ${t}(\`${c.id} ${escapeTemplate(c.title)}${PARAM_SEPARATOR}\${p.label} ${tags}\`, async ({ ${fixture} }, testInfo) => {`
  )
  lines.push(`      // @req ${c.reqs.join(' ')}`)
  lines.push('      // @param ${p.key}')
  if (c.why) lines.push(`      // 目的：${c.why}`)
  if (c.data) lines.push(`      // 数据：${c.data}`)
  if (c.blocked) lines.push(`      blocked.notImplemented(${JSON.stringify(c.blocked)}, '${c.reqs[0]}')`)
  else lines.push(`      await ${runner}(${fixture}, await caseById('${c.id}', p.key), testInfo)`)
  lines.push('    })')
  lines.push('  }')
  lines.push('')
  return lines
}

/**
 * 一个 spec 文件里允许同时有 api 与 ui 两种端层（同一需求章节的两条路径）。
 * 这时用 ui 那份 test 做主体，api 用例通过 `apiTest` 单独声明——
 * Playwright 允许同一个文件里用不同扩展出来的 test 对象，各带各的 fixture。
 */
function renderFile(group) {
  const { prefix, section, version } = group
  const mod = MODULES[prefix]
  const secTitle = (sectionRecord(section, version) || {}).title || section
  const label = '@181'

  const tiers = new Set(group.cases.map((c) => c.tier))
  const hasApi = tiers.has('api')
  const hasUi = [...tiers].some((t) => t !== 'api')

  const lines = []
  if (hasUi) lines.push("import { test } from '../../src/fixtures/ui'")
  if (hasApi && hasUi) lines.push("import { test as apiTest } from '../../src/fixtures/api'")
  else if (hasApi) lines.push("import { test } from '../../src/fixtures/api'")
  // 可执行用例统一走「清单取用例 + 解释器执行」两行体
  const needRun = group.cases.some((c) => !c.blocked)
  if (needRun) {
    lines.push(`import { ${RUNTIME_IMPORTS.join(', ')} } from '../../config/case-catalog.mjs'`)
    const runners = new Set()
    for (const c of group.cases) if (!c.blocked) runners.add(c.tier === 'api' ? 'runApiAssertion' : 'runUiAssertion')
    lines.push(`import { ${[...runners].sort().join(', ')} } from '../../src/capabilities'`)
  }
  // 有挂起用例才引入 blocked：挂起必须带台账认得的 category 前缀（[未实现·需求缺口] / [样本缺失] …），
  // 直接写 test.fixme('随便一句原因') 会让台账无法归类，挂起就变成“静默跳过”。
  const needBlocked = group.cases.some((c) => c.blocked)
  if (needBlocked) lines.push("import { blocked } from '../../src/fixtures/status'")
  lines.push('')
  lines.push('/**')
  lines.push(` * ${mod.name}｜${section} ${secTitle}`)
  lines.push(' *')
  lines.push(' * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号、标题与用例体**：')
  lines.push(' * 要加/改用例请改清单，然后重新生成。断言的「验什么」写在清单的 assert 字段，')
  lines.push(' * 「怎么找元素」写在 src/pages，解释器在 src/capabilities/oracles —— spec 只做转发。')
  lines.push(' */')
  lines.push('')
  lines.push(`test.describe('${mod.name}｜${section} ${secTitle} ${label}', () => {`)

  for (const c of group.cases) {
    lines.push(...renderCase(c, hasUi))
  }

  lines.push('})')
  lines.push('')
  return lines.join('\n')
}

/** 在最后一条 import 之后插入，避免把 import 插到注释或代码中间 */
function ensureImport(source, line) {
  if (source.includes(line)) return source
  const lines = source.split(/\r?\n/)
  let at = -1
  for (let i = 0; i < lines.length; i++) if (/^import\s/.test(lines[i])) at = i
  if (at === -1) at = 0
  lines.splice(at + 1, 0, line)
  return lines.join('\n')
}

/**
 * 增量追加：只渲染「清单有、文件里没有」的编号，插到 describe 结束前。
 * 已有用例体、导入顺序、空行都不动；按编号去重，重复执行幂等。
 */
export function appendMissing(file, group, source) {
  const declared = new Set(readCases(source, file).map((c) => c.id))
  const missing = group.cases.filter((c) => !declared.has(c.id))
  if (!missing.length) return { added: 0, ids: [] }

  const fileHasUi = /from\s+['"][^'"]*fixtures\/ui['"]/.test(source)
  const fileHasApi = /from\s+['"][^'"]*fixtures\/api['"]/.test(source)
  const needUi = missing.some((c) => c.tier !== 'api')
  const needApi = missing.some((c) => c.tier === 'api')

  // 单端层文件追加另一端层，会牵出「test 标识符从哪来」的重构；不静默生成坏代码。
  if (needUi && fileHasApi && !fileHasUi) {
    throw new Error(`${path.relative(ROOT, file)} 只有 api 入口，追加 ui 用例需手工调整 import（test / apiTest 不能同名）`)
  }
  if (needApi && needUi && !fileHasUi) {
    throw new Error(`${path.relative(ROOT, file)} 缺少 ui 入口，无法在同一文件混合追加 api 与 ui 用例`)
  }

  let out = source
  if (needUi && !fileHasUi) out = ensureImport(out, "import { test } from '../../src/fixtures/ui'")
  if (needApi) {
    if (fileHasUi || needUi) out = ensureImport(out, "import { test as apiTest } from '../../src/fixtures/api'")
    else if (!fileHasApi) out = ensureImport(out, "import { test } from '../../src/fixtures/api'")
  }
  if (missing.some((c) => c.blocked)) out = ensureImport(out, "import { blocked } from '../../src/fixtures/status'")
  if (missing.some((c) => !c.blocked)) {
    out = ensureImport(out, `import { ${RUNTIME_IMPORTS.join(', ')} } from '../../config/case-catalog.mjs'`)
    const runners = new Set()
    for (const c of missing) if (!c.blocked) runners.add(c.tier === 'api' ? 'runApiAssertion' : 'runUiAssertion')
    out = ensureImport(out, `import { ${[...runners].sort().join(', ')} } from '../../src/capabilities'`)
  }

  const hasUi = fileHasUi || needUi
  const block = missing.flatMap((c) => renderCase(c, hasUi))
  const lines = out.split(/\r?\n/)
  let close = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() === '})') {
      close = i
      break
    }
  }
  if (close === -1) throw new Error(`${path.relative(ROOT, file)} 找不到 describe 结束行，拒绝追加`)
  // 结束行前保证一个空行，追加块自身末尾已带空行
  if (lines[close - 1]?.trim() !== '') block.unshift('')
  lines.splice(close, 0, ...block)
  fs.writeFileSync(file, lines.join('\n'), 'utf8')
  return { added: missing.length, ids: missing.map((c) => c.id) }
}

// ---------------------------------------------------------------- 主流程

const planned = groups.map((g) => ({
  file: path.join(SPECS, dirOf(g.prefix), fileOf(g.section, g.version)),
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
  console.log(`\n（--dry：未写盘${APPEND ? '；--append 只追加缺失编号' : ''}）`)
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

let backupDir = ''
if (FORCE) {
  backupDir = path.join(ROOT, 'reports', 'spec-backup', new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14))
  if (fs.existsSync(SPECS)) {
    fs.mkdirSync(backupDir, { recursive: true })
    fs.cpSync(SPECS, backupDir, { recursive: true })
    console.log(`\n已备份旧 spec 到 ${path.relative(ROOT, backupDir)}`)
  }
}
const removed = FORCE ? cleanSpecs(SPECS) : 0
if (removed) console.log(`已删除旧 spec ${removed} 个（--force）`)

let written = 0
let skipped = 0
let appended = 0
for (const p of planned) {
  if (fs.existsSync(p.file) && !FORCE) {
    if (APPEND) {
      const r = appendMissing(p.file, p.group, fs.readFileSync(p.file, 'utf8'))
      if (r.added) {
        written += 1
        appended += r.added
        console.log(`  追加 ${path.relative(ROOT, p.file).replace(/\\/g, '/')}：${r.ids.join(', ')}`)
      } else {
        skipped += 1
      }
      continue
    }
    skipped += 1
    continue
  }
  fs.mkdirSync(path.dirname(p.file), { recursive: true })
  fs.writeFileSync(p.file, renderFile(p.group), 'utf8')
  written += 1
}
console.log(`\n写入 ${written} 个 spec 文件${appended ? `（其中追加 ${appended} 条用例）` : ''}；保留已存在 ${skipped} 个（实现不会被覆盖）`)
if (skipped && !FORCE && !APPEND) {
  console.log('  提示：新增到已有章节的用例不会自动追加，用 `npm run specs:append` 只补缺失编号，或确认备份后 --force --yes 重写')
}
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
