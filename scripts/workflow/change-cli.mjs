/**
 * 需求治理命令行（PR 5A）。
 *
 * 这不是新的执行入口：快照、差异、影响分析和审核都不执行测试，
 * 正式执行仍然走 qa:start / qa:continue / qa:revise。
 *
 *   npm run change:snapshot -- --task 20261210120707-reset181 --version 1.8.1
 *   npm run change:diff -- --from 1.8.1 --to 1.9.0 --task <新版本任务号>
 *   npm run change:review -- --change CHG-...
 *   npm run change:metrics -- --change CHG-... [--ground-truth truth.json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read } from './model.mjs'
import { runPythonJson } from '../lib/python.mjs'
import { actionCatalog } from './model.mjs'
import {
  createVersion, verifyVersion, listVersions, readVersion, snapshotFromTask, versionsRoot,
  baselineCompleteness
} from './requirement-versions.mjs'
import { detectChanges, changeMetrics, REPORTABLE_TYPES } from './change-detection.mjs'
import { buildImpactGraph, impactOfChanges } from './impact-graph.mjs'
import { buildChangeReport, writeChangeArtifacts, signChangeReview, changeDirOf } from './change-report.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const TASKS = process.env.QA_TASK_ROOT || path.join(ROOT, 'reports', 'workflows')

function parse(argv) {
  const [command = 'help', ...rest] = argv
  const out = { command }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    if (!flag.startsWith('--')) throw new Error(`多余参数 ${flag}`)
    const key = flag.slice(2)
    if (['force'].includes(key)) { out[key] = true; continue }
    const value = rest[++i]
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} 缺少值`)
    out[key] = value
  }
  return out
}

function taskDirOf(value) {
  if (!value) throw new Error('请传 --task <任务号|任务目录>')
  if (fs.existsSync(path.join(value, 'task.json'))) return path.resolve(value)
  const dir = path.join(TASKS, value)
  if (!fs.existsSync(path.join(dir, 'task.json'))) throw new Error(`找不到任务 ${value}`)
  return dir
}

function loadTaskAssets(task) {
  const dir = taskDirOf(task)
  const readIf = (name, fallback) => {
    const file = path.join(dir, name)
    return fs.existsSync(file) ? read(file) : fallback
  }
  const plan = readIf('plan.json', null)
  let models = readIf('models.json', null)
  if (!models) models = readIf('models-executable.json', null)
  const cases = Array.isArray(models) ? models : models?.models || []
  const coverageMap = readIf('coverage-map.json', null)
  const gapsFile = readIf('capability-gaps.json', { gaps: [] })
  const gaps = Array.isArray(gapsFile) ? gapsFile : gapsFile.gaps || []
  return { dir, plan, cases, coverageMap, gaps, catalog: actionCatalog(ROOT) }
}

function print(value) {
  console.log(JSON.stringify(value, null, 2))
}

function snapshot(options) {
  const dir = taskDirOf(options.task)
  // 快照必须能覆盖「只有 docx + 人工 index」的任务：按需解析一次正文，不生成任何用例。
  let document = null
  if (!fs.existsSync(path.join(dir, 'document.json'))) {
    const task = read(path.join(dir, 'task.json'))
    const source = path.join(dir, task.sourceFile || '')
    if (!fs.existsSync(source)) throw new Error(`任务缺少 document.json，也找不到源文档：${dir}`)
    document = runPythonJson('scripts/workflow/artifacts.py', ['document', '--source', source])
  }
  const input = snapshotFromTask(dir, { version: options.version, label: options.label || '',
    sourceCommit: options.commit || '', document })
  if (!input.complete) throw new Error('任务 index.json 没有需求，无法建立需求版本快照')
  const result = createVersion(input)
  print({
    created: result.created,
    versionId: result.manifest.versionId,
    contentHash: result.manifest.contentHash,
    requirementCount: result.manifest.requirementIds.length,
    ruleCount: read(path.join(result.dir, 'rules.json')).rules.length,
    evidenceCount: read(path.join(result.dir, 'evidence.json')).items.length,
    dir: result.dir
  })
  return result
}

function diff(options) {
  if (!options.from || !options.to) throw new Error('请传 --from <旧版本> --to <新版本>')
  verifyVersion(options.from)
  verifyVersion(options.to)
  const from = readVersion(options.from), to = readVersion(options.to)
  const assets = options.task ? loadTaskAssets(options.task) : { plan: null, cases: [], coverageMap: null, gaps: [], catalog: actionCatalog(ROOT) }
  const manifest = detectChanges({ from, to })
  const graph = buildImpactGraph({ snapshot: to, plan: assets.plan, cases: assets.cases,
    coverageMap: assets.coverageMap, gaps: assets.gaps, catalog: assets.catalog, changeManifest: manifest })
  const report = buildChangeReport({ manifest, graph, snapshot: to, cases: assets.cases })
  const dir = changeDirOf(manifest.changeId)
  if (fs.existsSync(path.join(dir, 'change-manifest.json'))) {
    const existing = read(path.join(dir, 'change-manifest.json'))
    if (existing.reviewedAt && !options.force) {
      throw new Error(`变更 ${manifest.changeId} 已有人工结论，不能静默覆盖；如需重算请先移走 ${dir} 或加 --force`)
    }
  }
  const written = writeChangeArtifacts({ manifest, graph, report })
  print({
    changeId: manifest.changeId,
    summary: manifest.summary,
    risk: report.risk.level,
    affectedRules: [...new Set(Object.values(report.impacts).flatMap((item) => item.ruleIds))].length,
    affectedCases: [...new Set(Object.values(report.impacts).flatMap((item) => item.caseIds))].length,
    unlinked: report.summary.unlinkedRows,
    dir: written.dir,
    workbook: written.workbook
  })
  return { manifest, graph, report, written }
}

function impact(options) {
  const dir = changeDirOf(options.change)
  const manifest = read(path.join(dir, 'change-manifest.json'))
  const graph = read(path.join(dir, 'impact-graph.json'))
  const reportable = manifest.changes.filter((change) => REPORTABLE_TYPES.includes(change.type))
  print({ changeId: manifest.changeId, impacts: impactOfChanges(graph, reportable),
    broken: graph.broken, counts: graph.counts })
}

function review(options) {
  const result = signChangeReview({ changeId: options.change, workbook: options.workbook })
  print({ approved: result.approved, pending: result.pending,
    decisions: result.manifest.changes.filter((change) => change.review?.decision)
      .map((change) => ({ changeId: change.changeId, decision: change.review.decision })) })
  return result
}

function metrics(options) {
  const dir = changeDirOf(options.change)
  const manifest = read(path.join(dir, 'change-manifest.json'))
  const graph = fs.existsSync(path.join(dir, 'impact-graph.json')) ? read(path.join(dir, 'impact-graph.json')) : null
  const truthFile = options['ground-truth']
  const groundTruth = truthFile ? (read(truthFile).changes || read(truthFile)) : null
  const reportable = manifest.changes.filter((change) => change.type !== 'UNCHANGED')
  const impacts = graph ? impactOfChanges(graph, reportable) : []
  const substantive = manifest.changes.filter((change) => change.businessChange === 'yes')
  const complete = substantive.filter((change) => {
    const found = impacts.find((item) => item.changeId === change.changeId)
    return found?.complete && found.caseIds.length
  })
  print({
    changeId: manifest.changeId,
    metrics: changeMetrics({ manifest, graph, groundTruth,
      traceCompleteness: substantive.length ? { complete: complete.length, total: substantive.length } : null }),
    reviewed: Boolean(manifest.reviewedAt), approved: Boolean(manifest.approved)
  })
}

function list() {
  print(listVersions().map((manifest) => ({
    versionId: manifest.versionId, version: manifest.version, createdAt: manifest.createdAt,
    requirements: manifest.requirementIds.length, complete: manifest.complete, taskId: manifest.taskId
  })))
}

function verify(options) {
  const target = options.version || options['version-id']
  if (!target) throw new Error('请传 --version <版本号>')
  verifyVersion(target)
  // 哈希校验通过只代表「没被篡改」。基线够不够格做正式回归是另一件事，
  // 一起打出来，避免 complete=true 被误读成「已批准的完整基线」。
  const baseline = baselineCompleteness(target)
  print({
    versionId: target,
    verified: true,
    dir: path.join(versionsRoot(), target),
    snapshotComplete: baseline.snapshotComplete,
    baselineComplete: baseline.baselineComplete,
    counts: baseline.counts,
    gaps: baseline.gaps
  })
  if (!baseline.baselineComplete) {
    console.error(`\n[baseline] ${target} 不是可用的正式需求基线，缺口 ${baseline.gaps.length} 项：`)
    for (const gap of baseline.gaps) console.error(`  - ${gap.code}：${gap.message}`)
    console.error('  说明：manifest.complete 只表示需求索引完整，不代表规则/证据/人工审核已完成。')
  }
  return baseline
}

function help() {
  console.log([
    'change:snapshot -- --task <任务号> [--version 1.8.1] [--label rev2]',
    'change:diff     -- --from <旧版本> --to <新版本> [--task <新版本任务号>] [--force]',
    'change:impact   -- --change <变更编号>',
    'change:review   -- --change <变更编号> [--workbook <xlsx>]',
    'change:metrics  -- --change <变更编号> [--ground-truth <json>]',
    'change:list',
    'change:verify   -- --version <版本号>'
  ].join('\n'))
}

export function main(argv = process.argv.slice(2)) {
  const options = parse(argv)
  if (options.command === 'snapshot') return snapshot(options)
  if (options.command === 'diff') return diff(options)
  if (options.command === 'impact') return impact(options)
  if (options.command === 'review') return review(options)
  if (options.command === 'metrics') return metrics(options)
  if (options.command === 'list') return list(options)
  if (options.command === 'verify') return verify(options)
  return help()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
