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
 * 另外输出「骨架数」：整条用例只有 test.fixme 且 0 断言时，不再算作
 * 「断言强度合规」，而是明确报告还有多少条没实现——避免空壳绿。
 *
 * 用法：node scripts/check-assertion-strength.mjs [--json] [--strict]
 * 退出码：0 通过 / 1 有违规；--strict 时骨架也算失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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

/** 用例声明行：test('...') / apiTest('...') / test.fixme('...')；
 *  必须跟引号，排除用例体内的 test.fixme(true, ...) 调用 */
function isTestCaseStart(line) {
  return /^\s*(?:[A-Za-z_$][\w$]*Test|test)(?:\.(?:only|fail|skip|fixme))?\s*\(\s*(['"`])/.test(line)
}

/** 从 spec 源码切出用例块：[{ id, startLine, endLine, lines }] */
function splitCases(lines) {
  const cases = []
  let cur = null
  lines.forEach((line, i) => {
    if (isTestCaseStart(line)) {
      if (cur) {
        cur.endLine = i
        cases.push(cur)
      }
      const m = /(['"`])([\s\S]*?)\1/.exec(line)
      const title = m ? m[2] : ''
      const idm = /^([A-Z]{2,10}-\d{2,3})/.exec(title)
      cur = { id: idm ? idm[1] : title.slice(0, 20), startLine: i + 1, endLine: lines.length, lines: [] }
    }
    if (cur) cur.lines.push({ line, i })
  })
  if (cur) cases.push(cur)
  return cases
}

/** 按调用次数计数，不按行：一行写两个断言也要算 2 */
function countCalls(text, re) {
  let n = 0
  for (const _ of text.matchAll(re)) n += 1
  return n
}

function run() {
  const violations = []
  const files = specFiles(SPECS)
  let skeletons = 0
  let implemented = 0

  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)

    // R1 / R2 / R3：逐行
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

    // R4 / R5：逐个用例
    for (const c of splitCases(lines)) {
      const body = c.lines.map((x) => x.line).filter((l) => !isComment(l)).join('\n')
      const assertionCount =
        countCalls(body, /\b(must|should|sanity)[A-Z]\w*\s*\(/g) +
        countCalls(body, /await\s+expect\s*\(/g)
      const isKnownDefect = /blocked\.knownDefect\s*\(|test\.fail\s*\(/.test(body)
      const mustCount = countCalls(body, /\bmust[A-Z]\w*\s*\(/g)
      const isSkeleton = assertionCount === 0 && /test\.fixme\s*\(true/.test(body)

      if (isSkeleton) {
        skeletons += 1
        continue
      }
      implemented += 1

      if (isKnownDefect && assertionCount < 2) {
        violations.push({
          at: `${rel}:${c.startLine}`,
          rule: 'R4-weak-known-defect',
          code: `${c.id}（断言 ${assertionCount} 条）`,
          message: '声明为已知缺陷的用例至少要有 2 条断言。否则缺陷修好后自动变绿，但断言从未验证过需求'
        })
      }

      if (mustCount > 3) {
        violations.push({
          at: `${rel}:${c.startLine}`,
          rule: 'R5-too-many-must',
          code: `${c.id}（must* ${mustCount} 条）`,
          message: '单条用例的 must* 不超过 3 条。链路断言过多会让一次失败中断全部检查，失去完整缺口清单'
        })
      }
    }
  }

  return { files: files.length, skeletons, implemented, violations }
}

const result = run()

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else if (!result.violations.length) {
  const tail = result.skeletons
    ? `；另有 ${result.skeletons} 条骨架未实现（0 断言，已计入未执行）`
    : ''
  console.log(`✓ check-assertion-strength：${result.files} 个 spec、${result.implemented} 条已实现用例断言强度合规${tail}`)
} else {
  console.error(`✗ check-assertion-strength：${result.violations.length} 处违规（${result.skeletons} 条骨架未实现）`)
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
