#!/usr/bin/env node
/**
 * ai:validate —— 校验 AI 产出的用例草稿。
 *
 * 这是草稿进表前的唯一闸门：格式、需求编号、断言类型、数据耦合、指纹去重
 * 全部按 scripts/ai/lib.mjs 的一份口径判定。校验通过的写进 validated.jsonl，
 * 有问题的逐条列进 issues.md（带行号与修法），不静默丢弃。
 *
 * 用法：
 *   node scripts/ai/validate.mjs --file reports/case-drafts/20261207-101500/draft.jsonl
 *   node scripts/ai/validate.mjs --file draft.jsonl --json
 *   node scripts/ai/validate.mjs --file draft.jsonl --allow-new-type
 *
 * 退出码：0 = 全部通过（warnings 不算失败）；1 = 有 error 或文件读不了。
 */
import fs from 'node:fs'
import path from 'node:path'
import { readJsonl, validateDraft, loadIndex, currentCases } from './lib.mjs'

const argv = process.argv.slice(2)
const argOf = (name, fallback = '') => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback
}
const file = String(argOf('file', '')).trim()
if (!file) {
  console.error('用法：node scripts/ai/validate.mjs --file <draft.jsonl> [--json] [--allow-new-type]')
  process.exit(2)
}
const abs = path.isAbsolute(file) ? file : path.join(process.cwd(), file)
if (!fs.existsSync(abs)) {
  console.error(`找不到草稿文件：${file}`)
  process.exit(2)
}

const allowNewType = argv.includes('--allow-new-type')
const index = loadIndex()
const cases = currentCases()
const entries = readJsonl(abs)

const rows = []
const seenFp = new Map()
for (const e of entries) {
  if (e.error) {
    rows.push({ line: e.line, ok: false, errors: [e.error], warnings: [], draft: null })
    continue
  }
  const r = validateDraft(e.value, { index, cases, allowNewType })
  // 文件内指纹去重：同批生成两条一模一样的用例，是模型「换措辞重复」的典型表现
  const fp = e.value && e.value.fingerprint
  if (fp) {
    if (seenFp.has(fp)) r.errors.push(`第 ${e.line} 行与第 ${seenFp.get(fp)} 行指纹重复（${fp}）`)
    else seenFp.set(fp, e.line)
  }
  rows.push({ line: e.line, ok: !r.errors.length, errors: r.errors, warnings: r.warnings, draft: r.normalized || null })
}

const ok = rows.filter((r) => r.ok)
const bad = rows.filter((r) => !r.ok)
const dir = path.dirname(abs)
const validFile = path.join(dir, 'validated.jsonl')
fs.writeFileSync(validFile, ok.map((r) => JSON.stringify(r.draft)).join('\n') + (ok.length ? '\n' : ''), 'utf8')

const issueLines = []
issueLines.push('# 草稿校验问题')
issueLines.push('')
issueLines.push(`文件：\`${path.basename(abs)}\`｜共 ${rows.length} 条｜通过 ${ok.length}｜未通过 ${bad.length}`)
issueLines.push('')
if (!bad.length) {
  issueLines.push('没有 error。')
} else {
  for (const r of bad) {
    issueLines.push(`## 第 ${r.line} 行${r.draft ? `｜${r.draft.title}` : ''}`)
    issueLines.push('')
    for (const e of r.errors) issueLines.push(`- ${e}`)
    issueLines.push('')
  }
}
const warnRows = rows.filter((r) => r.ok && r.warnings.length)
if (warnRows.length) {
  issueLines.push('## 警告（不阻断合并，但需要人看一眼）')
  issueLines.push('')
  for (const r of warnRows) {
    for (const w of r.warnings) issueLines.push(`- 第 ${r.line} 行：${w}`)
  }
  issueLines.push('')
}
const issuesFile = path.join(dir, 'issues.md')
fs.writeFileSync(issuesFile, issueLines.join('\n'), 'utf8')

if (argv.includes('--json')) {
  console.log(JSON.stringify({ total: rows.length, ok: ok.length, bad: bad.length, validFile, issuesFile }, null, 2))
} else {
  console.log(`=== 草稿校验 ===`)
  console.log(`  共 ${rows.length} 条｜通过 ${ok.length}｜未通过 ${bad.length}`)
  for (const r of bad.slice(0, 10)) console.log(`  ✗ 第 ${r.line} 行：${r.errors[0]}`)
  if (bad.length > 10) console.log(`  ……另有 ${bad.length - 10} 条，见 ${path.relative(process.cwd(), issuesFile)}`)
  const warns = warnRows.reduce((n, r) => n + r.warnings.length, 0)
  if (warns) console.log(`  ⚠ 警告 ${warns} 条（不阻断）`)
  console.log(`  通过项：${path.relative(process.cwd(), validFile)}`)
  console.log(`  问题项：${path.relative(process.cwd(), issuesFile)}`)
  if (ok.length) console.log('  下一步：npm run ai:merge -- --file ' + path.relative(process.cwd(), validFile))
}
process.exit(bad.length ? 1 : 0)