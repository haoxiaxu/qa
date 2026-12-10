/**
 * 官方 Healer 的**可选**辅助修复任务包与验收。
 *
 * 定位（第一阶段架构）：
 *   - 默认不参与正式自动化测试流程；正式流程的失败修复只有 Diagnosis Engine + directRepair；
 *   - 仅在人工确认「属于自动化脚本/定位问题，不是产品缺陷」后才使用；
 *   - 不允许修改测试预期、删除断言、增加跳过或伪造执行结果；
 *   - 修复后必须另跑一个独立批次，并完成审批与回写才能验收。
 *
 * 命令：
 *   npm run agents:heal -- --run <失败批次> --reason "<人工判定：定位/等待问题>"
 *   npm run agents:heal:verify -- --batch <修复任务目录> --run <新批次>
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { repairBaseline, validateRepairChanges, reportCases, verifyRepairReport, digest } from '../lib/repair-policy.mjs'
import { healerPreconditions, conflictingWorkflowTasks } from '../lib/agent-contract.mjs'
import { verifyCaseBinding } from '../lib/case-binding.mjs'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2), command = args[0]
const option = (name) => { const i = args.indexOf('--' + name); return i < 0 ? '' : args[i + 1] || '' }
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const write = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n')
function runDirectory(id) { if (!/^\d{8}-\d{6}$/.test(id)) throw new Error('批次号不合法'); return path.join(ROOT, 'reports/runs', id) }
function evidence(dir) { return Object.fromEntries(['results.json', 'manifest.json', 'plan.json'].map((name) => [name, digest(fs.readFileSync(path.join(dir, name)))])) }

/** 正在执行/修复中的工作流任务摘要：官方 Healer 不能与 directRepair 抢同一批失败用例。 */
function activeWorkflowTasks() {
  const root = path.join(ROOT, 'reports/workflows')
  if (!fs.existsSync(root)) return []
  return fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .map((entry) => {
      const file = path.join(root, entry.name, 'task.json')
      if (!fs.existsSync(file)) return null
      try {
        const task = read(file)
        return { id: task.id || entry.name, state: task.state, caseIds: (task.approval?.models || []).map((model) => model.id) }
      } catch { return null }
    })
    .filter(Boolean)
}

if (command === 'prepare') {
  const runId = option('run'), runDir = runDirectory(runId), plan = read(path.join(runDir, 'plan.json'))
  verifyCaseBinding(plan.caseTable)
  const runFile = path.join(runDir, 'run.json')
  const run = fs.existsSync(runFile) ? read(runFile) : null
  const triage = option('reason').trim()
  const blocked = healerPreconditions({ plan, run, triage })
  if (blocked.length) throw new Error(`不能启动 Healer：\n- ${blocked.join('\n- ')}`)
  const report = read(path.join(runDir, 'results.json'))
  const failedIds = [...reportCases(report)].filter(([, v]) => !v.passed).map(([id]) => id)
  if (!failedIds.length) throw new Error('该批次没有需要修复的失败用例')
  const conflicts = conflictingWorkflowTasks(activeWorkflowTasks(), failedIds)
  if (conflicts.length) {
    const detail = conflicts.map((task) => `${task.id}（${task.state}：${task.overlap.join('、')}）`).join('；')
    throw new Error(`正式工作流正在处理同一批失败用例，禁止并行修复：${detail}。请等 directRepair 收敛后再决定是否用 Healer。`)
  }
  const dir = path.join(ROOT, 'reports/agents', `${Date.now()}-heal`); fs.mkdirSync(dir, { recursive: true })
  for (const name of ['results.json', 'manifest.json', 'plan.json']) fs.copyFileSync(path.join(runDir, name), path.join(dir, 'original-' + name))
  const task = {
    schemaVersion: 1, stage: 'healer',
    boundary: { mode: 'dev-assist', production: false, humanConfirmation: true, note: '官方 Healer 可选辅助修复；正式流程的自动修复只有 directRepair。' },
    runId, runDir, failedIds, triage, caseTable: plan.caseTable, baseUrl: plan.baseUrl, version: plan.version,
    originalEvidence: evidence(runDir), baseline: repairBaseline(ROOT)
  }
  write(path.join(dir, 'task.json'), task)
  fs.writeFileSync(path.join(dir, 'request.md'), [
    '[可选·辅助修复] 官方 Playwright healer 任务包',
    '',
    `人工判定：${triage}`,
    `失败编号：${failedIds.join(', ')}`,
    '',
    '这不属于正式测试生产流程：默认不启用，正式流程的自动修复只有 Diagnosis Engine + directRepair。',
    `交给官方 Agent：playwright_test_healer（${dir}）`,
    '',
    '边界：',
    '  - 只允许改已有 src/pages/*.ts 与 src/fixtures/wait.ts 的定位/等待；',
    '  - 不允许改测试预期、删断言、加跳过/吞错/强制点击，也不允许改台账与执行结果；',
    '  - 产品缺陷保持 FAIL；修复后必须另跑一个独立批次并完成审批与回写；',
    '  - 验收：npm run agents:heal:verify -- --batch ' + dir + ' --run <新批次>',
    '',
    `任务目录：${dir}`
  ].join('\n') + '\n')
  console.log(fs.readFileSync(path.join(dir, 'request.md'), 'utf8'))
  if (args.includes('--execute')) throw new Error('agents:heal --execute 已停用：正式流程全量直连 DeepSeek，修复走 qa:continue。要执行官方 Agent，请在自己的 Agent 客户端里加载 playwright_test_healer 定义。')
} else if (command === 'verify') {
  const dir = path.resolve(ROOT, option('batch')), relative = path.relative(path.join(ROOT, 'reports/agents'), dir)
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('修复任务必须位于 reports/agents')
  const task = read(path.join(dir, 'task.json'))
  if (task.stage !== 'healer' || !task.failedIds?.length) throw new Error('不是有效的 Healer 任务')
  const errors = []
  // 人工判定是 Healer 的启动条件，不是可选备注：没有它就不能声称「这是脚本问题」。
  if (!String(task.triage || '').trim()) errors.push('缺少人工判定（prepare 的 --reason）：Healer 只能在确认属于脚本问题后使用')
  if (option('run') === task.runId) errors.push('修复前后必须使用不同批次')
  const original = evidence(task.runDir)
  if (JSON.stringify(original) !== JSON.stringify(task.originalEvidence)) errors.push('修复前证据被修改')
  const changed = validateRepairChanges(task.baseline, repairBaseline(ROOT)); errors.push(...changed.errors)
  try { verifyCaseBinding(task.caseTable); verifyCaseBinding(task.caseTable, { target: true }) } catch (e) { errors.push(e.message) }
  const newDir = runDirectory(option('run')), plan = read(path.join(newDir, 'plan.json')), run = read(path.join(newDir, 'run.json'))
  if (plan.baseUrl !== task.baseUrl || plan.version !== task.version || plan.caseTable?.definitionHash !== task.caseTable.definitionHash) errors.push('修复后环境/用例定义与修复前不一致')
  if (run.resultsSync?.table !== 'ok' || run.resultsSync?.results !== 'ok') errors.push('修复后批次尚未完成原表回写')
  // 不允许用 Healer 绕过审批：修复后批次含写操作时同样要有 write 审批记录。
  if (plan.mode === 'write' && run.approvals?.write?.decision !== 'approved') errors.push('修复后批次含写操作但没有 write 审批记录，不能验收')
  errors.push(...verifyRepairReport(read(path.join(newDir, 'results.json')), task.failedIds))
  const result = { at: new Date().toISOString(), originalRun: task.runId, repairedRun: option('run'), accepted: errors.length === 0, changed: changed.changed, errors }
  write(path.join(dir, 'repair-verification.json'), result)
  console.log(JSON.stringify(result, null, 2)); if (errors.length) process.exitCode = 1
} else throw new Error('命令：prepare --run <失败批次> --reason <人工判定>；verify --batch <修复任务目录> --run <新批次>')
