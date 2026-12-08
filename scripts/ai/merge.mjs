#!/usr/bin/env node
/**
 * ai:merge —— 把校验通过的草稿合并进测试用例表。
 *
 * 安全默认：**不写原表**。不带参数时只做 dry-run，打印将要新增的行；
 * 加 --commit 会生成一份副本（默认放在草稿批次目录），供人评审后再替换；
 * 只有同时给 --commit --in-place --yes 才会原子写回原表。
 *
 * 合并规则：
 *   1. 只接收 validated.jsonl（validate 的产物），合并前再校验一次，防止有人手改；
 *   2. 编号按模块现有最大号 +1 分配，不重排、不覆盖已有行；
 *   3. 需求编号/标题/指纹任一与表里重复的跳过，并写进报告；
 *   4. 需要新解释器（newOracle）的草稿默认不合并，除非 --allow-new-type。
 *
 * 用法：
 *   node scripts/ai/merge.mjs --file reports/case-drafts/<批次>/validated.jsonl
 *   node scripts/ai/merge.mjs --file ... --commit
 *   node scripts/ai/merge.mjs --file ... --commit --in-place --yes
 *   node scripts/ai/merge.mjs --file ... --out reports/case-drafts/x/merged.xlsx
 */
import fs from 'node:fs'
import path from 'node:path'
import { runPython } from '../lib/python.mjs'
import { normalizeCaseModel, projectCaseModel } from '../../src/domain/case-model.mjs'
import { readJsonl, validateDraft, loadIndex, currentCases, MODULES } from './lib.mjs'
import { tablePath } from '../lib/case-source.mjs'

const argv = process.argv.slice(2)
const argOf = (name, fallback = '') => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback
}
const file = String(argOf('file', '')).trim()
if (!file) {
  console.error('用法：node scripts/ai/merge.mjs --file <validated.jsonl> [--commit] [--in-place --yes]')
  process.exit(2)
}
const abs = path.isAbsolute(file) ? file : path.join(process.cwd(), file)
if (!fs.existsSync(abs)) {
  console.error(`找不到草稿文件：${file}`)
  process.exit(2)
}

const commit = argv.includes('--commit')
const inPlace = argv.includes('--in-place')
const allowNewType = argv.includes('--allow-new-type')
const yes = argv.includes('--yes')
if (inPlace && (!commit || !yes)) {
  console.error('--in-place 会改写人工签署的用例表。请显式加 --commit --yes 再执行。')
  process.exit(2)
}

const index = loadIndex()
const cases = currentCases()
const entries = readJsonl(abs)
const skipped = []
const accepted = []
const seenFingerprints = new Set(cases.map((c) => c.fingerprint).filter(Boolean))
const seenTitles = new Set(cases.map((c) => `${c.module}|${c.title}`))

for (const e of entries) {
  if (e.error) {
    skipped.push({ line: e.line, why: e.error })
    continue
  }
  const r = validateDraft(e.value, { index, cases, allowNewType })
  if (r.errors.length) {
    skipped.push({ line: e.line, why: r.errors[0] })
    continue
  }
  const d = r.normalized
  if (d.newOracle) {
    skipped.push({ line: e.line, why: `需要新增解释器 ${d.assert.type}，本次不合并` })
    continue
  }
  if (seenFingerprints.has(d.fingerprint) || seenTitles.has(`${d.module}|${d.title}`)) {
    skipped.push({ line: e.line, why: '同批或表内指纹/标题重复' })
    continue
  }
  seenFingerprints.add(d.fingerprint)
  seenTitles.add(`${d.module}|${d.title}`)
  accepted.push({ line: e.line, draft: d })
}

// 编号分配：按模块现有最大号 +1；同一批内按出现顺序递增
const nextSeq = new Map()
for (const c of cases) {
  const m = /^([A-Z]{2,10})-(\d{3})$/.exec(c.id)
  if (!m) continue
  nextSeq.set(m[1], Math.max(nextSeq.get(m[1]) || 0, Number(m[2])))
}
const rows = []
const report = []
for (const { line, draft } of accepted) {
  const seq = (nextSeq.get(draft.prefix) || 0) + 1
  nextSeq.set(draft.prefix, seq)
  const id = `${draft.prefix}-${String(seq).padStart(3, '0')}`
  const reqText = index.requirements.find((r) => r.id === draft.reqs[0])
  const summary = reqText ? String(reqText.text).slice(0, 60) : ''
  rows.push({
    ...projectCaseModel(normalizeCaseModel({ ...draft, id })),
    用例编号: id,
    所属模块: MODULES[draft.prefix].name,
    需求出处: draft.reqs.join('、'),
    需求摘要: summary,
    用例标题: draft.title,
    端层: draft.tier === 'api' ? '接口' : draft.tier === 'track' ? '埋点' : draft.tier === 'visual' ? '视觉' : '界面',
    优先级: draft.prio,
    参数组: '',
    前置条件: draft.preconditions.join('；'),
    测试步骤: draft.steps.map((s, i) => `${i + 1}. ${s.text}`).join('\n'),
    输入数据: draft.inputs.join('；'),
    预期结果: draft.expected.map((s, i) => `${i + 1}. ${s.text}`).join('\n'),
    断言定义: JSON.stringify(draft.assert),
    执行状态: '',
    执行结果: '',
    缺陷编号: '',
    备注: `AI草稿 ${path.basename(path.dirname(abs))}｜${draft.fingerprint}`
  })
  report.push({ id, line, title: draft.title, fingerprint: draft.fingerprint })
}

console.log('=== 合并草稿 ===')
console.log(`  源文件：${path.relative(process.cwd(), abs).replace(/\\/g, '/')}`)
console.log(`  通过校验 ${accepted.length} 条｜跳过 ${skipped.length} 条｜实际新增 ${rows.length} 行`)
for (const r of report.slice(0, 10)) console.log(`  + ${r.id}  ${r.title}  (${r.fingerprint})`)
if (report.length > 10) console.log(`  ……另有 ${report.length - 10} 条`)
for (const s of skipped.slice(0, 8)) console.log(`  - 第 ${s.line} 行跳过：${s.why}`)
if (skipped.length > 8) console.log(`  ……另有 ${skipped.length - 8} 条跳过`)

const outDir = path.dirname(abs)
const rowsFile = path.join(outDir, 'merge-rows.json')
fs.writeFileSync(rowsFile, JSON.stringify(rows, null, 2), 'utf8')

const md = []
md.push('# 草稿合并报告')
md.push('')
md.push(`- 源文件：\`${path.basename(abs)}\``)
md.push(`- 新增 ${rows.length} 行，跳过 ${skipped.length} 条`)
md.push('')
if (report.length) {
  md.push('| 编号 | 标题 | 指纹 |')
  md.push('|---|---|---|')
  for (const r of report) md.push(`| ${r.id} | ${r.title} | ${r.fingerprint} |`)
  md.push('')
}
if (skipped.length) {
  md.push('## 跳过')
  md.push('')
  for (const s of skipped) md.push(`- 第 ${s.line} 行：${s.why}`)
}
fs.writeFileSync(path.join(outDir, 'merge-report.md'), md.join('\n'), 'utf8')

if (!rows.length) {
  console.log('\n没有可合并的行。')
  process.exit(0)
}
if (!commit) {
  console.log(`\n（dry-run：未写表。加 --commit 生成副本；加 --in-place --yes 才写回原表）`)
  console.log(`  将要写入的行：${path.relative(process.cwd(), rowsFile).replace(/\\/g, '/')}`)
  process.exit(0)
}

// 目标表：--in-place → 运行时读取的那张；否则写一份副本，避免误改签署件
const sourceTable = tablePath('1.8.1')
let target = String(argOf('out', '')).trim()
if (!target) {
  target = inPlace ? sourceTable : path.join(outDir, `merged-${Date.now()}.xlsx`)
} else if (!path.isAbsolute(target)) {
  target = path.join(process.cwd(), target)
}
fs.mkdirSync(path.dirname(target), { recursive: true })

const code = runPython(path.join('scripts', 'ai', 'merge_xlsx.py'), ['--source', sourceTable, '--target', target, '--rows', rowsFile])
if (code !== 0) process.exit(code)
console.log(`\n已生成：${path.relative(process.cwd(), target).replace(/\\/g, '/')}`)
if (!inPlace) {
  console.log('  评审通过后替换原表，或重跑加 --in-place --yes。')
}
