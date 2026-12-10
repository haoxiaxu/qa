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
 * 两种指纹（PR 4A / A4）：
 *   goldDatasetHash —— 题面：cases/ + expected/ + dataset.json。改编标准答案 = 换题。
 *   candidateRunHash —— 答卷：outputs/<runId>/（含 run-manifest.json）。
 * 只验一个哈希时，改候选输出会让「同一份题」被误判为换题，改标准答案又会悄悄通过。
 *
 * 用法：
 *   npm run qa:eval                          # 跑默认数据集，自动与 Baseline 比较
 *   npm run qa:eval -- --sample S01,S03      # 只跑指定样本（不能更新 Baseline）
 *   npm run qa:eval -- --run recorded-v2     # 换一份候选输出
 *   npm run qa:eval -- --no-baseline         # 只看本次指标
 *   npm run qa:eval -- --update-baseline --approved-by 张三   # 人工重建基准（必须署名）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadSample, normalizeOutput, readJson, datasetRoot, loadRunManifest, hashFiles, collectFiles,
  REQUIRED_OUTPUT_FILES } from './normalize.mjs'
import { METRIC_DEFS, METRICS_VERSION, measureSample, aggregateWithCoverage, scoreGroups } from './metrics.mjs'
import { actionCatalog } from '../../scripts/workflow/model.mjs'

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
    else if (arg === '--acknowledge-pending-gold') out.acknowledgePendingGold = true
    else if (arg === '--format') out.format = argv[++i]
    else if (arg === '--out') out.out = argv[++i]
    else if (arg === '--help' || arg === '-h') out.help = true
    else throw new Error(`未知参数：${arg}`)
  }
  if (!['both', 'json', 'md'].includes(out.format)) throw new Error('--format 只支持 both / json / md')
  return out
}

/**
 * 题面指纹：只包含人工标准答案、输入文档、标准索引、等价关系与数据集定义。
 * 明确排除 outputs/ 与 reports/，否则换一份候选输出就会让「同一份题」被判成换题。
 */
function goldDatasetHash(base) {
  return hashFiles(collectFiles(base, { extensions: ['.json'], skip: ['outputs', 'reports'] }))
}

/**
 * 答卷指纹：本次 run 目录下的全部文件（含图片等二进制证据）。
 *
 * 明确排除 run-manifest.json 本身：清单里要写这个指纹，算进去会自我循环，
 * 永远无法验证。其余任何文件变化都要让指纹变化——包括证据与截图。
 */
function candidateRunHash(base, runId) {
  const dir = path.join(base, 'outputs', runId)
  if (!fs.existsSync(dir)) return ''
  return hashFiles(collectFiles(dir, { extensions: [], skip: ['run-manifest.json'] }))
}

const fmt = (value, kind = 'rate') => (value === null || value === undefined ? '—'
  : kind === 'count' ? String(value) : (value * 100).toFixed(1) + '%')

/**
 * 与 Baseline 比较：口径不一致直接拒绝，指标退化逐条列出。
 *
 * 四道前提缺一不可：指标口径版本、数据集版本、题面指纹、样本清单。
 * 任何一条对不上，就不是「同一份题、同一把尺」的对比，数字不能放进「退化/提升」。
 */
function compareBaseline(current, baseline) {
  const rows = []
  const problems = []
  const measurementGaps = []
  if (!baseline) return { rows, problems, measurementGaps }
  if (baseline.metricsVersion !== METRICS_VERSION) {
    problems.push(`评测口径版本不一致：基准 ${baseline.metricsVersion || '(空)'}，当前 ${METRICS_VERSION}；请人工确认后重建 Baseline，禁止直接比较`)
    return { rows, problems, measurementGaps }
  }
  if (baseline.datasetVersion && current.datasetVersion && baseline.datasetVersion !== current.datasetVersion) {
    problems.push(`数据集版本不一致：基准 ${baseline.datasetVersion}，当前 ${current.datasetVersion}`)
    return { rows, problems, measurementGaps }
  }
  if (!baseline.goldDatasetHash) {
    problems.push('基准缺少题面指纹 goldDatasetHash，无法证明两次评测用的是同一份标准答案；请重建 Baseline')
    return { rows, problems, measurementGaps }
  }
  if (current.goldDatasetHash && baseline.goldDatasetHash !== current.goldDatasetHash) {
    problems.push(`题面指纹不一致：基准 ${baseline.goldDatasetHash.slice(0, 16)}…，当前 ${current.goldDatasetHash.slice(0, 16)}…；标准答案或输入文档已改变，禁止与旧基准直接比较`)
    return { rows, problems, measurementGaps }
  }
  const before = Array.isArray(baseline.sampleIds) ? [...baseline.sampleIds].sort() : null
  const now = Array.isArray(current.sampleIds) ? [...current.sampleIds].sort() : null
  if (!before) {
    problems.push('基准缺少样本清单 sampleIds，无法证明比较覆盖同一批样本；请重建 Baseline')
    return { rows, problems, measurementGaps }
  }
  if (now && (before.length !== now.length || before.some((id, index) => id !== now[index]))) {
    problems.push(`样本清单不一致：基准 ${before.length} 个（${before.join('、')}），本次 ${now.length} 个（${now.join('、')}）；部分样本评测不能与全量基准比较`)
    return { rows, problems, measurementGaps }
  }
  for (const [key, def] of Object.entries(METRIC_DEFS)) {
    const previous = baseline.metrics?.[key]
    const after = current.metrics?.[key]
    if (typeof previous !== 'number' && typeof after !== 'number') continue
    if (typeof previous === 'number' && typeof after !== 'number') {
      // 数值变成 null 不能当成「没变化」静默跳过：这可能是样本缺测，而不是指标变好了。
      measurementGaps.push({ key, label: def.label, before: previous, after: null })
      rows.push({ key, label: def.label, group: def.group, direction: def.direction, kind: def.kind, before: previous, after: null, delta: null, regressed: false, missing: true })
      continue
    }
    if (typeof previous !== 'number' && typeof after === 'number') {
      rows.push({ key, label: def.label, group: def.group, direction: def.direction, kind: def.kind, before: null, after, delta: null, regressed: false, newMeasurement: true })
      continue
    }
    const delta = after - previous
    const regressed = def.direction === 'higher' ? delta < -TOLERANCE : delta > TOLERANCE
    rows.push({ key, label: def.label, group: def.group, direction: def.direction, kind: def.kind, before: previous, after, delta, regressed, missing: false })
  }
  return { rows, problems, measurementGaps }
}

/**
 * 更新 Baseline 的四道闸门（纯函数，便于负向测试）。
 * 少任何一道，「基准」就会变成「把这次的结果记下来当标准」。
 */
export function baselineUpdateRefusal({ approvedBy = '', gates = [], partial = false, metadataProblems = [],
  pendingGold = [], acknowledgedPendingGold = false } = {}) {
  if (!approvedBy) return '必须用 --approved-by <姓名> 说明是谁人工确认的（Baseline 不允许无依据覆盖）'
  if (gates.length) return `存在 ${gates.length} 项硬阻断，硬阻断结果不能成为基准`
  if (partial) return '只评测了部分样本，部分样本不能更新全量基准'
  if (metadataProblems.length) return `元数据不完整：${metadataProblems.join('；')}`
  // 标准答案草案不能直接成为基准：那是「同一个 AI 既出题又判卷」。
  if (pendingGold.length && !acknowledgedPendingGold) {
    return `以下样本的标准答案尚未人工复核：${pendingGold.join('、')}；复核后移除 pendingHumanReview，或用 --acknowledge-pending-gold 显式确认已知情`
  }
  return ''
}

function markdownReport(report) {
  const lines = [`# Golden Dataset 评测报告：${report.datasetVersion} / ${report.runId}`, '',
    `- 评测时间：${report.evaluatedAt}`,
    `- 来源：${report.provider} / ${report.model}${report.sourceCommit ? `（commit ${report.sourceCommit}）` : ''}`,
    `- Prompt 版本：${Object.entries(report.promptVersions).map(([k, v]) => `${k}@${v || '(未知)'}`).join('、')}`,
    `- 元数据完整性：${report.metadataComplete ? '完整（来自 run-manifest）' : '**不完整**'}`,
    `- 题面指纹 goldDatasetHash：\`${(report.goldDatasetHash || '').slice(0, 16)}…\``,
    `- 答卷指纹 candidateRunHash：\`${(report.candidateRunHash || '').slice(0, 16)}…\``,
    `- 样本：${report.sampleIds.length} / ${report.totalSamples}（${report.partial ? '部分样本' : '全量'}）`,
    `- 指标口径版本：${report.metricsVersion}`,
    `- 结构分 / 语义分：**${fmt(report.scores.structure)}** / **${fmt(report.scores.semantic)}**（分开统计，不合成总分）`,
    `- 硬阻断：${report.gates.length ? `**${report.gates.length} 项未通过**` : '无'}`]

  for (const problem of report.baselineProblems) lines.push(`- Baseline：${problem}`)
  for (const problem of report.metadataProblems) lines.push(`- 元数据：${problem}`)
  if (report.pendingGoldApproval.length) {
    lines.push(`- **标准答案待人工复核**：${report.pendingGoldApproval.join('、')}（草案，不得直接作为正式基准）`)
  }
  if (report.baselineContext?.modelChanged) lines.push('- 注意：基准模型与本次不同，指标变化包含模型差异')
  if (report.baselineContext?.promptChanged) lines.push('- 注意：基准 Prompt 组合与本次不同，指标变化包含提示词差异')
  lines.push('')

  if (report.gates.length) {
    lines.push('## 硬阻断', '')
    for (const gate of report.gates) lines.push(`- \`${gate.id}\` ${gate.detail}${gate.sampleId ? `（样本 ${gate.sampleId}）` : ''}`)
    lines.push('')
  }

  lines.push('## 指标（含有效样本数）', '', '| 分组 | 指标 | 本次 | 有效样本 | 基准 | 变化 | 判定 |', '|---|---|---|---|---|---|---|')
  const baselineOf = new Map(report.baseline.rows.map((row) => [row.key, row]))
  for (const [key, def] of Object.entries(METRIC_DEFS)) {
    const value = report.metrics[key]
    const row = baselineOf.get(key)
    const coverage = report.metricCoverage?.[key]
    const delta = row ? (row.missing ? '测量缺失' : row.delta === null ? '—'
      : (def.kind === 'count' ? `${row.delta > 0 ? '+' : ''}${row.delta}` : `${row.delta > 0 ? '+' : ''}${(row.delta * 100).toFixed(1)}pp`)) : '—'
    lines.push(`| ${def.group} | ${def.label} | ${fmt(value, def.kind)} | ${coverage ? `${coverage.measured}/${coverage.total}` : '—'} | ${row ? fmt(row.before, def.kind) : '—'} | ${delta} | ${row ? (row.missing ? '测量缺失' : row.regressed ? '退化' : '持平/提升') : '—'} |`)
  }
  lines.push('')

  if (report.failures.length) {
    lines.push('## 具体失败样本', '', '| 样本 | 问题 |', '|---|---|')
    for (const item of report.failures) lines.push(`| ${item.sampleId} | ${String(item.failure).replace(/\|/g, '/')} |`)
    lines.push('')
  }

  lines.push('## 样本明细', '', '| 样本 | 规则 P/R/F1 | 合并(R/S/C) | 追溯完整率 | 结构合法率 | 规则结论 |', '|---|---|---|---|---|---|')
  for (const item of report.samples) {
    const verdicts = item.details?.trace?.verdicts || []
    const tally = verdicts.reduce((acc, row) => ({ ...acc, [row.verdict]: (acc[row.verdict] || 0) + 1 }), {})
    const merged = `${item.metrics.mergedRules ?? 0}/${item.metrics.mergedScenarios ?? 0}/${item.metrics.mergedCases ?? 0}`
    lines.push(`| ${item.sampleId} | ${fmt(item.metrics.rulePrecision)} / ${fmt(item.metrics.ruleRecall)} / ${fmt(item.metrics.ruleF1)} | ${merged} | ${fmt(item.metrics.traceCompleteness)} | ${fmt(item.metrics.schemaValidRate)} | ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(' / ') || '—'} |`)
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
  const datasetSamples = dataset.samples.map((sample) => sample.id)
  const sampleIds = args.samples.length ? args.samples : datasetSamples
  const unknown = sampleIds.filter((id) => !datasetSamples.includes(id))
  if (unknown.length) throw new Error(`数据集里没有这些样本：${unknown.join('、')}`)
  const partial = sampleIds.length !== datasetSamples.length
  // 数据集可以用「草案标准答案」起步，但草案不能静默变成正式基准。
  const pendingGold = (Array.isArray(dataset.pendingHumanReview) ? dataset.pendingHumanReview : [])
    .filter((id) => sampleIds.includes(id))

  // 运行清单：模型、Prompt 版本、来源提交都来自这份记录，而不是当前仓库。
  const { manifest, problems: manifestProblems } = loadRunManifest({ root: ROOT, datasetVersion: args.dataset, runId })
  const goldHash = goldDatasetHash(base)
  const runHash = candidateRunHash(base, runId)
  const metadataProblems = [...manifestProblems]
  if (manifest?.candidateRunHash && runHash && manifest.candidateRunHash !== runHash) {
    metadataProblems.push(`运行清单 candidateRunHash 与 outputs/${runId} 实际内容不一致：候选输出在记录后被修改过`)
  }
  if (manifest && !manifest.candidateRunHash) {
    metadataProblems.push('运行清单缺少 candidateRunHash，无法证明候选输出与记录一致')
  }

  // 动作/元素契约来自源码，和正式生成链路同一份，不在评测里另抄一份。
  const catalog = actionCatalog(ROOT)
  const results = []
  for (const sampleId of sampleIds) {
    const loaded = loadSample({ root: ROOT, datasetVersion: args.dataset, sampleId, runId })
    const candidate = normalizeOutput(loaded.output)
    const measured = measureSample({ sampleId, document: loaded.document, index: loaded.index, gold: loaded.gold,
      candidate, output: { ...loaded.output, missingFiles: loaded.missingFiles }, catalog })
    results.push({ ...measured, missing: loaded.missing, missingFiles: loaded.missingFiles })
  }

  const { metrics, coverage: metricCoverage } = aggregateWithCoverage(results, sampleIds.length)
  const gates = results.flatMap((item) => item.gates.map((gate) => ({ ...gate, sampleId: item.sampleId })))
  const failures = results.flatMap((item) => item.failures.map((failure) => ({ sampleId: item.sampleId, failure })))
  const promptVersions = manifest?.promptVersions || dataset.promptVersions || {}
  // Prompt 组合键：和 Baseline 里的键不同，就说明「这次指标变化」里含提示词改动，
  // 不能把它当成模型能力变化。模型同理，单列记录。
  const promptVersionKey = ['scope', 'rules', 'planner', 'generator']
    .map((stage) => `${stage}@${promptVersions[stage] || 'unknown'}`).join('+')
  if (!manifest) metadataProblems.push('缺少 run-manifest.json：模型与 Prompt 版本来自 dataset.json 的旧记录，不能冒充本次运行的真实来源')
  const report = {
    schemaVersion: 1,
    datasetVersion: dataset.datasetVersion || args.dataset,
    runId,
    evaluatedAt: new Date().toISOString(),
    metadataComplete: metadataProblems.length === 0,
    metadataProblems,
    promptVersions,
    promptVersionKey,
    provider: manifest?.provider || dataset.provider || 'unknown',
    model: manifest?.model || dataset.model || 'unknown',
    sourceCommit: manifest?.sourceCommit || '',
    goldDatasetHash: goldHash,
    candidateRunHash: runHash,
    metricsVersion: METRICS_VERSION,
    metrics,
    metricCoverage,
    scores: scoreGroups(metrics),
    sampleIds,
    totalSamples: datasetSamples.length,
    pendingGoldApproval: pendingGold,
    partial,
    gates,
    failures,
    samples: results.map((item) => ({ sampleId: item.sampleId, metrics: item.metrics, details: item.details, gates: item.gates, failures: item.failures,
      missing: item.missing, missingFiles: item.missingFiles })),
    baselineProblems: [],
    baselineContext: { modelChanged: false, promptChanged: false },
    measurementGaps: [],
    baseline: { rows: [] }
  }

  // Baseline 对比（默认开启）。同一份 run 与基准相同是合法的：用于验证「基准可复现」。
  // 显式重建基准时不做对比：否则「新基准与旧基准不同」会被判成质量回归，退出码 1。
  if (args.useBaseline && !args.update && fs.existsSync(path.join(ROOT, args.baseline))) {
    const baseline = readJson(path.join(ROOT, args.baseline))
    const compared = compareBaseline(report, baseline)
    report.baseline = { file: args.baseline, approvedAt: baseline.approvedAt, approvedBy: baseline.approvedBy,
      runId: baseline.runId, model: baseline.model || '', provider: baseline.provider || '',
      promptVersionKey: baseline.promptVersionKey || '', rows: compared.rows }
    report.baselineContext = {
      modelChanged: Boolean(baseline.model && report.model && baseline.model !== report.model),
      promptChanged: Boolean(baseline.promptVersionKey && baseline.promptVersionKey !== promptVersionKey)
    }
    report.baselineProblems = compared.problems
    report.measurementGaps = compared.measurementGaps
  } else if (args.useBaseline && !args.update) {
    report.baselineProblems = [`未找到 Baseline：${args.baseline}（首次评测请用 --update-baseline 人工建立）`]
  }

  const regressions = report.baseline.rows.filter((row) => row.regressed)
  const blocked = gates.length > 0 || report.baselineProblems.length > 0 || regressions.length > 0
    || report.measurementGaps.length > 0 || metadataProblems.length > 0

  // 报告落盘
  const outDir = path.join(ROOT, args.out)
  fs.mkdirSync(outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')
  const jsonFile = path.join(outDir, `${args.dataset}-${runId}-${stamp}.json`)
  const mdFile = path.join(outDir, `${args.dataset}-${runId}-${stamp}.md`)
  if (args.format !== 'md') fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2) + '\n')
  if (args.format !== 'json') fs.writeFileSync(mdFile, markdownReport(report) + '\n')

  if (args.update) {
    const refusal = baselineUpdateRefusal({ approvedBy: args.approvedBy, gates, partial, metadataProblems,
      pendingGold, acknowledgedPendingGold: Boolean(args.acknowledgePendingGold) })
    if (refusal) { console.error(`拒绝更新 Baseline：${refusal}`); return 2 }
    const target = path.join(ROOT, args.baseline)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const previous = fs.existsSync(target) ? readJson(target) : null
    const historyEntry = previous ? {
      datasetVersion: previous.datasetVersion, runId: previous.runId, metricsVersion: previous.metricsVersion,
      promptVersionKey: previous.promptVersionKey || '',
      goldDatasetHash: previous.goldDatasetHash || '', candidateRunHash: previous.candidateRunHash || '',
      sampleIds: previous.sampleIds || [], approvedBy: previous.approvedBy || '', approvedAt: previous.approvedAt || '',
      metrics: previous.metrics || {}
    } : null
    const history = [...(Array.isArray(previous?.history) ? previous.history : []), ...(historyEntry ? [historyEntry] : [])]
    const payload = { schemaVersion: 2, datasetVersion: report.datasetVersion, runId, metricsVersion: METRICS_VERSION,
      promptVersions: report.promptVersions, promptVersionKey, provider: report.provider, model: report.model,
      sourceCommit: report.sourceCommit, goldDatasetHash: goldHash, candidateRunHash: runHash,
      sampleIds, metrics, metricCoverage, scores: report.scores,
      pendingGoldApproval: pendingGold,
      goldAcknowledgement: pendingGold.length && args.acknowledgePendingGold ? 'approved-by 显式确认已知晓草案样本' : '',
      approvedBy: args.approvedBy, approvedAt: new Date().toISOString(), history,
      note: '人工认可的基准评测结果；更新必须署名，且不得通过修改指标口径或缩减样本让新版本「看起来更好」。' }
    fs.writeFileSync(target, JSON.stringify(payload, null, 2) + '\n')
    // 历史快照单独留档：同一天重建两次也不会互相覆盖。
    const historyDir = path.join(path.dirname(target), 'history')
    fs.mkdirSync(historyDir, { recursive: true })
    fs.writeFileSync(path.join(historyDir, `${report.datasetVersion}-${stamp}.json`), JSON.stringify(payload, null, 2) + '\n')
    console.log(`Baseline 已更新：${args.baseline}（approvedBy=${args.approvedBy}，历史 ${history.length} 条）`)
  }

  // 终端摘要
  console.log(`\nGolden Dataset ${report.datasetVersion} / run ${runId}`)
  console.log(`样本 ${sampleIds.length}/${datasetSamples.length}${partial ? '（部分）' : ''}｜元数据${report.metadataComplete ? '完整' : '不完整'}${pendingGold.length ? `｜标准答案待复核 ${pendingGold.length}` : ''}`)
  console.log(`结构分 ${fmt(report.scores.structure)}｜语义分 ${fmt(report.scores.semantic)}｜规则 P ${fmt(metrics.rulePrecision)} / R ${fmt(metrics.ruleRecall)} / F1 ${fmt(metrics.ruleF1)}`)
  console.log(`追溯完整率 ${fmt(metrics.traceCompleteness)}｜弱断言 ${fmt(metrics.weakAssertionRatio)}｜规则结论 ${Object.entries(results.flatMap((item) => item.details.trace?.verdicts || []).reduce((acc, row) => ({ ...acc, [row.verdict]: (acc[row.verdict] || 0) + 1 }), {})).map(([k, v]) => `${k} ${v}`).join(' / ')}`)
  if (report.gates.length) {
    console.log(`\n硬阻断 ${report.gates.length} 项：`)
    for (const gate of report.gates) console.log(`  ✗ [${gate.sampleId}] ${gate.id} ${gate.detail}`)
  }
  if (report.baselineProblems.length) for (const problem of report.baselineProblems) console.log(`  ! ${problem}`)
  if (metadataProblems.length) for (const problem of metadataProblems) console.log(`  ! 元数据：${problem}`)
  if (report.measurementGaps.length) {
    console.log(`\n测量缺失 ${report.measurementGaps.length} 项：`)
    for (const gap of report.measurementGaps) console.log(`  ! ${gap.label}：基准 ${fmt(gap.before)} → 本次未测`)
  }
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

export { parseArgs, compareBaseline, goldDatasetHash, candidateRunHash, REQUIRED_OUTPUT_FILES }

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invoked) {
  main().then((code) => { process.exitCode = code }).catch((error) => {
    console.error(`评测失败：${error.message}`)
    process.exitCode = 1
  })
}
