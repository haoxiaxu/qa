import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { startWorkflow, continueWorkflow, taskDirectory } from './engine.mjs'
import { read } from './model.mjs'

export function parseArgs(argv) {
  const [command = 'help', ...rest] = argv
  const out = { command }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    if (['--approved', '--headed', '--no-repair', '--explore'].includes(flag)) out[flag === '--no-repair' ? 'repair' : flag.slice(2)] = flag !== '--no-repair'
    else if (flag === '--approve-only') out.approveOnly = true
    else if (flag === '--external-design' && command === 'start') out.externalDesign = true
    else if (['--doc', '--modules', '--task', '--version', '--url', '--regression'].includes(flag)) {
      if (!rest[i + 1] || rest[i + 1].startsWith('--')) throw new Error(`${flag} 缺少值`)
      out[flag.slice(2)] = rest[++i]
    } else throw new Error(`未知参数 ${flag}`)
  }
  if (command === 'start' && (out.approved || out.task || out.regression)) throw new Error('start 只生成待审核用例，不能同时批准、继续任务或指定回归计划')
  if (out.approveOnly) {
    if (command !== 'continue') throw new Error('--approve-only 只能用于 qa:continue --task <任务号> --approved')
    if (!out.approved) throw new Error('--approve-only 必须与 --approved 同时使用：先完成人工审核再冻结审批')
    if (out.regression) throw new Error('--approve-only 只冻结审批、不执行测试，不能与 --regression 同时使用')
  }
  if (out.regression && !['continue', 'revise'].includes(command)) throw new Error('--regression 只能用于 qa:continue / qa:revise')
  if (command === 'revise' && out.regression) throw new Error('修订任务不能绑定回归计划；请先完成修订与审批，再用 qa:continue --regression')
  if (['continue', 'revise', 'status'].includes(command) && !out.task) throw new Error('请传 --task <任务编号>')
  if (command !== 'start' && ['doc', 'modules', 'version', 'url'].some((k) => out[k])) throw new Error('继续任务不能更换文档、版本、范围或环境；请创建新任务')
  if (out.regression && !out.task) throw new Error('--regression 需要同时传 --task <任务号>')
  return out
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv)
  if (opts.command === 'start') return startWorkflow(opts)
  if (opts.command === 'continue' || opts.command === 'revise') return continueWorkflow({ ...opts, revise: opts.command === 'revise' })
  if (opts.command === 'status') {
    const dir = taskDirectory(opts.task), task = read(path.join(dir, 'task.json'))
    // 待签署的排除项：批准前必须先看这个数，否则「表里看着都通过」其实没签排除范围。
    let pendingExclusions = 0
    try {
      const index = read(path.join(dir, 'index.json'))
      const approved = new Set((task.approval?.exclusions || []).map((item) => item.blockId))
      pendingExclusions = (index.exclusions || []).filter((item) => !approved.has(item.blockId)).length
    } catch { /* 索引还没生成 */ }
    console.log(JSON.stringify({ task: task.id, state: task.state, version: task.version,
      revision: task.revision, runs: (task.runs || []).map((r) => r.runId), workbook: path.join(dir, 'review.xlsx'),
      pendingDesign: task.pendingDesign, designFolder: task.externalDesign ? path.join(dir, 'external-design') : undefined,
      pendingExclusions, exclusionsConfirmed: task.approval?.exclusions?.length || 0,
      report: path.join(dir, 'report.md'), error: task.error || null }, null, 2))
    return task
  }
  if (opts.command !== 'help') throw new Error(`未知命令 ${opts.command}`)
  console.log('qa:start -- --doc <需求.docx> [--version 1.8] [--modules "AI助手,成果集市,成果推广"] [--url <被测地址>]\nqa:continue -- --task <任务号> --approved\nqa:continue -- --task <任务号> --approved --approve-only   # 只冻结审批转 APPROVED，不执行浏览器；随后快照/资产报告/回归计划审批\nqa:continue -- --task <任务号> --regression <计划编号>   # 任务须为 APPROVED 等可执行状态，只跑计划内用例\nqa:revise -- --task <任务号>\nqa:task -- --task <任务号>\n规划阶段已全直连：页面快照不可用时按需求规划，并在 observed 标注「未验证」、discrepancies 记录不可达页面；--explore 仅为单测替身保留，不再触发现场探索')
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
