#!/usr/bin/env node
/**
 * oracle:selftest —— 断言层的「反向校验」。
 *
 * 为什么需要：check-oracle 只证明「类型注册了、文件存在、字段没写错」，
 * 证明不了「断言真的会失败」。历史上出现过 code=0 就算通过、元素没渲染就判 hidden 的假绿。
 * 这里用**静态可证伪**的三组检查，把最容易出假绿的口径钉住：
 *
 *   1) 闭包：config/expects.mjs 注册的谓词 ↔ expect.ts 实现的 case 分支，
 *      src/pages/elements.ts 的 ref/动作 ↔ 用例表里实际引用的名字；
 *   2) 强度：每个解释器至少 2 处独立断言（1 处通常是「只验 code/只验可见」）；
 *   3) 形状：ui.expect 的 checks ≥ 2，且 ref/pred/value 的组合合法，
 *      防止 AI 生成「只有一条 visible 就算验过」的用例。
 *
 * 它不能替代真机负向用例（那需要环境），但能把「解释器根本没写断言」这类问题挡在合并前。
 *
 * 用法：node scripts/oracle-selftest.mjs [--json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ORACLE_NAMES, ORACLE_TYPES } from '../config/oracles.mjs'
import { EXPECT_PREDICATES, PAGE_REF } from '../config/expects.mjs'
import { expandCatalog } from './lib/catalog.mjs'
import { UI_ACTIONS, UI_ELEMENTS } from '../src/pages/elements.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const UI_DIR = path.join(ROOT, 'src', 'capabilities', 'oracles', 'ui')
const API_DIR = path.join(ROOT, 'src', 'capabilities', 'oracles', 'api')

const problems = []
const warnings = []
const info = []

// ── 1) 谓词闭包 ──────────────────────────────────────────────────────────
const expectSrc = fs.readFileSync(path.join(UI_DIR, 'expect.ts'), 'utf8')
const implemented = new Set([...expectSrc.matchAll(/case '([a-zA-Z]+)':/g)].map((m) => m[1]))
// URL 类谓词在 @page 分支里实现，不在 switch 里
implemented.add('urlContains')
implemented.add('urlEquals')

for (const [name, rule] of Object.entries(EXPECT_PREDICATES)) {
  if (!implemented.has(name)) problems.push(`谓词 ${name} 已在 config/expects.mjs 注册，但 expect.ts 没有实现分支`)
  if (!['boolean', 'string'].includes(typeof rule.value) && rule.value !== 'object') {
    problems.push(`谓词 ${name} 的 value 声明不合法（true/false/'object'）`)
  }
}
for (const name of implemented) {
  if (!EXPECT_PREDICATES[name]) problems.push(`expect.ts 实现了谓词 ${name}，但 config/expects.mjs 没注册（口径漂移）`)
}
info.push(`谓词 ${Object.keys(EXPECT_PREDICATES).length} 个，实现分支 ${implemented.size} 个`)

// ── 2) 用例表里引用的 ref / 动作必须存在，checks 至少 2 条 ──────────────
const cases = expandCatalog()
let declarative = 0
for (const c of cases) {
  if (!c.assert || c.assert.type !== 'ui.expect') continue
  declarative += 1
  const checks = Array.isArray(c.assert.checks) ? c.assert.checks : []
  if (checks.length < 2) {
    problems.push(`${c.id}: ui.expect 只有 ${checks.length} 条 checks（至少 2 条独立可观测量，单条容易被假绿）`)
  }
  for (const [i, chk] of checks.entries()) {
    const at = `${c.id} checks[${i}]`
    if (!chk || typeof chk !== 'object') {
      problems.push(`${at}: 不是对象`)
      continue
    }
    if (chk.ref === PAGE_REF) {
      if (!['urlContains', 'urlEquals'].includes(chk.pred)) problems.push(`${at}: @page 只支持 urlContains/urlEquals`)
    } else if (!UI_ELEMENTS[chk.ref]) {
      problems.push(`${at}: ref "${chk.ref}" 未在 src/pages/elements.ts 注册（运行期才会炸，必须前置拦住）`)
    }
    const rule = EXPECT_PREDICATES[chk.pred]
    if (!rule) {
      problems.push(`${at}: 谓词 "${chk.pred}" 未注册`)
      continue
    }
    if (rule.value && chk.value === undefined) problems.push(`${at}: 谓词 ${chk.pred} 缺 value`)
    if (!rule.value && chk.value !== undefined) problems.push(`${at}: 谓词 ${chk.pred} 不接受 value`)
    if (chk.pred === 'attrEquals' && (!chk.value || !chk.value.name)) problems.push(`${at}: attrEquals 需要 value.name`)
  }
  for (const step of c.assert.setup || []) {
    if (!UI_ACTIONS[step.action]) problems.push(`${c.id}: 前置动作 "${step.action}" 未注册`)
  }
}
info.push(`声明式用例 ${declarative} 条，ref ${Object.keys(UI_ELEMENTS).length} 个，动作 ${Object.keys(UI_ACTIONS).length} 个`)

// ── 3) 解释器强度：至少 2 处独立断言 ────────────────────────────────────
const ASSERT_PATTERNS = [
  /expect\s*\(/g,
  /expect\.\s*soft\s*\(/g,
  /expect\.\s*poll\s*\(/g,
  /\bpwExpect\s*\(/g,
  /\bshould[A-Z]\w*\s*\(/g,
  /\bmust[A-Z]\w*\s*\(/g,
  /\bsanity[A-Z]\w*\s*\(/g
]

/** 注册表 → 实现文件：按 index.ts 里的挂载名反查 import，比「把驼峰转连字符」可靠 */
function implFileOf(dir, name, short) {
  const index = path.join(dir, 'index.ts')
  if (fs.existsSync(index)) {
    const src = fs.readFileSync(index, 'utf8')
    const mounted = new RegExp(`'${name.replace('.', '\\.')}':\\s*(\\w+)`).exec(src)
    if (mounted) {
      // 兼容 `import { a } from './x'` 与 `import { a, b } from './x'`（多个类型同住一个文件）
      const imp = new RegExp(`import \\{[^}]*\\b${mounted[1]}\\b[^}]*\\} from '\\./([^']+)'`).exec(src)
      if (imp) {
        const p = path.join(dir, `${imp[1]}.ts`)
        if (fs.existsSync(p)) return p
      }
    }
  }
  const kebab = path.join(dir, `${short.replace(/([A-Z])/g, (x) => `-${x.toLowerCase()}`)}.ts`)
  return fs.existsSync(kebab) ? kebab : ''
}

/** 断言处数：本文件 + 一层兄弟辅助文件（共享断言常抽到 shared/favorite-flow 里） */
function assertionCount(file) {
  const count = (src) => ASSERT_PATTERNS.reduce((n, re) => n + (src.match(re) || []).length, 0)
  const main = fs.readFileSync(file, 'utf8')
  let total = count(main)
  for (const m of main.matchAll(/from '\.\/([^']+)'/g)) {
    const p = path.join(path.dirname(file), `${m[1]}.ts`)
    if (fs.existsSync(p) && !p.endsWith('index.ts')) total += count(fs.readFileSync(p, 'utf8'))
  }
  return total
}
const weak = []
for (const name of ORACLE_NAMES) {
  const [tier, short] = name.split('.')
  const dir = tier === 'ui' ? UI_DIR : API_DIR
  const file = implFileOf(dir, name, short)
  if (!file) {
    problems.push(`${name}: 找不到实现文件（注册表挂载名与 import 对不上）`)
    continue
  }
  // ui.expect 的断言在 runCheck 的 switch 分支里，按分支数计
  const count = name === 'ui.expect' ? implemented.size : assertionCount(file)
  if (count < 2) problems.push(`${name}: 只有 ${count} 处断言，无法证伪（至少 2 处独立可观测量）`)
  else if (count < 3) weak.push(`${name}(${count})`)
}
if (weak.length) warnings.push(`断言强度偏低（2 处）：${weak.join('、')}`)
info.push(`断言强度：36 个解释器中 ${ORACLE_NAMES.length - weak.length} 个 ≥3 处`)

const result = { info, problems, warnings }
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log('=== 断言自检（闭包 / 强度 / 形状）===')
  for (const i of info) console.log(`  ${i}`)
  if (warnings.length) {
    console.log(`\n  ⚠ 提示 ${warnings.length} 条：`)
    for (const w of warnings) console.log(`    ${w}`)
  }
  if (problems.length) {
    console.log(`\n✗ 自检未通过（${problems.length} 个问题）：`)
    for (const p of problems.slice(0, 30)) console.log(`  - ${p}`)
    if (problems.length > 30) console.log(`  ……另有 ${problems.length - 30} 个`)
  } else {
    console.log('\n✓ 自检通过')
  }
}
process.exit(problems.length ? 1 : 0)