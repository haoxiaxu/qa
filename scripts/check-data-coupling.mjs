/**
 * check-data-coupling —— 防止「数据耦合」
 *
 * 检查对象是 specs/ 下的用例源码。四类违规：
 *
 *   1) 硬编码年月：`year: 2026`、`year:2026, month:11`、`'2026-11'`。
 *      用例的寿命不该由日历决定。改用 src/data/period.ts 的 recentMonth()/absoluteMonth()。
 *   2) 裸接口路径：`'/api/sys/...'`。改用 src/data/endpoints.ts 的 PATHS。
 *   3) 业务问句字面量：spec 里出现长的中文业务问句，改为从 src/data/samples.ts 引用。
 *   4) 硬编码指标码：`'INDEX05'` 之类。改为从 METRIC_CODES / FULL_ONLY_METRIC 引用。
 *
 * 例外：
 *   - 注释行（// 或 * 开头）不检查——文档里出现年份是正常的；
 *   - absoluteMonth/absoluteQuarter/absoluteYear 调用的上下文内允许年份，
 *     但**必须带第三个 reason 参数**（字符串非空），由 checkAbsoluteReason 单独校验；
 *   - spec 顶部显式写了 `// data-coupling-allow: <理由>` 的行放行，理由必填。
 *
 * 用法：node scripts/check-data-coupling.mjs [--json]
 * 退出码：0 通过 / 1 有违规
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCaseFile } from './lib/case-source.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = path.join(ROOT, 'specs')
const CATALOG_FILE = path.join(ROOT, 'config', 'case-catalog.mjs')

/** 递归收集 .spec.ts */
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

/** 注释行判定：整行是 // 或 * 或 /* 开头 */
function isComment(line) {
  const t = line.trim()
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')
}

/** 该行是否带放行注解 */
function hasAllow(line) {
  const m = /data-coupling-allow:\s*(\S.*)$/.exec(line)
  return Boolean(m && m[1].trim().length >= 4)
}

const RULES = [
  {
    id: 'hardcoded-period',
    // year: 2026 / month: 11 / quarter: 4 这类对象字面量字段
    re: /\b(year|month|quarter)\s*:\s*(\d{4}|\d{1,2})\b/g,
    message: '硬编码周期字段。改用 src/data/period.ts 的 recentMonth() / recentQuarter() / absoluteMonth(y,m,reason)',
    // absoluteMonth(2026, 11, '...') 这种显式调用不算违规，由 checkAbsoluteReason 处理
    skipIf: (line) => /absolute(Month|Quarter|Year)\s*\(/.test(line)
  },
  {
    id: 'hardcoded-date',
    // 同时抓 YYYY-MM 与 YYYY-MM-DD：参数数据里按月检索也会随日历过期
    re: /['"](\d{4}-\d{1,2}(?:-\d{1,2})?)['"]/g,
    message: '硬编码日期/月份。数据放进 config/params.mjs 并允许环境变量覆盖；排查期限从台账读'
  },
  {
    id: 'bare-api-path',
    re: /['"](\/api\/[A-Za-z0-9_\-/]+)['"]/g,
    message: '硬编码接口路径。改用 src/data/endpoints.ts 的 PATHS'
  },
  {
    id: 'hardcoded-metric',
    re: /\b(INDEX\d{2})\b/g,
    message: '硬编码指标码。改用 METRIC_CODES / FULL_ONLY_METRIC（来自 src/data/endpoints.ts）',
    skipIf: (line) => /from ['"].*data\/endpoints/.test(line)
  },
  {
    id: 'business-question',
    /**
     * 只抓「作为提问入参」的中文串 —— 即出现在 ask/run/query/prompt: 这类位置的字符串。
     * 早期版本用「含中文且长度 ≥ 8 的问句」做判定，把 blocked.missingSample('可能是样本问题')
     * 这类**提示文案**也判成违规，74 条违规里 20 多条是假阳性，反而掩盖真问题。
     * 现在改为锚定调用形态，宁可漏报（有 check-sample-literal 兜底）也不误报。
     */
    re: /\b(?:ask|run|query|send|sendMessage)\s*\(\s*(['"])([\s\S]*?)\1/g,
    message: '业务问句字面量。改用 src/data/samples.ts 的样本常量（带 why / fallback）',
    filter: (m) => /[\u4e00-\u9fa5]{4,}/.test(m[2])
  },
  {
    id: 'sample-object-field',
    // prompt: '中文问句' —— 数据驱动用例里把问句写在对象里。
    // 不要收 message：Playwright 的 { message: '断言说明' } 是断言文案，不是业务问句，
    // 收进来会把 expect.poll 的提示语全判成数据耦合（本仓库已踩过两次）。
    re: /\b(?:prompt|question|query)\s*:\s*(['"])([^'"]{8,})\1/g,
    message: '业务问句写在对象字段里。改用 src/data/samples.ts 的样本常量',
    filter: (m) => /[\u4e00-\u9fa5]{4,}/.test(m[2])
  }
]

/** 校验 absolute* 调用必须带非空 reason（第三个参数） */
function checkAbsoluteReason(file, lines, violations) {
  lines.forEach((line, i) => {
    const re = /absolute(Month|Quarter|Year)\s*\(([^)]*)\)/g
    let m
    while ((m = re.exec(line))) {
      const args = m[2].split(',').map((s) => s.trim()).filter(Boolean)
      const reason = args[args.length - 1] || ''
      // reason 必须是一个长度 ≥ 8 的字符串字面量
      const ok = /^['"`][^'"`]{8,}['"`]$/.test(reason)
      if (!ok) {
        violations.push({
          file,
          line: i + 1,
          rule: 'absolute-without-reason',
          code: line.trim().slice(0, 120),
          message: 'absoluteMonth/Quarter/Year 必须传第三个参数 reason（为什么这个周期不能改成相对时间），长度 ≥ 8'
        })
      }
    }
  })
}

/**
 * 用例表里的断言同样是「用例数据」的落脚点：手工改表可以绕过 ai:validate，
 * 这里对表里的 assert 再做一遍最小口径（日期 / 长 ID / 绝对地址）。
 * 只扫 assert：步骤与预期是给人看的说明书，允许出现「2026 年 11 月」这类描述。
 */
function checkTable(violations) {
  let cases = []
  let rel = 'docs/测试用例表.xlsx'
  try {
    const loaded = loadCaseFile()
    cases = loaded.cases
    rel = path.relative(ROOT, loaded.file).replace(/\\/g, '/')
  } catch (e) {
    violations.push({ file: 'docs', line: 0, rule: 'table-unreadable', code: String(e.message).slice(0, 120), message: '读不到用例表，无法做数据耦合检查' })
    return 0
  }
  const seen = new Set()
  for (const c of cases) {
    if (seen.has(c.id)) continue
    seen.add(c.id)
    const text = JSON.stringify(c.assert || {})
    const rules = [
      { id: 'hardcoded-date', re: /\d{4}-\d{1,2}(?:-\d{1,2})?/, message: '表里的断言写死了日期，改用 $PARAM.* 或由 sample 提供' },
      { id: 'hardcoded-id', re: /\b\d{12,}\b/, message: '表里的断言写死了长 ID，改用 $SAMPLE.*' },
      { id: 'absolute-url', re: /https?:\/\//, message: '表里的断言写死了环境地址，地址只能来自 .env' }
    ]
    for (const rule of rules) {
      if (rule.re.test(text)) {
        violations.push({ file: `${rel}#${c.id}`, line: 0, rule: rule.id, code: text.slice(0, 140), message: rule.message })
      }
    }
  }
  return seen.size
}

function run() {
  const violations = []
  const files = [...specFiles(SPECS)]
  // 清单也是「用例数据」的落脚点：参数 args 里的年月同样会过期
  if (fs.existsSync(CATALOG_FILE)) files.push(CATALOG_FILE)

  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/')
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    lines.forEach((line, i) => {
      if (isComment(line) || hasAllow(line)) return
      for (const rule of RULES) {
        if (rule.skipIf && rule.skipIf(line)) continue
        const re = new RegExp(rule.re.source, rule.re.flags)
        let m
        while ((m = re.exec(line))) {
          if (rule.filter && !rule.filter(m)) continue
          violations.push({
            file: rel,
            line: i + 1,
            rule: rule.id,
            code: line.trim().slice(0, 140),
            message: rule.message
          })
        }
      }
    })
    checkAbsoluteReason(rel, lines, violations)
  }

  const tableCases = checkTable(violations)
  return { files: files.length, tableCases, violations }
}

const result = run()

// 既没有 spec 也读不到用例表时，「无违规」是空集，不能算通过；「读不到表」也不是数据耦合缺陷。
// 单列跳过（退出码 3），避免 qa:check 因缺夹具而中止。
const onlyFixtureMissing = result.violations.length > 0
  && result.violations.every((v) => v.rule === 'table-unreadable')
  && !result.tableCases
if (onlyFixtureMissing) {
  console.error('! 没有 spec 也没有用例表：数据耦合检查跳过，不计通过')
  process.exit(3)
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else if (!result.violations.length) {
  console.log(`✓ check-data-coupling：${result.files} 个 spec + ${result.tableCases} 条表内用例，无数据耦合违规`)
} else {
  console.error(`✗ check-data-coupling：${result.violations.length} 处违规（${result.files} 个 spec + ${result.tableCases} 条表内用例）`)
  const byRule = new Map()
  for (const v of result.violations) byRule.set(v.rule, (byRule.get(v.rule) || 0) + 1)
  for (const [rule, n] of [...byRule].sort((a, b) => b[1] - a[1])) console.error(`  ${rule.padEnd(24)} ${n}`)
  console.error('')
  for (const v of result.violations) {
    console.error(`  ${v.file}:${v.line}  [${v.rule}]`)
    console.error(`      ${v.code}`)
    console.error(`      → ${v.message}`)
  }
}

process.exit(result.violations.length ? 1 : 0)
