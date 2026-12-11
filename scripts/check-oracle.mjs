#!/usr/bin/env node
/**
 * check-oracle —— 语义断言解释器的完整性检查。
 
 * 本脚本检查 7 件事（任一失败即退出码 1）：
 *   1) 清单里每条用例都有 assert，且 assert 在 config/oracles.mjs 中注册；
 *   2) assert 的必填/可选字段与注册表一致（无未知字段）；
 *   3) 每个注册了的断言类型都有解释器实现（注册表 ↔ src/capabilities/oracles/<tier>/index.ts）；
 *   4) 每个解释器文件都与类型同名（`<name>.ts` 导出 `<name>`），没有孤儿文件；
 *   5) 端层一致：`ui.*` 只能出现在 tier=ui 的用例，`api.*` 只能出现在 tier=api；
 *   6) 解释器里不出现 DOM 选择器（`.locator(` / `getBy*`）—— 选择器只允许在 src/pages；
 *   7) 需要写数据/特殊账号的断言必须声明开关（requiresWrite → 断言层再查 ALLOW_WRITE）。
 *
 * 用法：
 *   node scripts/check-oracle.mjs            校验
 *   node scripts/check-oracle.mjs --json     机器可读输出（供 qa-check 汇总）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ORACLE_NAMES, ORACLE_TYPES, validateOracleSpec } from '../config/oracles.mjs'
import { expandCatalog } from './lib/catalog.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ORACLE_DIR = path.join(ROOT, 'src', 'capabilities', 'oracles')

/** 选择器特征：解释器里出现任何一个，说明页面知识泄漏出了 src/pages */
const SELECTOR_PATTERNS = [
  { re: /\.locator\s*\(/, hint: '.locator(' },
  { re: /\.getBy(?:Role|Text|Label|Placeholder|TestId|AltText|Title)\s*\(/, hint: 'getBy*(' },
  { re: /\.\$eval\s*\(|\.\$\$?\s*\(/, hint: '$eval/$/$(' },
  { re: /querySelector/, hint: 'querySelector' },
  { re: /\$x\s*\(/, hint: '$x(' }
]

function readDir(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    return e.isDirectory() ? readDir(full) : [full]
  })
}

/** 取 src/capabilities/oracles/<tier>/index.ts 里注册的键 */
function registeredOf(tier) {
  const file = path.join(ORACLE_DIR, tier, 'index.ts')
  if (!fs.existsSync(file)) return { keys: [], file }
  const src = fs.readFileSync(file, 'utf8')
  const keys = [...src.matchAll(/^\s*'([a-zA-Z]+\.[a-zA-Z]+)':/gm)].map((m) => m[1])
  return { keys, file }
}

const problems = []
const warnings = []
const cases = expandCatalog()

// ── 1~2) 清单里的 assert ────────────────────────────────────────────────
const declaredTypes = new Map()
for (const c of cases) {
  if (['agent', 'manual'].includes(c.executionMode)) continue
  if (!c.assert) {
    problems.push(`${c.id} 缺少 assert：只跑链路不验语义的用例不允许进入清单`)
    continue
  }
  for (const p of validateOracleSpec(c.assert)) problems.push(`${c.id}: ${p}`)
  const def = ORACLE_TYPES[c.assert.type]
  if (!def) continue
  declaredTypes.set(c.assert.type, (declaredTypes.get(c.assert.type) || 0) + 1)

  // ── 5) 端层一致 ──────────────────────────────────────────────────────
  const prefix = String(c.assert.type).split('.')[0]
  if (prefix !== c.tier) {
    problems.push(
      `${c.id} 端层不一致：用例 tier=${c.tier}，断言却是 ${c.assert.type}。` +
        '改法二选一：把 tier 改成 ' + prefix + '（并按端层重写断言），或换用 ' + c.tier + '.* 的断言类型'
    )
  }

  // ── 7) 写操作必须显式声明 ────────────────────────────────────────────
  if (c.assert.requiresWrite && !def.optional.includes('requiresWrite')) {
    problems.push(`${c.id}: 断言类型 ${c.assert.type} 未声明 optional.requiresWrite，却写了 requiresWrite`)
  }
}

// ── 3) 注册表 ↔ 实现 ───────────────────────────────────────────────────
for (const tier of ['ui', 'api']) {
  const { keys, file } = registeredOf(tier)
  if (!file || !fs.existsSync(file)) {
    problems.push(`缺少解释器注册表 src/capabilities/oracles/${tier}/index.ts`)
    continue
  }
  const expected = ORACLE_NAMES.filter((n) => ORACLE_TYPES[n].tier === tier)

  for (const name of expected) {
    if (!keys.includes(name)) {
      problems.push(`断言类型 ${name} 已在 config/oracles.mjs 注册，但 ${tier}/index.ts 没有实现入口`)
    }
  }
  for (const key of keys) {
    if (!ORACLE_TYPES[key]) {
      problems.push(`${tier}/index.ts 注册了 ${key}，但 config/oracles.mjs 里没有该类型（两处必须一一对应）`)
    }
  }

  // ── 4) 文件名 ↔ 类型名 ───────────────────────────────────────────────
  const files = readDir(path.join(ORACLE_DIR, tier))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('index.ts'))
    .map((f) => path.relative(path.join(ORACLE_DIR, tier), f).replace(/\\/g, '/'))

  for (const rel of files) {
    const base = path.basename(rel, '.ts')
    const src = fs.readFileSync(path.join(ORACLE_DIR, tier, rel), 'utf8')
    // 辅助文件（shared / sorting / favorite-flow …）不对应断言类型，但必须被兄弟文件引用
    const isHandlerFile = expected.some((n) => n.split('.')[1].toLowerCase() === base.replace(/-/g, '').toLowerCase())
    if (!isHandlerFile) {
      const used = files.some(
        (other) =>
          other !== rel &&
          new RegExp(`from '\\./${base}'`).test(fs.readFileSync(path.join(ORACLE_DIR, tier, other), 'utf8'))
      )
      if (!used) warnings.push(`${tier}/${rel} 既不是已注册的断言实现，也没有被任何兄弟文件引用（疑似残留）`)
    }
    if (isHandlerFile) {
      const camel = base.replace(/-([a-z])/g, (_m, ch) => ch.toUpperCase())
      if (!new RegExp(`export async function ${camel}\\b`).test(src)) {
        problems.push(`${tier}/${rel} 未导出与文件名一致的函数 ${camel}（注册表按名字挂载，命名不一致会静默挂空）`)
      }
    }

    // ── 6) 选择器泄漏 ──────────────────────────────────────────────────
    src.split(/\r?\n/).forEach((line, i) => {
      if (/^\s*(\*|\/\/)/.test(line)) return // 注释里提选择器是允许的（说明为什么要收敛到 POM）
      for (const p of SELECTOR_PATTERNS) {
        if (p.re.test(line)) {
          problems.push(
            `${tier}/${rel}:${i + 1} 出现 DOM 选择器用法 ${p.hint} —— 页面知识必须留在 src/pages，` +
              '改成调用 Page Object 的方法（见 src/capabilities/oracles/ui/shared.ts 的约定）'
          )
        }
      }
    })
  }
}

// 已注册但没有任何用例使用：不失败，但要报出来（要么补用例，要么删类型）
for (const name of ORACLE_NAMES) {
  if (!declaredTypes.has(name)) warnings.push(`断言类型 ${name} 已实现但没有用例使用（补用例或从 config/oracles.mjs 删除）`)
}

const result = {
  cases: cases.length,
  declaredTypes: declaredTypes.size,
  oracleTypes: ORACLE_NAMES.length,
  problems,
  warnings
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log('=== 断言解释器校验 ===')
  console.log(`  用例 ${cases.length} 条，用到断言类型 ${declaredTypes.size} 种；注册表共 ${ORACLE_NAMES.length} 种`)
  if (warnings.length) {
    console.log(`\n  ⚠ 提示 ${warnings.length} 条：`)
    for (const w of warnings) console.log(`    ${w}`)
  }
  if (problems.length) {
    console.log(`\n✗ 断言解释器校验未通过（${problems.length} 个问题）：`)
    for (const p of problems) console.log(`  - ${p}`)
  } else {
    console.log('\n✓ 断言解释器校验通过')
  }
}

process.exit(problems.length ? 1 : 0)
