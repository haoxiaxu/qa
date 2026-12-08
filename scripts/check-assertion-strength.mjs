/**
 * check-assertion-strength —— 防止「断言强度混合」重新长回来。
 *
 * 规则（三层，见 src/capabilities/assert-strength.ts）：
 *
 *   R1  禁止在 spec 里裸写 `expect(`。必须用 assertions 的 must、should、sanity 三族函数。
 *       例外：`await expect(locator).toBeVisible()` 这类**自动等待**断言——
 *       它们不取值、自带重试，属于 Playwright 的 UI 等待机制而非内容判定。
 *   R2  禁止 `count()` 搭配 `toBeGreaterThan(0)` / `toBeTruthy`。
 *   R3  禁止 `.length` 搭配 `toBeTruthy`。
 *   R4  已知缺陷用例（test.fail / blocked.knownDefect）断言不得少于 2 条。
 *   R5  单条用例内 `must*` 不超过 3 次。
 *
 * 另外输出「挂起构成」：blocked.* 与 test.fixme 的用例都不算「已实现」，
 * 它们既不参与断言强度合规计数，也不计入已实现——避免 0 断言的挂起项被读成「合规」。
 * 口径与 check-execution-coverage 共用 scripts/lib/implemented.mjs，改口径只改那一处。
 *
 * 用法：node scripts/check-assertion-strength.mjs [--json] [--strict]
 * 退出码：0 通过 / 1 有违规；--strict 时挂起也算失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanSpecs, summarize } from './lib/implemented.mjs'
import { catalogAssertPredicate } from './lib/catalog.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = path.join(ROOT, 'specs')
const STRICT = process.argv.includes('--strict')

function specFiles(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...specFiles(full))
    else if (e.name.endsWith('.spec.ts')) out.push(full)
  }
  return out
}

function isComment(line) {
  const t = line.trim()
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')
}

/** 自动等待断言：await expect(locator)... 属于 UI 等待机制，放行 */
function isAutoWaitExpect(line) {
  return /(?:await\s+)?expect\s*\(\s*(?:page|ai|market|promo|promotion|detail|dialog|locator|row|card|item|el|tab|btn|btnEl)\b/.test(
    line
  ) || /await\s+expect\s*\(/.test(line)
}

/** 用例切分与断言计数已收口到 scripts/lib/implemented.mjs（splitCases / countCalls 曾在此各写一份） */

function run() {
  const violations = []
  const files = specFiles(SPECS)

  // R1 / R2 / R3：逐行
  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    lines.forEach((line, i) => {
      if (isComment(line)) return
      const at = `${rel}:${i + 1}`

      if (/\bexpect\s*\(/.test(line) && !isAutoWaitExpect(line) && !/expect\.soft|expect\.poll/.test(line)) {
        violations.push({
          at,
          rule: 'R1-bare-expect',
          code: line.trim().slice(0, 130),
          message: 'spec 里不允许裸写 expect()。改用 must*（链路，中断）/ should*（内容，继续）/ sanity*（兜底）'
        })
      }

      if (/\.count\s*\(\s*\)/.test(line) && /toBeGreaterThan\s*\(\s*0\s*\)|toBeTruthy\s*\(\s*\)/.test(line)) {
        violations.push({
          at,
          rule: 'R2-count-loose',
          code: line.trim().slice(0, 130),
          message: '禁止 count() + ">0"/truthy。用 shouldAtLeast(n, min) 或 shouldExactCount(n, expected) 明确数量语义'
        })
      }

      if (/\.length\b/.test(line) && /toBeTruthy\s*\(\s*\)/.test(line)) {
        violations.push({
          at,
          rule: 'R3-length-truthy',
          code: line.trim().slice(0, 130),
          message: '禁止 .length + toBeTruthy。非空≠正确，用 shouldBeEmpty / shouldContainAll / shouldExactCount'
        })
      }
    })
  }

  // R4 / R5：逐条用例。判定（是否挂起 / 断言条数）统一来自 lib/implemented.mjs
  const scan = scanSpecs(SPECS, { catalogAssert: catalogAssertPredicate() })
  const summary = summarize(scan)
  for (const c of scan.cases.values()) {
    if (!c.hasAssertion && !c.isKnownDefect) continue
    const rel = path.relative(ROOT, c.file).replace(/\\/g, '/')

    if (c.isKnownDefect && c.assertionCount < 2) {
      violations.push({
        at: `${rel}:${c.startLine}`,
        rule: 'R4-weak-known-defect',
        code: `${c.id}（断言 ${c.assertionCount} 条）`,
        message: '声明为已知缺陷的用例至少要有 2 条断言。否则缺陷修好后自动变绿，但断言从未验证过需求'
      })
    }

    if (c.mustCount > 3) {
      violations.push({
        at: `${rel}:${c.startLine}`,
        rule: 'R5-too-many-must',
        code: `${c.id}（must* ${c.mustCount} 条）`,
        message: '单条用例的 must* 不超过 3 条。链路断言过多会让一次失败中断全部检查，失去完整缺口清单'
      })
    }
  }

  return {
    files: files.length,
    implemented: summary.implemented,
    suspended: summary.suspended,
    byKind: summary.byKind,
    skeletons: summary.byKind.skeleton,
    duplicates: summary.duplicates.length,
    violations
  }
}

const result = run()

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else if (!result.violations.length) {
  const k = result.byKind
  console.log(
    `✓ check-assertion-strength：${result.files} 个 spec｜有断言用例 ${result.implemented} 条合规` +
      `｜挂起 ${result.suspended} 条不计入（需求缺口 ${k.notImplemented} / 样本缺失 ${k.missingSample}` +
      ` / 已知缺陷 ${k.knownDefect} / 空骨架 ${k.skeleton}）`
  )
} else {
  console.error(`✗ check-assertion-strength：${result.violations.length} 处违规（挂起 ${result.suspended} 条未计入）`)
  const byRule = new Map()
  for (const v of result.violations) byRule.set(v.rule, (byRule.get(v.rule) || 0) + 1)
  for (const [rule, n] of [...byRule].sort((a, b) => b[1] - a[1])) console.error(`  ${rule.padEnd(26)} ${n}`)
  console.error('')
  for (const v of result.violations) {
    console.error(`  ${v.at}  [${v.rule}]  ${v.code}`)
    console.error(`      → ${v.message}`)
  }
}

const failed = result.violations.length > 0 || (STRICT && result.skeletons > 0)
process.exit(failed ? 1 : 0)
