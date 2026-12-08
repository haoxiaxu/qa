#!/usr/bin/env node
/**
 * results:diff —— 两批结果的差异与抖动识别。
 *
 * 只看 `docs/results-<版本>.json` 这一份口径（sync-registry 已经归并过参数化实例），
 * 不再解析 Playwright 原始报告，避免「两套归并规则各算各的」。
 *
 * 输出四类：
 *   新增红（regressed）：上一批不是 FAIL，这一批是 FAIL —— 优先看这个；
 *   修复（fixed）：上一批 FAIL，这一批 PASS；
 *   抖动（flaky）：本批 flaky=true（Playwright 重跑后才通过），不计入通过率；
 *   消失（missing）：上一批有、这一批没有结果（多半是用例被删或没跑到）。
 *
 * 用法：
 *   node scripts/results-diff.mjs --a reports/results-history/20261206-2201.json --b docs/results-1.8.1.json
 *   node scripts/results-diff.mjs --a ... --b ... --out reports/diff.md
 *   node scripts/results-diff.mjs --a ... --b ... --fail-on-regression
 */
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const argOf = (name, fallback = '') => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback
}
const aFile = argOf('a')
const bFile = argOf('b')
if (!aFile || !bFile) {
  console.error('用法：node scripts/results-diff.mjs --a <旧结果.json> --b <新结果.json> [--out diff.md] [--fail-on-regression]')
  process.exit(2)
}

const load = (f) => {
  const abs = path.isAbsolute(f) ? f : path.join(process.cwd(), f)
  if (!fs.existsSync(abs)) {
    console.error(`找不到结果文件：${f}`)
    process.exit(2)
  }
  const doc = JSON.parse(fs.readFileSync(abs, 'utf8'))
  return { doc, cases: doc.cases || {} }
}

const A = load(aFile)
const B = load(bFile)

const ids = new Set([...Object.keys(A.cases), ...Object.keys(B.cases)])
const regressed = []
const fixed = []
const flaky = []
const missing = []
const newCases = []

for (const id of [...ids].sort()) {
  const a = A.cases[id]
  const b = B.cases[id]
  if (!a) {
    newCases.push({ id, result: b.result })
    continue
  }
  if (!b) {
    missing.push({ id, was: a.result })
    continue
  }
  if (b.flaky) flaky.push({ id, result: b.result, runId: b.runId })
  if (a.result !== 'FAIL' && b.result === 'FAIL') regressed.push({ id, from: a.result, to: b.result, error: b.error || '' })
  if (a.result === 'FAIL' && b.result === 'PASS') fixed.push({ id, from: a.result, to: b.result })
}

const lines = []
lines.push('# 结果差异')
lines.push('')
lines.push(`旧：\`${path.basename(aFile)}\`（${Object.keys(A.cases).length} 条）　新：\`${path.basename(bFile)}\`（${Object.keys(B.cases).length} 条）`)
lines.push('')
lines.push(`新增红 ${regressed.length}｜修复 ${fixed.length}｜抖动 ${flaky.length}｜消失 ${missing.length}｜新增用例 ${newCases.length}`)
lines.push('')
if (regressed.length) {
  lines.push('## 新增红')
  lines.push('')
  lines.push('| 用例 | 上批 | 本批 | 失败首行 |')
  lines.push('|---|---|---|---|')
  for (const r of regressed) lines.push(`| ${r.id} | ${r.from} | FAIL | ${String(r.error).replace(/\|/g, '\\|').slice(0, 120)} |`)
  lines.push('')
}
if (flaky.length) {
  lines.push('## 抖动（重跑后才通过，不计入通过率）')
  lines.push('')
  for (const r of flaky) lines.push(`- ${r.id}（批次 ${r.runId || '—'}）`)
  lines.push('')
}
if (fixed.length) {
  lines.push('## 修复')
  lines.push('')
  for (const r of fixed) lines.push(`- ${r.id}`)
  lines.push('')
}
if (missing.length) {
  lines.push('## 消失')
  lines.push('')
  for (const r of missing) lines.push(`- ${r.id}（上批 ${r.was}）`)
  lines.push('')
}
if (newCases.length) {
  lines.push('## 新增用例')
  lines.push('')
  for (const r of newCases) lines.push(`- ${r.id}（${r.result}）`)
  lines.push('')
}

const out = argOf('out')
if (out) {
  const abs = path.isAbsolute(out) ? out : path.join(process.cwd(), out)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, lines.join('\n'), 'utf8')
  console.log(`已写入 ${path.relative(process.cwd(), abs).replace(/\\/g, '/')}`)
}

console.log('=== 结果差异 ===')
console.log(`  新增红 ${regressed.length}｜修复 ${fixed.length}｜抖动 ${flaky.length}｜消失 ${missing.length}｜新增用例 ${newCases.length}`)
for (const r of regressed.slice(0, 10)) console.log(`  ✗ ${r.id}：${r.from} → FAIL`)
if (regressed.length > 10) console.log(`  ……另有 ${regressed.length - 10} 条`)
if (flaky.length) console.log(`  ⚠ 抖动：${flaky.slice(0, 8).map((r) => r.id).join('、')}${flaky.length > 8 ? '…' : ''}`)

process.exit(argv.includes('--fail-on-regression') && regressed.length ? 1 : 0)