/**
 * 第六阶段质量闭环命令行。
 *
 *   npm run run:verify    -- --task <任务> [--run <runId>] [--json]
 *   npm run run:status    -- --task <任务> [--run <runId>]
 *   npm run triage:run    -- --task <任务> [--run <runId>]
 *   npm run triage:review -- --task <任务> --failure <failureId> [--classification PRODUCT|...] --role <人> --note <原因>
 *   npm run triage:split  -- --task <任务> --cluster <聚类> --failures <id,id> --role <人> --note <原因>
 *
 * 只做读取、归因、报告与人工决策留痕；不执行用例、不改正式断言、不删除历史批次。
 * 6A/6B/6C 共用这一入口，不另建执行入口。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { taskDirectory } from './engine.mjs'
import { read, write } from './model.mjs'
import { verifyRunManifest, RUN_MANIFEST_FILE } from './run-manifest.mjs'
import { buildTriage, writeTriageArtifacts, loadTriage, applyHumanDecision, splitCluster } from './failure-triage.mjs'

const COMMANDS = ['run:verify', 'run:status', 'triage:run', 'triage:review', 'triage:split', 'help']
const VALUE_FLAGS = ['--task', '--run', '--failure', '--classification', '--role', '--note', '--cluster', '--failures']

function parse(argv) {
  const [command = 'help', ...rest] = argv
  const out = { command }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    if (flag === '--json') out.json = true
    else if (VALUE_FLAGS.includes(flag)) {
      if (!rest[i + 1] || rest[i + 1].startsWith('--')) throw new Error(`${flag} 缺少值`)
      out[flag.slice(2)] = rest[++i]
    } else throw new Error(`未知参数 ${flag}`)
  }
  return out
}

function runDirOf(dir, task, requested) {
  const runs = task.runs || []
  const found = requested ? runs.find((run) => run.runId === requested) : runs.at(-1)
  if (!found) throw new Error(requested ? `任务里没有批次 ${requested}` : '任务还没有执行批次')
  return found.runDir || `runs/${found.runId}`
}

function defectLedger() {
  const file = path.join(path.resolve('.'), 'docs', 'quality-governance', 'defect-ledger.json')
  if (!fs.existsSync(file)) return []
  try { return read(file).defects || [] } catch { return [] }
}

function verifyCommand(opts) {
  if (!opts.task) throw new Error('请传 --task <任务编号>')
  const dir = taskDirectory(opts.task)
  const task = read(path.join(dir, 'task.json'))
  const runDir = runDirOf(dir, task, opts.run)
  const result = verifyRunManifest({ dir, runDir, task })
  const payload = { task: task.id, runDir,
    runId: (task.runs || []).find((r) => (r.runDir || `runs/${r.runId}`) === runDir)?.runId || '',
    ok: result.ok, evidenceComplete: result.evidenceComplete, executionStatus: result.executionStatus,
    incomplete: result.incomplete, problems: result.problems, categories: result.categories, checks: result.checks }
  if (opts.json || opts.command === 'run:status') console.log(JSON.stringify(payload, null, 2))
  else {
    console.log(`批次 ${payload.runId} · ${runDir}`)
    console.log(`  清单：${runDir}/${RUN_MANIFEST_FILE}`)
    console.log(`  证据文件 ${payload.checks.entries} 个；类别 ${Object.entries(payload.categories)
      .map(([k, v]) => `${k}:${v ? '有' : '缺'}`).join(' / ')}`)
    console.log(`  完整性：${payload.evidenceComplete ? '完整' : '不完整'}；状态 ${payload.executionStatus}`)
    for (const p of payload.problems) console.error(`  ✗ ${p}`)
    console.log(`  结论：${payload.ok ? 'PASS（可作为正式验收依据）' : 'BLOCK（不能作为正式发布验收依据）'}`)
  }
  if (opts.command === 'run:verify' && !result.ok) process.exitCode = 1
  return payload
}

function triageCommand(opts) {
  if (!opts.task) throw new Error('请传 --task <任务编号>')
  const dir = taskDirectory(opts.task)
  const clustersFile = path.join(dir, 'failure-clusters.json')
  const existingClusters = fs.existsSync(clustersFile) ? read(clustersFile).clusters || [] : []
  const triage = buildTriage({ dir, runIds: opts.run ? [opts.run] : [],
    existingClusters, defects: defectLedger() })
  const files = writeTriageArtifacts({ dir, triage })
  console.log(JSON.stringify({ task: triage.taskId, runs: triage.runIds,
    summary: triage.summary, files }, null, 2))
  return triage
}

function reviewCommand(opts) {
  if (!opts.task || !opts.failure || !opts.role || !opts.note) {
    throw new Error('triage:review 需要 --task --failure --role --note')
  }
  const dir = taskDirectory(opts.task)
  const triage = loadTriage(dir)
  if (!triage) throw new Error('没有 failure-triage.json，请先运行 triage:run')
  applyHumanDecision(triage, { failureId: opts.failure, classification: opts.classification || '',
    role: opts.role, note: opts.note })
  write(path.join(dir, 'failure-triage.json'), triage)
  const failure = triage.failures.find((f) => f.failureId === opts.failure)
  console.log(JSON.stringify({ failureId: failure.failureId, classification: failure.classification,
    aiClassification: failure.aiClassification, decisionHistory: failure.decisionHistory }, null, 2))
  return failure
}

function splitCommand(opts) {
  if (!opts.task || !opts.cluster || !opts.failures || !opts.role || !opts.note) {
    throw new Error('triage:split 需要 --task --cluster --failures --role --note')
  }
  const dir = taskDirectory(opts.task)
  const file = path.join(dir, 'failure-clusters.json')
  const doc = fs.existsSync(file) ? read(file) : { clusters: [], history: [] }
  const clusters = splitCluster(doc.clusters, { clusterId: opts.cluster,
    failureIds: String(opts.failures).split(',').map((s) => s.trim()).filter(Boolean),
    role: opts.role, note: opts.note })
  doc.clusters = clusters
  doc.history = [...(doc.history || []), ...clusters.flatMap((c) => c.history || [])]
  doc.updatedAt = new Date().toISOString()
  write(file, doc)
  console.log(JSON.stringify({ clusterId: opts.cluster, clusters: clusters.length,
    splits: clusters.filter((c) => c.humanSplit).map((c) => c.humanSplit) }, null, 2))
  return doc
}

export function main(argv = process.argv.slice(2)) {
  const opts = parse(argv)
  if (!COMMANDS.includes(opts.command)) throw new Error(`未知命令 ${opts.command}`)
  if (opts.command === 'help') {
    console.log('run:verify | run:status | triage:run | triage:review | triage:split  —— 详见文件头注释')
    return null
  }
  if (opts.command === 'run:verify' || opts.command === 'run:status') return verifyCommand(opts)
  if (opts.command === 'triage:run') return triageCommand(opts)
  if (opts.command === 'triage:review') return reviewCommand(opts)
  return splitCommand(opts)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main() } catch (error) { console.error(`质量校验失败：${error.message}`); process.exitCode = 1 }
}
