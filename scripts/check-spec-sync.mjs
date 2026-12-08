/**
 * check-spec-sync —— 清单与 spec 是否一一对应。
 *
 * 背景：specs:gen 默认只补缺失文件、不覆盖已有实现。代价是「清单加了用例，
 * 但落在已有章节的文件里」时不会自动追加。这个检查专门抓这类静默缺口：
 *
 *   1) 清单里有、spec 里没有（漏写）
 *   2) spec 里有、清单里没有（遗留）
 *   3) 同一编号在 spec 里出现两次（复制粘贴）
 *   4) 标题与清单不一致（手改标题后清单没同步）
 *
 * 只看声明行，不执行任何测试。参数化用例在源码里是一个 for 循环，
 * 模板标题含 ${p.label}，这里按「编号 + 基础标题」比对，不展开实例。
 *
 * 用法：node scripts/check-spec-sync.mjs [--json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expandCatalog, PARAM_SEPARATOR } from './lib/catalog.mjs'
import { assertionRequiresWrite } from '../config/assert-contract.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SPECS = path.join(ROOT, 'specs')
const CASE_RE =
  /^\s*(?:apiTest|test)(?:\.(?:only|fail|skip|fixme))?\s*\(\s*([`'"])([\s\S]*?)\1/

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

/** 从声明行取「编号 + 基础标题」；参数化模板在 ｜${ 处截断 */
function parseDecl(line) {
  const m = CASE_RE.exec(line)
  if (!m) return null
  let title = m[2]
  const cut = title.indexOf(PARAM_SEPARATOR + '${')
  if (cut >= 0) title = title.slice(0, cut)
  const idm = /^([A-Z]{2,10}-\d{2,3})\s+/.exec(title)
  if (!idm) return null
  const id = idm[1]
  let base = title.slice(idm[0].length)
  base = base.replace(/\s+@\S+.*$/, '').trim()
  return { id, base, requiresWrite: /(?:^|\s)@write\b/.test(m[2]) }
}

const cases = expandCatalog()
const declarations = new Map()
const files = specFiles(SPECS)

for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const d = parseDecl(lines[i])
    if (!d) continue
    if (!declarations.has(d.id)) declarations.set(d.id, [])
    declarations.get(d.id).push({ ...d, at: `${rel}:${i + 1}` })
  }
}

const problems = []
const expected = new Set(cases.map((c) => c.id))

for (const c of cases) {
  const hits = declarations.get(c.id) || []
  if (!hits.length) {
    problems.push(`${c.id} 清单有、spec 没有（应写入 ${c.prefix.toLowerCase()} 目录）`)
    continue
  }
  if (hits.length > 1) {
    problems.push(`${c.id} 在 spec 里出现 ${hits.length} 次：${hits.map((h) => h.at).join('、')}`)
  }
  const hit = hits[0]
  const needsWrite = assertionRequiresWrite(c.assert) || Boolean(c.params?.some((p) => assertionRequiresWrite(p.assert)))
  if (hit.requiresWrite !== needsWrite) {
    problems.push(`${c.id} 的 @write 标签与实际写操作不一致，无法正确划分执行批次`)
  }
  if (hit.base !== c.title.trim()) {
    problems.push(`${c.id} 标题不一致：\n    spec: ${hit.base}\n    清单: ${c.title.trim()}`)
  }
}

for (const [id, hits] of declarations) {
  if (!expected.has(id)) problems.push(`${id} 在 spec 里有、清单里没有（遗留）：${hits[0].at}`)
}

const result = { cases: cases.length, files: files.length, declarations: declarations.size, problems }

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else if (!problems.length) {
  console.log(`✓ check-spec-sync：${cases.length} 条用例 / ${files.length} 个 spec 一一对应`)
} else {
  console.error(`✗ check-spec-sync：${problems.length} 处不一致`)
  for (const p of problems) console.error(`  ${p}`)
}

process.exit(problems.length ? 1 : 0)
