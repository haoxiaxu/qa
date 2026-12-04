/**
 * 用例入口与分层检查：
 *   1) 所有 spec 必须经由 src/fixtures 导出的 test，不得直连 @playwright/test（否则丢失失败自动取证）；
 *   2) spec 内不得直接写页面定位器（`.locator(...)` / `getByRole(...)` 等），必须收进 src/pages 的 Page Object。
 *
 * 为什么加第 2 条（审计 2026-12-03）：
 *   当时 36 处裸定位器分布在 4 个 spec（r180-market 19、fair-routing 15、
 *   market 1、r180-ai 1），导致「改一次 DOM 要回 spec 改」、POM 利用率 M1 只有 4.1。
 *   只靠注释和评审约束不住，改为提交级检查：新增用例直接写定位器会让 qa:check 失败。
 *
 * 判定规则：
 *   - 只扫 specs/**\/*.spec.ts，且先剥离注释（历史注释里提到 page.locator 不算违规）；
 *   - 允许 spec 使用 Page Object 暴露的属性/方法（如 detail.applyButton、market.selectFilterByTag()），
 *     它们不是 `.locator(...)` 调用；
 *   - 确有一次性定位需求（如探针式核对）时，加在 src/pages 里，而不是给 spec 开白名单。
 *
 * 用法：
 *   node scripts/check-spec-entry.mjs            # 违规即 exit 1
 *   node scripts/check-spec-entry.mjs --list     # 只列出每个文件的入口，便于核对
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = path.join(ROOT, 'specs')

/** 允许提供测试入口的模块（相对 specs 的路径写法不强求，按模块名判定） */
const ALLOWED_TEST_SOURCES = [/src\/fixtures\/(?:api|ui|evidence-auto)$/]

/** spec 里不允许直接出现的页面定位器调用（POM 分层约束） */
const BARE_LOCATOR_RE = /\.(?:locator|getByRole|getByText|getByTestId|getByPlaceholder|getByLabel)\s*\(/g

/** 去掉注释后再做静态判定：历史注释里提到 page.locator(...) 不应算违规 */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/[^\n]*/gm, '')
}

function specFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) specFiles(full, out)
    else if (/\.spec\.ts$/.test(ent.name)) out.push(full)
  }
  return out
}

/**
 * 从一行 import 里取「运行时导入的标识符」。
 * `import type {...}` 与 `import { type A, type B }` 里全部是 type 时，不产生运行时依赖。
 */
function runtimeBindings(clause) {
  if (/^\s*type\b/.test(clause)) return []
  const named = /\{([\s\S]*?)\}/.exec(clause)
  if (named) {
    return named[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => !/^type\s/.test(s))
  }
  // import Test from '...' / import * as Test from '...'
  const def = /^\s*(\*\s*as\s+\w+|\w+)/.exec(clause)
  return def ? [def[1]] : []
}

/**
 * 扫描单个文件：
 *   - 是否从 @playwright/test 运行时导入 test / expect / test 的命名空间别名
 *   - 是否从 src/fixtures 导入 test（正确入口）
 */
export function inspect(file) {
  const src = fs.readFileSync(file, 'utf8')
  const problems = []
  const entry = []

  // 跨行的 import：从 import 起到 from '...' 为止
  const importRe = /import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g
  for (const m of src.matchAll(importRe)) {
    const clause = m[1]
    const from = m[2]
    const bindings = runtimeBindings(clause).map((b) => b.replace(/\s+as\s+/, ' as '))

    if (from === '@playwright/test') {
      const risky = bindings.filter((b) => /(^|\s)(test|expect)$/.test(b) || /\btest\b/.test(b))
      if (risky.length) {
        problems.push(
          `从 '@playwright/test' 运行时导入了 ${risky.join(', ')}：` +
            `失败时不会走 evidence-auto 自动取证（无 99-failure.png/txt/json）`
        )
      }
    }

    if (ALLOWED_TEST_SOURCES.some((re) => re.test(from))) {
      const hasTest = bindings.some((b) => /(^|\s)test$/.test(b) || /as\s+test/.test(b))
      if (hasTest) entry.push(from)
    }
  }

  // 分层检查：spec 只表达业务意图，页面定位器统一在 src/pages 里
  const bareSites = [...stripComments(src).matchAll(BARE_LOCATOR_RE)].map((m) => m[1])
  if (bareSites.length) {
    problems.push(
      `spec 内直接使用 ${bareSites.length} 处页面定位器（${bareSites.join('/')}）：` +
        `请收进 src/pages 的 Page Object，spec 只调用其属性/方法（审计 M1 的裸定位器来源）`
    )
  }

  return { problems, entry }
}

function main() {
  const listOnly = process.argv.includes('--list')
  const files = specFiles(SPECS)
  const violations = []

  for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/')
    const { problems, entry } = inspect(file)
    if (listOnly) {
      console.log(`  ${rel}  ←  ${entry.length ? entry.join(', ') : '（未识别到统一入口）'}`)
      continue
    }
    if (problems.length) violations.push({ rel, problems })
  }

  if (listOnly) {
    console.log(`\n共 ${files.length} 个 spec`)
    return 0
  }

  console.log(`用例入口与分层检查｜spec ${files.length} 个`)
  if (violations.length) {
    console.error(`\n✗ ${violations.length} 个 spec 不符合分层/入口约束：`)
    for (const v of violations) {
      console.error(`  ${v.rel}`)
      for (const p of v.problems) console.error(`    - ${p}`)
    }
    console.error(
      '\n修法：\n' +
        "  1) 入口：把首行 `import { test, expect } from '@playwright/test'` 改为\n" +
        "     `import { test, expect } from '../../src/fixtures/api'`（同源扩展，多一个失败自动取证 fixture）。\n" +
        '  2) 定位器：把 `page.locator(...)` / `getByRole(...)` 收进 src/pages 对应 Page Object，\n' +
        '     spec 只写 `detail.applyButton.click()`、`market.selectFilterByTag(...)` 这类语义调用。'
    )
    return 1
  }

  console.log('✓ 全部 spec 均经由统一入口，且未直接使用页面定位器')
  return 0
}

// 直跑时执行；被当作模块 import 时（单测）只导出函数
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main())
}
