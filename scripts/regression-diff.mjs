/**
 * 两个批次的结果逐条对照，输出 Markdown。
 *
 * 为什么单独成脚本：V0（1.8.0 本地基线）与 V1（8861）跑的不是同一套集合，
 * 靠人眼看两份报告对不齐；判定矩阵（V0 绿/V1 红才是回归）必须由机器逐条算。
 *
 * 用法：
 *   node scripts/regression-diff.mjs --base reports/runs/20261201-021639/results.json \
 *     --target reports/runs/20261130-094003/results.json \
 *     --label "1.8.0 需求用例 @r180ui" --out docs/diff-r180ui-v0-v1.md
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { idOf, compareCaseId } from './lib/case-id.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : fallback
}

/** 一个批次 → Map<caseId, { title, state, message }> */
function collect(file) {
  const json = JSON.parse(fs.readFileSync(path.resolve(ROOT, file), 'utf8'))
  const out = new Map()

  const walk = (suites) => {
    for (const suite of suites || []) {
      for (const spec of suite.specs || []) {
        const id = idOf(spec.title || '')
        const test = (spec.tests || [])[0] || {}
        // 注意：Playwright JSON 里 test.status 表示「是否与预期一致」，普通通过的用例也是
        // 'expected'。真正的执行结果要看最后一条 result.status，两者结合才能区分
        // 「test.fail 命中」与「意外失败」。
        const result = (test.results || []).slice(-1)[0] || {}
        const rStatus = result.status || 'unknown'
        const state =
          rStatus === 'passed'
            ? 'pass'
            : rStatus === 'skipped'
              ? 'skip'
              : rStatus === 'failed' || rStatus === 'timedOut' || rStatus === 'interrupted'
                ? test.status === 'expected'
                  ? 'known-fail'
                  : 'fail'
                : 'fail'
        const message = String(result.error?.message || '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)[0] || ''
        out.set(id || spec.title, { title: spec.title, state, message: message.slice(0, 140) })
      }
      walk(suite.suites)
    }
  }
  walk(json.suites)
  return out
}

const baseFile = arg('base')
const targetFile = arg('target')
const label = arg('label', '批次对照')
const outFile = arg('out', 'docs/diff.md')
const baseName = arg('base-name', 'V0（1.8.0 本地）')
const targetName = arg('target-name', 'V1（8861）')

if (!baseFile || !targetFile) {
  console.error('用法: --base <v0 results.json> --target <v1 results.json> [--label] [--out]')
  process.exit(1)
}

const base = collect(baseFile)
const target = collect(targetFile)

const LABEL = {
  pass: '通过',
  fail: '失败',
  'known-fail': '已知失败',
  skip: '跳过'
}

/** 判定：V0 绿 + V1 红 才是回归；其余按方向说明 */
function verdict(b, t, override) {
  if (!b || !t) return '仅一侧执行'
  if (b.state === 'skip' || t.state === 'skip') return '未判（有跳过）'
  // 归因优先：环境缺失、1.8.1 新增能力、期望随版本演进，都不能按「绿/红」直接下结论
  if (override === 'undecidable') return '环境不可判（V0 缺依赖，不计回归）'
  if (override === 'new-cap') return '1.8.1 新增能力（V0 无此项）'
  if (override === 'expect-drift') return '期望随版本演进（判据不适用）'
  const bOk = b.state === 'pass'
  const tOk = t.state === 'pass'
  if (bOk && tOk) return '一致通过'
  if (bOk && !tOk) return '**回归**（V0 绿 → V1 红）'
  if (!bOk && tOk) return 'V1 已修复/改进（V0 红 → V1 绿）'
  return '一致失败（既有缺口，非本版引入）'
}

const overridesFile = arg('overrides')
const overrideMap = new Map()
if (overridesFile) {
  const ov = JSON.parse(fs.readFileSync(path.resolve(ROOT, overridesFile), 'utf8'))
  for (const kind of ['undecidable', 'new-cap', 'expect-drift']) {
    for (const id of ov[kind] || []) overrideMap.set(id, kind)
  }
}

const ids = [...new Set([...base.keys(), ...target.keys()])].sort(compareCaseId)

const counts = {}
const rows = ids.map((id) => {
  const b = base.get(id)
  const t = target.get(id)
  const v = verdict(b, t, overrideMap.get(id))
  counts[v] = (counts[v] || 0) + 1
  return `| ${id} | ${b ? LABEL[b.state] : '—'} | ${t ? LABEL[t.state] : '—'} | ${v} |`
})

const regression = ids.filter((id) => verdict(base.get(id), target.get(id), overrideMap.get(id)).startsWith('**回归**'))

const md = [
  `# ${label} · V0 与 V1 逐条对照`,
  '',
  `- 基线（${baseName}）：\`${baseFile}\`，${base.size} 条`,
  `- 对照（${targetName}）：\`${targetFile}\`，${target.size} 条`,
  '',
  '## 判定口径',
  '',
  '- **回归**：V0 通过、V1 未通过——这是唯一需要按缺陷推进的组合；',
  '- V1 已修复/改进：V0 未通过、V1 通过——1.8.1 修好了 1.8.0 的问题，不算回归；',
  '- 一致失败：两版都失败——既有缺口，需产品裁决而非回归单；',
  '- 有跳过：任一版本跳过即不判。',
  '',
  '## 结论',
  '',
  regression.length
    ? `**回归 ${regression.length} 条**：${regression.join('、')}`
    : '**未发现「V0 通过 → V1 未通过」的回归项。**',
  '',
  '| 判定 | 条数 |',
  '|---|---|',
  ...Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `| ${k} | ${v} |`),
  '',
  '## 明细',
  '',
  `| 用例 | ${baseName} | ${targetName} | 判定 |`,
  '|---|---|---|---|',
  ...rows,
  '',
  '## 失败原因（便于定为环境还是产品）',
  '',
  '| 用例 | 版本 | 报错首行 |',
  '|---|---|---|',
  ...ids.flatMap((id) => {
    const r = []
    const b = base.get(id)
    const t = target.get(id)
    if (b && (b.state === 'fail' || b.state === 'known-fail')) r.push(`| ${id} | V0 | ${b.message} |`)
    if (t && (t.state === 'fail' || t.state === 'known-fail')) r.push(`| ${id} | V1 | ${t.message} |`)
    return r
  }),
  ''
].join('\n')

fs.mkdirSync(path.dirname(path.resolve(ROOT, outFile)), { recursive: true })
fs.writeFileSync(path.resolve(ROOT, outFile), md, 'utf8')
console.log(`[diff] ${label}: ${ids.length} 条，回归 ${regression.length} 条 → ${outFile}`)
