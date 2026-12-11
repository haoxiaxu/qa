/**
 * 第六阶段质量闭环命令行。
 *
 *   npm run run:verify  -- --task <任务> [--run <runId>] [--json]
 *   npm run run:status  -- --task <任务> [--run <runId>]
 *
 * 只做读取与校验，不执行用例、不改正式断言、不删除历史批次。
 * 后续 PR 6B / 6C 的命令在同一入口扩展，不另建执行入口。
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { taskDirectory } from './engine.mjs'
import { read } from './model.mjs'
import { verifyRunManifest, RUN_MANIFEST_FILE } from './run-manifest.mjs'

function parse(argv) {
  const [command = 'help', ...rest] = argv
  const out = { command }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    if (flag === '--json') out.json = true
    else if (['--task', '--run'].includes(flag)) {
      if (!rest[i + 1] || rest[i + 1].startsWith('--')) throw new Error(`${flag} 缺少值`)
      out[flag.slice(2)] = rest[++i]
    } else throw new Error(`未知参数 ${flag}`)
  }
  return out
}

function runDirOf(dir, task, requested) {
  const runs = task.runs || []
  const found = requested
    ? runs.find((run) => run.runId === requested)
    : runs.at(-1)
  if (!found) throw new Error(requested ? `任务里没有批次 ${requested}` : '任务还没有执行批次')
  return found.runDir || `runs/${found.runId}`
}

export function main(argv = process.argv.slice(2)) {
  const opts = parse(argv)
  if (!['run:verify', 'run:status', 'help'].includes(opts.command)) throw new Error(`未知命令 ${opts.command}`)
  if (opts.command === 'help') {
    console.log('run:verify --task <任务> [--run <runId>] [--json]\nrun:status --task <任务> [--run <runId>]')
    return null
  }
  if (!opts.task) throw new Error('请传 --task <任务编号>')
  const dir = taskDirectory(opts.task)
  const task = read(path.join(dir, 'task.json'))
  const runDir = runDirOf(dir, task, opts.run)
  const result = verifyRunManifest({ dir, runDir, task })
  const payload = { task: task.id, runDir, runId: (task.runs || []).find((r) => (r.runDir || `runs/${r.runId}`) === runDir)?.runId || '',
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main() } catch (error) { console.error(`质量校验失败：${error.message}`); process.exitCode = 1 }
}
