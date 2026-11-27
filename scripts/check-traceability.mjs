/**
 * 用例追溯检查：
 * 1) 登记表（docs/case-registry.json）内编号唯一；
 * 2) 每个编号都能在 specs 中找到对应 test/id；
 * 3) specs 里没有登记表之外的孤编号；
 * 4) 需求出处能在《需求正文-1.8.1.txt》里找到对应章节标题。
 *
 * 用法：node scripts/check-traceability.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REGISTRY = path.join(ROOT, 'docs', 'case-registry.json')
const REQ_DOC = path.join(ROOT, 'scripts', 'case-table', '需求正文-1.8.1.txt')
const SPECS = path.join(ROOT, 'specs')

const registry = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'))
const cases = registry.cases || []
const problems = []

// 1) 编号唯一
const ids = cases.map((c) => c.id)
const dup = ids.filter((id, i) => ids.indexOf(id) !== i)
if (dup.length) problems.push(`登记表编号重复：${[...new Set(dup)].join(', ')}`)

// 2) 需求章节存在
const reqText = fs.readFileSync(REQ_DOC, 'utf8')
const headings = new Set(
  reqText
    .split(/\r?\n/)
    .map((l) => (l.match(/^(\d+(?:\.\d+)*)\s+/) || [])[1])
    .filter(Boolean)
)
for (const c of cases) {
  if (c.requirement === '发版基线') continue
  const section = (c.requirement.match(/\d+(?:\.\d+)*/) || [])[0]
  if (!section) problems.push(`${c.id} 需求出处无章节号：${c.requirement}`)
  else if (!headings.has(section)) problems.push(`${c.id} 需求章节不存在：${section}`)
}

// 3) 脚本中的编号
const specIds = []
const files = fs.readdirSync(SPECS, { recursive: true }).filter((f) => f.endsWith('.spec.ts'))
for (const rel of files) {
  const src = fs.readFileSync(path.join(SPECS, rel), 'utf8')
  const title = [...src.matchAll(/test(?:\.(?:only|fail|skip|fixme))?\(\s*['"`]([A-Z]{2,4}-\d{2})/g)].map((m) => m[1])
  const table = [...src.matchAll(/id:\s*['"`]([A-Z]{2,4}-\d{2})['"`]/g)].map((m) => m[1])
  specIds.push(...title, ...table)
}
const specSet = new Set(specIds)
const regSet = new Set(ids)

const missingInSpec = ids.filter((id) => !specSet.has(id))
const extraInSpec = [...specSet].filter((id) => !regSet.has(id))
if (missingInSpec.length) problems.push(`登记表有、脚本无：${missingInSpec.join(', ')}`)
if (extraInSpec.length) problems.push(`脚本有、登记表无：${extraInSpec.join(', ')}`)

const dupSpec = specIds.filter((id, i) => specIds.indexOf(id) !== i)
if (dupSpec.length) problems.push(`脚本编号重复：${[...new Set(dupSpec)].join(', ')}`)

// 4) 统计口径
console.log(`登记表：${cases.length} 条 / 脚本：${specSet.size} 个编号 / 需求章节：${headings.size} 个`)
if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`)
  process.exit(1)
}
console.log('✓ 追溯检查通过')
