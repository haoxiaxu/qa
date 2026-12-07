/**
 * AI 证据包：把一次批次的 results / manifest / gate / 附件整理成一份可读 Markdown，
 * 供外部 AI 做失败归因、补断言、写缺陷描述。
 *
 * 本脚本只读批次产物，不重新跑测试、不调用模型。
 *
 * 用法：
 *   node scripts/ai-evidence.mjs                     # 最新批次，写到该批次目录
 *   node scripts/ai-evidence.mjs --run 20261207-014958
 *   node scripts/ai-evidence.mjs --run <id> --stdout
 *   node scripts/ai-evidence.mjs --run <id> --out reports/ai/evidence-<id>.md
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanSpecs } from './lib/implemented.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RUNS = path.join(ROOT, 'reports', 'runs')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--run') out.run = argv[++i]
    else if (k.startsWith('--run=')) out.run = k.slice('--run='.length)
    else if (k === '--out') out.out = argv[++i]
    else if (k.startsWith('--out=')) out.out = k.slice('--out='.length)
    else if (k === '--stdout') out.stdout = true
    else if (k === '--help' || k === '-h') out.help = true
    else throw new Error(`未知参数：${k}`)
  }
  return out
}

function latestRun() {
  if (!fs.existsSync(RUNS)) return ''
  return (
    fs
      .readdirSync(RUNS, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d{8}-\d{6}$/.test(d.name))
      .map((d) => d.name)
      .sort()
      .reverse()[0] || ''
  )
}

function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function stripAnsi(s) {
  return String(s || '').replace(/\u001b\[[0-9;]*m/g, '')
}

function flatResults(report) {
  const rows = []
  const walk = (suites) => {
    for (const s of suites || []) {
      for (const spec of s.specs || []) {
        const test = (spec.tests || [])[0]
        const runs = test?.results || []
        const last = runs[runs.length - 1]
        const id = /\b([A-Z]{2,10}-\d{2,3})\b/.exec(spec.title || '')?.[1] || ''
        rows.push({
          id,
          title: spec.title || '',
          status: last?.status || 'unknown',
          duration: last?.duration || 0,
          error: stripAnsi(last?.errors?.[0]?.message || ''),
          attachments: (last?.attachments || []).map((a) => ({ name: a.name, path: a.path || '' }))
        })
      }
      walk(s.suites)
    }
  }
  walk(report?.suites)
  return rows
}

function skipReasonOf(body = '') {
  const blocked = /blocked\.\w+\(\s*(['"])([\s\S]*?)\1/.exec(body)
  if (blocked) return blocked[2].trim()
  const skip = /test\.(?:skip|fixme)\(\s*true\s*,\s*(['"])([\s\S]*?)\1/.exec(body)
  return skip ? skip[2].trim() : ''
}

function build(runId) {
  const dir = path.join(RUNS, runId)
  if (!fs.existsSync(dir)) throw new Error(`批次目录不存在：${path.relative(ROOT, dir)}`)
  const results = readJson(path.join(dir, 'results.json'))
  if (!results) throw new Error(`${runId} 缺少 results.json`)
  const manifest = readJson(path.join(dir, 'manifest.json'), {})
  const gate = readJson(path.join(dir, 'gate.json'))
  const review = readJson(path.join(dir, 'review.json'))

  const rows = flatResults(results)
  const specs = scanSpecs(path.join(ROOT, 'specs'))
  const bodies = new Map([...specs.cases.values()].map((c) => [c.id, c.body]))

  const failed = rows.filter((r) => r.status === 'failed' || r.status === 'timedOut' || r.status === 'interrupted')
  const skipped = rows.filter((r) => r.status === 'skipped')
  const passed = rows.filter((r) => r.status === 'passed')

  const lines = []
  lines.push(`# 批次证据 · ${runId}`)
  lines.push('')
  lines.push(`- 版本：${manifest.version || '-'}`)
  lines.push(`- 环境：${manifest.baseUrl || '-'}`)
  lines.push(`- 提交：${manifest.gitCommit || '-'}`)
  lines.push(`- 时间：${manifest.startedAt || '-'} → ${manifest.finishedAt || '-'}`)
  lines.push(
    `- 统计：发现 ${manifest.discovered ?? rows.length}｜通过 ${passed.length}｜失败 ${failed.length}｜跳过 ${skipped.length}`
  )
  lines.push('')

  lines.push(`## 失败（${failed.length}）`)
  lines.push('')
  if (!failed.length) lines.push('无。')
  for (const r of failed) {
    lines.push(`### ${r.id || '(无编号)'} ${r.title}`)
    lines.push('')
    lines.push(`- 耗时：${r.duration}ms`)
    lines.push(`- 错误：${r.error ? r.error.split(/\r?\n/).slice(0, 12).join(' / ').slice(0, 1200) : '（无错误文本）'}`)
    const att = r.attachments.filter((a) => a.path)
    if (att.length) lines.push(`- 附件：${att.map((a) => `\`${path.relative(ROOT, a.path).replace(/\\/g, '/')}\``).join('、')}`)
    lines.push('')
  }

  lines.push(`## 跳过（${skipped.length}）`)
  lines.push('')
  if (!skipped.length) lines.push('无。')
  for (const r of skipped) {
    const reason = skipReasonOf(bodies.get(r.id) || '')
    lines.push(`- ${r.id || '(无编号)'} ${r.title}${reason ? ` — ${reason}` : ''}`)
  }
  lines.push('')

  lines.push('## 门禁与审批')
  lines.push('')
  if (!gate) lines.push('- 本批次未生成 gate.json')
  else {
    lines.push(`- 结论：${gate.blocked ? 'BLOCK' : 'PASS'}（${gate.at || '-'}）`)
    for (const b of gate.blocks || []) lines.push(`- 阻断：${b}`)
    for (const w of gate.warns || []) lines.push(`- 提示：${w}`)
  }
  if (review) lines.push(`- 审批：${review.decision || review.action || JSON.stringify(review).slice(0, 200)}`)
  lines.push('')

  lines.push('## 建议的下一步')
  lines.push('')
  lines.push('1. 失败项：先看附件 trace，再按 `docs/ai-workflow.md` 的归因表分类（产品/断言/环境/数据）。')
  lines.push('2. 断言问题：用 `npm run check:scope` 看标题承诺是否大于断言范围。')
  lines.push('3. 新增已知问题：`docs/known-failures-<版本>.json` 必须写可命中的 `match`，否则发布门禁阻断。')
  lines.push('4. 重跑：`npm run qa -- --grep "<ID>"`，结果会自动回写 results 与用例表。')
  lines.push('')

  return { markdown: lines.join('\n'), stats: { failed: failed.length, skipped: skipped.length, passed: passed.length } }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('用法: node scripts/ai-evidence.mjs [--run <批次>] [--out <file.md>] [--stdout]')
    return 0
  }
  const runId = args.run || latestRun()
  if (!runId) throw new Error('reports/runs 下没有批次')
  const built = build(runId)
  if (args.stdout) {
    console.log(built.markdown)
    return 0
  }
  const out = path.resolve(ROOT, args.out || path.join('reports', 'runs', runId, 'ai-evidence.md'))
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, built.markdown, 'utf8')
  console.log(
    `已写入 ${path.relative(ROOT, out)}（失败 ${built.stats.failed} / 跳过 ${built.stats.skipped} / 通过 ${built.stats.passed}）`
  )
  return 0
}

try {
  process.exit(main())
} catch (err) {
  console.error(`AI 证据包生成失败：${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
