#!/usr/bin/env node
/**
 * 离线评测入口：Golden Dataset × 候选输出 → 指标 + 硬阻断 + Baseline 对比 + 报告。
 *
 * 边界（对应任务书第五、七、八节）：
 *   - 只读 eval/ 下的数据，不写正式执行台账、不改 reports/workflows、不连被测环境；
 *   - 不调用任何模型：候选输出是**记录态**（真实运行跑完后落盘的 rules/plan/...）；
 *     要跑真实模型请人工触发并把新产出放进 outputs/<runId>/；
 *   - 结果可重复：同一份数据 + 同一套公式，任何机器跑出的数字必须一致（无时间戳参与计算）。
 *
 * 用法：
 *   npm run qa:eval                          # 跑默认数据集，自动与 Baseline 比较
 *   npm run qa:eval -- --sample S01,S03      # 只跑指定样本
 *   npm run qa:eval -- --run recorded-v2     # 换一份候选输出
 *   npm run qa:eval -- --no-baseline         # 只看本次指标
 *   npm run qa:eval -- --update-baseline --approved-by 张三   # 人工重建基准（必须署名）
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { loadSample, normalizeOutput, readJson, datasetRoot } from './normalize.mjs'
import { METRIC_DEFS, METRICS_VERSION, measureSample, aggregate, scoreGroups } from './metrics.mjs'
import { actionCatalog } from '../../scripts/workflow/model.mjs'
import { promptVersionRecord, promptVersionKey } from '../../scripts/workflow/prompt-versions.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const TOLERANCE = 0.005

function parseArgs(argv) {
  const out = { dataset: 'golden-v1', run: '', samples: [], baseline: 'eval/baselines/approved-v1.json', useBaseline: true, format: 'both', out: 'eval/reports' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dataset') out.dataset = argv[++i]
    else if (arg.startsWith('--dataset=')) out.dataset = arg.slice(10)
    else if (arg === '--run') out.run = argv[++i]
    else if (arg.startsWith('--run=')) out.run = arg.slice(6)
    else if (arg === '--sample' || arg === '--samples') out.samples = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean)
    else if (arg.startsWith('--sample=')) out.samples = arg.slice(9).split(',').map((s) => s.trim()).filter(Boolean)
    else if (arg === '--baseline') out.baseline = argv[++i]
    else if (arg === '--no-baseline') out.useBaseline = false
    else if (arg === '--update-baseline') out.update = true
    else if (arg === '--approved-by') out.approvedBy = argv[++i]
    else if (arg === '--format') out.format = argv[++i]
    else if (arg === '--out') out.out = argv[++i]
    else if (arg === '--help' || arg === '-h') out.help = true
    else throw new Error(`未知参数：${arg}`)
  }
  if (!['both', 'json', 'md'].includes(out.format)) throw new Error('--format 只支持 both / json / md')
  return out
}

/** 数据集指纹：文件集合 + 内容哈希。同指纹才能证明「两次评测用的是同一份题」。 */
function datasetHash(base) {
  const files = []
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name)
      const stat = fs.statSync(full)
      if (stat.isDirectory()) walk(full)
      else if (name.endsWith('.json')) files.push([path.relative(base, full).replaceAll('\\', '/'), fs.readFileSync(full)])
    }
  }
  walk(base)
  return createHash('sha256').update(files.map(([name, buffer]) => `${name}:${createHash('sha256').update(buffer).digest('hex')}`).join('\n')).digest('hex')
}

const fmt = (value, kind = 'rate') => (value === null || value === undefined ? '—'
  : kind === 'count' ? String(value) : (value * 100).toFixed(1) + '%')

/** 与 Baseline 比较：口径不一致直接拒绝，指标退化逐条列出。 */
function compareBaseline(current, baseline) {
  const rows = []
  const problems = []
  if (!baseline) return { rows, problems }
  if (baseline.metricsVersion !== METRICS_VERSION) {
    problems.push(`评测口径版本不一致：基准 ${baseline.metricsVersion || '(空)'}，当前 ${METRICS_VERSION}；请人工确认后重建 Baseline，禁止直接比较`)
    return { rows, problems }
  }
  if (baseline.datasetVersion && current.datasetVersion && baseline.datasetVersion !== current.datasetVersion) {
    problems.push(`数据集版本不一致：基准 ${baseline.datasetVersion}，当前 ${current.datasetVersion}`)
    return { rows, problems }
  }
  for (const [key, def] of Object.entries(METRIC_DEFS)) {
    const before = baseline.metrics?.[key]
    const after = current.metrics?.[key]
    if (typeof before !== 'number' || typeof after !== 'number') continue
    const delta = after - before
    const regressed = def.direction === 'higher' ? delta < -TOLERANCE : delta > TOLERANCE
    rows.push({ key, label: def.label, group: def.group, direction: def.direction, kind: def.kind, before, after, delta, regressed })
  }
  return { rows, problems }
}

function markdownReport(report) {
  const lines = [`# Golden Dataset 评测报告：${report.datasetVersion} / ${report.runId}`, '',
    `- 评测时间：${report.evaluatedAt}`,
    `- Prompt 版本：${Object.entries(report.promptVersions).map(([k, v]) => `${k}@${v}`).join('、')}（${report.promptVersionKey}）`,
    `- 模型：${report.provider} / ${report.model}`,
    `- 数据集指纹：\`${report.inputHash.slice(0, 16)}…\`（${report.samples.length} 个样本）`,
    `- 指标口径版本：${report.metricsVersion}`,
    `- 结构分 / 语义分：**${fmt(report.scores.structure)}** / **${fmt(report.scores.semantic)}**（分开统计，不合成总分）`,
    `- 硬阻断：${report.gates.length ? `**${report.gates.length} 项未通过**` : '无'}${report.baselineProblems.length ? `；Baseline 对比：${report.baselineProblems.join('；')}` : ''}`, '']

  if (report.gates.length) {
    lines.push('## 硬阻断', '')
    for (const gate of report.gates) lines.push(`- \`${gate.id}\` ${gate.detail}${gate.sampleId ? `（样本 ${gate.sampleId}）` : ''}`)
    lines.push('')
  }

  lines.push('## 指标', '', '| 分组 | 指标 | 本次 | 基准 | 变化 | 判定 |', '|---|---|---|---|---|---|')
  const baselineOf = new Map(report.baseline.rows.map((row) => [row.key, row]))
  for (const [key, def] of Object.entries(METRIC_DEFS)) {
    const value = report.metrics[key]
    const row = baselineOf.get(key)
    const delta = row ? (def.kind === 'count' ? `${row.delta > 0 ? '+' : ''}${row.delta}` : `${row.delta > 0 ? '+' : ''}${(row.delta * 100).toFixed(1)}pp`) : '—'
    lines.push(`| ${def.group} | ${def.label} | ${fmt(value, def.kind)} | ${row ? fmt(row.before, def.kind) : '—'} | ${delta} | ${row ? (row.regressed ? '退化' : '持平/提升') : '—'} |`)
  }
  lines.push('')

  if (report.failures.length) {
    lines.push('## 具体失败样本', '', '| 样本 | 问题 |', '|---|---|')
    for (const item of report.failures) lines.push(`| ${item.sampleId} | ${String(item.failure).replace(/\|/g, '/')} |`)
    lines.push('')
  }

  lines.push('## 样本明细', '', '| 样本 | 规则 P/R/F1 | 追溯完整率 | 结构合法率 | 规则结论 |', '|---|---|---|---|---|')
  for (const item of report.samples) {
    const verdicts = item.details?.trace?.verdicts || []
    const tally = verdicts.reduce((acc, row) => ({ ...acc, [row.verdict]: (acc[row.verdict] || 0) + 1 }), {})
    lines.push(`| ${item.sampleId} | ${fmt(item.metrics.rulePrecision)} / ${fmt(item.metrics.ruleRecall)} / ${fmt(item.metrics.ruleF1)} | ${fmt(item.metrics.traceCompleteness)} | ${fmt(item.metrics.schemaValidRate)} | ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(' / ') || '—'} |`)
  }
  lines.push('')
  return lines.join('\n')
}

async function main() {
  let args
  try { args = parseArgs(process.argv.slice(2)) } catch (error) { console.error(`参数错误：${error.message}`); return 2 }
  if (args.help) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]); return 0 }

  const base = datasetRoot(ROOT, args.dataset)
  const dataset = readJson(path.join(base, 'dataset.json'))
  const runId = args.run || dataset.defaultRun
  if (!runId) throw new Error('dataset.json 没有 defaultRun，请用 --run 指定候选输出')
  const sampleIds = args.samples.length ? args.samples : dataset.samples.map((sample) => sample.id)
  const unknown = sampleIds.filter((id) => !dataset.samples.some((sample) => sample.id === id))
  if (unknown.length) throw new Error(`数据集里没有这些样本：${unknown.join('、')}`)

  // 动作/元素契约来自源码，和正式生成链路同一份，不在评测里另抄一份。
  const catalog = actionCatalog(ROOT)
  const results = []
  for (const sampleId of sampleIds) {
    const loaded = loadSample({ root: ROOT, datasetVersion: args.dataset, sampleId, runId })
    const candidate = normalizeOutput(loaded.output)
    const measured = measureSample({ sampleId, document: loaded.document, index: loaded.index, gold: loaded.gold,
      candidate, output: loaded.output, catalog })
    results.push({ ...measured, missing: loaded.missing })
  }

  const metrics = aggregate(results)
  const gates = results.flatMap((item) => item.gates.map((gate) => ({ ...gate, sampleId: item.sampleId })))
  const failures = results.flatMap((item) => item.failures.map((failure) => ({ sampleId: item.sampleId, failure })))
  const report = {
    schemaVersion: 1,
    datasetVersion: dataset.datasetVersion || args.dataset,
    runId,
    evaluatedAt: new Date().toISOString(),
    promptVersions: promptVersionRecord(),
    promptVersionKey: promptVersionKey(),
    provider: dataset.provider || 'unknown',
    model: dataset.model || 'unknown',
    inputHash: datasetHash(base),
    metricsVersion: METRICS_VERSION,
    metrics,
    scores: scoreGroups(metrics),
    gates,
    failures,
    samples: results.map((item) => ({ sampleId: item.sampleId, metrics: item.metrics, details: item.details, gates: item.gates, failures: item.failures, missing: item.missing })),
    baselineProblems: [],
    baseline: { rows: [] }
  }

  // Baseline 对比（默认开启）。同一份 run 与基准相同是合法的：用于验证「基准可复现」。
  // 显式重建基准时不做对比：否则「新基准与旧基准不同」会被判成质量回归，退出码 1。
  if (args.useBaseline && !args.update && fs.existsSync(path.join(ROOT, args.baseline))) {
    const baseline = readJson(path.join(ROOT, args.baseline))
    const compared = compareBaseline(report, baseline)
    report.baseline = { file: args.baseline, approvedAt: baseline.approvedAt, approvedBy: baseline.approvedBy,
      runId: baseline.runId, rows: compared.rows }
    report.baselineProblems = compared.problems
  } else if (args.useBaseline && !args.update) {
    report.baselineProblems = [`未找到 Baseline：${args.baseline}（首次评测请用 --update-baseline 人工建立）`]
  }

  const regressions = report.baseline.rows.filter((row) => row.regressed)
  const blocked = gates.length > 0 || report.baselineProblems.length > 0 || regressions.length > 0

  // 报告落盘
  const outDir = path.join(ROOT, args.out)
  fs.mkdirSync(outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')
  const jsonFile = path.join(outDir, `${args.dataset}-${runId}-${stamp}.json`)
  const mdFile = path.join(outDir, `${args.dataset}-${runId}-${stamp}.md`)
  if (args.format !== 'md') fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2) + '\n')
  if (args.format !== 'json') fs.writeFileSync(mdFile, markdownReport(report) + '\n')

  if (args.update) {
    if (!args.approvedBy) {
      console.error('拒绝更新 Baseline：必须用 --approved-by <姓名> 说明是谁人工确认的（Baseline 不允许无依据覆盖）')
      return 2
    }
    const target = path.join(ROOT, args.baseline)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const payload = { schemaVersion: 1, datasetVersion: report.datasetVersion, runId, metricsVersion: METRICS_VERSION,
      promptVersions: report.promptVersions, promptVersionKey: report.promptVersionKey, provider: report.provider, model: report.model,
      inputHash: report.inputHash, metrics, scores: report.scores, approvedBy: args.approvedBy, approvedAt: new Date().toISOString(),
      note: '人工认可的基准评测结果；更新必须署名，且不得通过修改指标口径让新版本「看起来更好」。' }
    fs.writeFileSync(target, JSON.stringify(payload, null, 2) + '\n')
    console.log(`Baseline 已更新：${args.baseline}（approvedBy=${args.approvedBy}）`)
  }

  // 终端摘要
  console.log(`\nGolden Dataset ${report.datasetVersion} / run ${runId}`)
  console.log(`结构分 ${fmt(report.scores.structure)}｜语义分 ${fmt(report.scores.semantic)}｜规则 P ${fmt(metrics.rulePrecision)} / R ${fmt(metrics.ruleRecall)} / F1 ${fmt(metrics.ruleF1)}`)
  console.log(`追溯完整率 ${fmt(metrics.traceCompleteness)}｜弱断言 ${fmt(metrics.weakAssertionRatio)}｜规则结论 ${Object.entries(results.flatMap((item) => item.details.trace?.verdicts || []).reduce((acc, row) => ({ ...acc, [row.verdict]: (acc[row.verdict] || 0) + 1 }), {})).map(([k, v]) => `${k} ${v}`).join(' / ')}`)
  if (report.gates.length) {
    console.log(`\n硬阻断 ${report.gates.length} 项：`)
    for (const gate of report.gates) console.log(`  ✗ [${gate.sampleId}] ${gate.id} ${gate.detail}`)
  }
  if (report.baselineProblems.length) for (const problem of report.baselineProblems) console.log(`  ! ${problem}`)
  if (regressions.length) {
    console.log(`\n质量回归 ${regressions.length} 项：`)
    for (const row of regressions) console.log(`  ✗ ${row.label}：${fmt(row.before, row.kind)} → ${fmt(row.after, row.kind)}`)
  }
  if (report.failures.length) {
    console.log(`\n具体问题 ${report.failures.length} 条（前 12 条）：`)
    for (const item of report.failures.slice(0, 12)) console.log(`  - [${item.sampleId}] ${item.failure}`)
  }
  console.log(`\n报告：${args.format === 'json' ? jsonFile : mdFile}`)
  return blocked ? 1 : 0
}

export { parseArgs, compareBaseline, datasetHash }

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invoked) {
  main().then((code) => { process.exitCode = code }).catch((error) => {
    console.error(`评测失败：${error.message}`)
    process.exitCode = 1
  })
}
