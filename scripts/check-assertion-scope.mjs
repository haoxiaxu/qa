/**
 * 标题-断言一致性检查（advisory）：标题承诺的动作，用例体里要有对应类型的断言。
 *
 * 起因：MARKET-002 原标题写「选择是/否后分别进入…」，实际只校验了弹窗文案，
 * 标题承诺大于验证范围。评审要求把这类「说了没验」的用例在静态检查里暴露出来。
 *
 * 判定只对**已实现**用例生效（挂起/骨架还没资格谈断言一致性），规则是启发式的：
 *   进入/跳转/返回 → URL / 标题断言
 *   提交/创建/保存/删除/发布 → @write 标签，或显式请求方法断言
 *   提示/文案/说明/展示/显示/齐全 → 文本、可见性或输入值断言
 *   条数/数量/前 N 条/列表 → count 断言
 *   占比/排序/统计/分布 → 数值、集合或正则断言
 *
 * 豁免：用例体内任意位置写 `// @scope-ok: 原因`（原因必填），适用于标题本身是
 * 「只校验文案」这类已经收窄过、但关键词仍会命中的情况。
 *
 * 默认只告警、退出码 0；`--strict` 时有问题退出 1，供后续收紧。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanSpecs } from './lib/implemented.mjs'
import { catalogAssertPredicate } from './lib/catalog.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const RULES = [
  {
    key: 'navigation',
    label: '跳转/进入页面',
    title: /(跳转|进入[^，。]*页|返回[^，。]*页|落地页|打开[^，。]*页)/,
    assertion: /toHaveURL|waitForURL|toHaveTitle|expect\(page\)\.toHaveURL|url\(\)\s*\)/,
    hint: '补 `await expect(page).toHaveURL(/.../)`，或把标题收窄为只校验弹窗/按钮'
  },
  {
    key: 'write',
    label: '写操作',
    title: /(提交|创建|保存|删除|发布|审批通过|确认提交)/,
    assertion: /@write\b|method:\s*['"](?:POST|PUT|DELETE|PATCH)['"]|\.(?:post|put|delete|patch)\s*\(|request\.(?:post|put|delete|patch)/i,
    hint: '打 `@write` 标签并由写权限门控，或显式断言请求方法与响应'
  },
  {
    key: 'text',
    label: '文案/展示',
    title: /(提示|文案|说明|展示|显示|齐全|完整)/,
    assertion: /toHaveText|toContainText|toHaveValue|toContain\(|expectIntentDialog|toBeVisible|toHaveAttribute|\.poll\(/,
    hint: '补文本/可见性断言，或把标题收窄为实际校验的对象'
  },
  {
    key: 'count',
    label: '条数/列表',
    title: /(条数|数量|前\s*\d+\s*条|共\s*\d+|列表)/,
    assertion: /toHaveCount|shouldExactCount|shouldAtLeast|shouldEqual\(\s*await\s+.*\.count\(\)|\.count\(\)|\.length/,
    hint: '补 `toHaveCount` / `shouldExactCount` 一类数量断言'
  },
  {
    key: 'metrics',
    label: '占比/排序',
    title: /(占比|比例|排序|顺序|统计|分布)/,
    assertion: /toEqual|toStrictEqual|shouldMatch|shouldEqual|shouldBeCloseTo|sort\(|percent|%/,
    hint: '补数值/集合断言（占比、排序结果），不要只看「有返回」'
  }
]

const EXEMPT = /\/\/\s*@scope-ok:\s*\S+/

export function checkScope(scan) {
  const findings = []
  const checked = []
  for (const c of scan.cases.values()) {
    if (!c.implemented) continue
    checked.push(c.id)
    if (EXEMPT.test(c.body)) continue
    const hit = RULES.filter((r) => r.title.test(c.title))
    for (const rule of hit) {
      if (rule.assertion.test(c.body)) continue
      findings.push({
        id: c.id,
        title: c.title,
        file: path.relative(ROOT, c.file).replace(/\\/g, '/'),
        line: c.startLine,
        rule: rule.label,
        hint: rule.hint
      })
    }
  }
  return { findings, checked }
}

function main() {
  const argv = process.argv.slice(2)
  const strict = argv.includes('--strict')
  const list = argv.includes('--list')
  const json = argv.includes('--json')
  const scan = scanSpecs(path.join(ROOT, 'specs'), { catalogAssert: catalogAssertPredicate() })
  const { findings, checked } = checkScope(scan)

  if (json) {
    console.log(JSON.stringify({ checked, findings }, null, 2))
  } else {
    if (list) console.log(`已检查 ${checked.length} 条已实现用例：${checked.join(', ')}`)
    if (!findings.length) {
      console.log(`标题-断言一致性：${checked.length} 条已实现用例全部命中对应断言（advisory）`)
    } else {
      console.warn(`标题-断言一致性：${findings.length} 处标题承诺缺少对应断言（advisory）`)
      for (const f of findings) {
        console.warn(`  ! ${f.id} [${f.rule}] ${f.file}:${f.line}`)
        console.warn(`    ${f.title}`)
        console.warn(`    → ${f.hint}`)
      }
    }
  }
  return strict && findings.length ? 1 : 0
}

try {
  process.exit(main())
} catch (err) {
  console.error(`断言一致性检查失败：${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
