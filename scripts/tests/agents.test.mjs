import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { resolvePython } from '../lib/python.mjs'
import { validatePlan, healerPreconditions, conflictingWorkflowTasks, PLAN_DIMENSIONS } from '../lib/agent-contract.mjs'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const run = (file, args = [], env = {}) => spawnSync(process.execPath, [file, ...args], { cwd: ROOT, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
const temp = () => fs.mkdtempSync(path.join(ROOT, '.tmp-verify/agents-'))
const agentFile = (root, name) => path.join(root, '.codex/agents', `playwright_test_${name}.toml`)

/** 用 Python 的 tomllib 解析官方生成的 TOML：只有真正能被 Codex 读到的定义才算装好。 */
function parseAgent(file) {
  const python = resolvePython()
  const parsed = spawnSync(python.cmd, [...python.pre, '-c', 'import tomllib,json,sys;print(json.dumps(tomllib.load(open(sys.argv[1],"rb"))))', file], { encoding: 'utf8', windowsHide: true })
  assert.equal(parsed.status, 0, parsed.stderr)
  return JSON.parse(parsed.stdout)
}

test('官方 Agent 可按角色独立安装，且 --with-healer 保持旧行为', () => {
  const plain = temp()
  let result = run('scripts/agents/install.mjs', ['--output', plain])
  assert.equal(result.status, 0, result.stderr)
  assert.ok(fs.existsSync(agentFile(plain, 'planner')))
  assert.ok(fs.existsSync(agentFile(plain, 'generator')))
  assert.equal(fs.existsSync(agentFile(plain, 'healer')), false, '默认安装不应启用 Healer')
  assert.match(result.stdout, /可选辅助开发工具/)
  assert.match(result.stdout, /不会启动这些 Agent/)

  const healerOnly = temp()
  result = run('scripts/agents/install.mjs', ['--output', healerOnly, '--only', 'healer'])
  assert.equal(result.status, 0, result.stderr)
  assert.ok(fs.existsSync(agentFile(healerOnly, 'healer')))
  assert.equal(fs.existsSync(agentFile(healerOnly, 'planner')), false)
  assert.equal(fs.existsSync(agentFile(healerOnly, 'generator')), false)

  const all = temp()
  result = run('scripts/agents/install.mjs', ['--output', all, '--with-healer'])
  assert.equal(result.status, 0, result.stderr)
  for (const name of ['planner', 'generator', 'healer']) {
    const agent = parseAgent(agentFile(all, name))
    const server = agent.mcp_servers['playwright-test']
    assert.match(agent.developer_instructions, /Repository.*contract/)
    assert.ok(server.args.includes(path.join(ROOT, 'playwright.agents.config.ts')))
    assert.equal(server.env.DOTENV_CONFIG_PATH, path.join(ROOT, '.env'))
    assert.ok(server.enabled_tools.length)
  }
  const bad = run('scripts/agents/install.mjs', ['--output', all, '--only', 'unknown'])
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /未知角色/)
})

test('Planner 规划契约：缺观察证据、未知需求、缺维度都不能进入生成', () => {
  const ids = ['REQ-331-01']
  const scenario = { reqs: ids, dimension: 'positive', title: '取消确认', steps: ['打开详情', '取消'], expected: ['弹窗关闭'], observed: ['/achievementfair/detail，弹窗有取消按钮'] }
  assert.deepEqual(validatePlan({ schemaVersion: 1, scenarios: [scenario] }, ids).scenarios.length, 1)
  assert.throws(() => validatePlan({ schemaVersion: 1, scenarios: [{ ...scenario, observed: [] }] }, ids), /真实观察/)
  assert.throws(() => validatePlan({ schemaVersion: 1, scenarios: [{ ...scenario, reqs: ['REQ-999-99'] }] }, ids), /未知需求/)
  assert.throws(() => validatePlan({ schemaVersion: 1, scenarios: [{ ...scenario, dimension: undefined }] }, ids), /显式测试维度/)
  assert.throws(() => validatePlan({ schemaVersion: 1, scenarios: [scenario, scenario] }, [...ids, 'REQ-331-02']), /规划遗漏需求/)
  assert.ok(PLAN_DIMENSIONS.includes('permission'))
})

test('缺少需求索引时直接给出 --task / --index / req:index 三条出路', () => {
  const missing = path.join(temp(), 'index.json')
  const result = run('scripts/agents/workflow.mjs', ['plan', '--req', 'REQ-331-01'], { QA_REQUIREMENT_INDEX: missing, CASE_TABLE: '' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /--task/)
  assert.match(result.stderr, /--index/)
  assert.match(result.stderr, /req:index/)
  const noTask = run('scripts/agents/workflow.mjs', ['plan', '--task', 'no-such-task', '--req', 'REQ-331-01'])
  assert.notEqual(noTask.status, 0)
  assert.match(noTask.stderr, /找不到工作流任务/)
})

test('Healer 前置：必须有人工判定、写批次必须有审批、修复前批次必须已执行', () => {
  const plan = { runId: '20261210-120000', mode: 'write', caseTable: { definitionHash: 'h' } }
  const errors = healerPreconditions({ plan, run: { state: 'COMPLETED', approvals: {} }, triage: '' })
  assert.ok(errors.some((e) => /write 审批/.test(e)))
  assert.ok(errors.some((e) => /--reason/.test(e)))
  assert.deepEqual(healerPreconditions({ plan, run: { state: 'COMPLETED', approvals: { write: { decision: 'approved' } } }, triage: '定位器失效，非产品缺陷' }), [])
  assert.ok(healerPreconditions({ plan: { mode: 'read' }, run: { state: 'AWAITING_APPROVAL', approvals: {} }, triage: 'x' }).some((e) => /尚未执行/.test(e)))
  assert.ok(healerPreconditions({ plan: {}, run: null, triage: 'x' }).length === 2)
})

test('官方 Healer 不与 directRepair 并行修复同一批失败用例', () => {
  const tasks = [
    { id: 'task-a', state: 'REPAIRING', caseIds: ['AI-001', 'AI-002'] },
    { id: 'task-b', state: 'AWAITING_REVIEW', caseIds: ['AI-003'] },
    { id: 'task-c', state: 'EXECUTING', caseIds: ['MARKET-001'] }
  ]
  const conflicts = conflictingWorkflowTasks(tasks, ['AI-002', 'AI-003'])
  assert.deepEqual(conflicts.map((c) => c.id), ['task-a'])
  assert.deepEqual(conflicts[0].overlap, ['AI-002'])
  assert.deepEqual(conflictingWorkflowTasks(tasks, []), [])
})

test('正式工作流入口不引用官方 Agent：执行不会意外启动 Planner/Generator/Healer', () => {
  const files = fs.readdirSync(path.join(ROOT, 'scripts/workflow')).filter((name) => name.endsWith('.mjs'))
  files.push('../qa-run.mjs', '../run-batch.mjs')
  const forbidden = [/init-agents/, /playwright_test_/, /\.codex\/agents/, /scripts\/agents\//]
  for (const name of files) {
    const file = path.join(ROOT, 'scripts/workflow', name)
    if (!fs.existsSync(file)) continue
    const source = fs.readFileSync(file, 'utf8')
    for (const pattern of forbidden) assert.doesNotMatch(source, pattern, `${path.relative(ROOT, file)} 不应依赖官方 Agent`)
  }
  // 正式入口只暴露三条命令；官方 Agent 的任务包入口不在其中。
  const cli = fs.readFileSync(path.join(ROOT, 'scripts/workflow/cli.mjs'), 'utf8')
  for (const command of ['qa:start', 'qa:continue', 'qa:revise']) assert.match(cli, new RegExp(command.replace(':', '\\:')), `帮助文案应保留 ${command}`)
})
