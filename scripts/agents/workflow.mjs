/**
 * 官方 Planner / Generator 的**可选**辅助开发任务包。
 *
 * 这个入口不在正式测试生产流程里：
 *   - 正式流程只有 qa:start / qa:continue / qa:revise（AI 阶段直连 DeepSeek），
 *     失败修复只有 Diagnosis Engine + directRepair；
 *   - 这里只负责把「需求 + 现有用例 + 能力契约」冻结成任务包，交给人工触发的官方 Agent；
 *   - 产出必须人工确认，不会自动写入审核表，也不会被正式流程读取。
 *
 * 命令：
 *   npm run agents:plan -- --task <工作流任务号> --req REQ-xxx[,REQ-yyy]
 *   npm run agents:plan -- --index <index.json> --table <cases.xlsx> --req REQ-xxx
 *   npm run agents:generate -- --batch reports/agents/<任务目录>
 *
 * `--task` 复用 qa:start 生成的任务目录（index.json + 审核表），因此新业务模块
 * 不需要先维护全局 docs/requirements/index.json 就能做页面探索。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validatePlan } from '../lib/agent-contract.mjs'
import { loadCaseFile, tablePath } from '../lib/case-source.mjs'
import { definitionHash, verifyCaseBinding } from '../lib/case-binding.mjs'
import { UI_REFS, UI_ACTION_NAMES } from '../../config/ui-contract.mjs'
import { ORACLE_TYPES } from '../../config/oracles.mjs'
import { EXPECT_PREDICATES } from '../../config/expects.mjs'
import { referenceProviders, CASE_ENV_KEYS } from '../../src/data/references.mjs'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2), command = args[0]
const option = (name) => { const i = args.indexOf('--' + name); return i < 0 ? '' : args[i + 1] || '' }
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const fail = (message) => { throw new Error(message) }
const inside = (p) => { const absolute = path.resolve(ROOT, p), relative = path.relative(ROOT, absolute); if (relative.startsWith('..') || path.isAbsolute(relative)) fail('任务目录必须位于工程内'); return absolute }

/** 任务包统一标记：可选、非正式、必须人工确认。 */
const BOUNDARY = {
  mode: 'dev-assist',
  production: false,
  humanConfirmation: true,
  note: '官方 Agent 辅助开发，不属于 qa:start / qa:continue / qa:revise 正式流程；产出不自动进入审核表。'
}

function workflowTaskDir(id) {
  if (!/^[\w-]+$/.test(id || '')) fail('任务编号非法')
  const dir = path.join(ROOT, 'reports/workflows', id)
  if (!fs.existsSync(path.join(dir, 'task.json'))) fail(`找不到工作流任务 ${id}`)
  return dir
}

/**
 * 需求索引与用例表来源。
 *
 * 优先级：--task（工作流任务目录）> --index / --table 显式路径 > 全局索引 + 版本用例表。
 * 全局索引已随 1.8 三页面改造下线时，报错里要直接给出可执行的三条出路。
 */
function resolveSources() {
  const task = option('task')
  if (task) {
    const dir = workflowTaskDir(task)
    const index = path.join(dir, 'index.json')
    if (!fs.existsSync(index)) fail(`任务 ${task} 没有 index.json；请先跑 qa:start 完成需求导入`)
    const table = ['approved.xlsx', 'review.xlsx'].map((name) => path.join(dir, name)).find((file) => fs.existsSync(file))
    if (!table) fail(`任务 ${task} 没有审核表（approved.xlsx / review.xlsx）；请先跑 qa:start 或 qa:revise`)
    return { index, table, task: dir }
  }
  const indexArg = option('index') || String(process.env.QA_REQUIREMENT_INDEX || '').trim()
  const tableArg = option('table') || String(process.env.CASE_TABLE || '').trim()
  const index = indexArg ? path.resolve(ROOT, indexArg) : path.join(ROOT, 'docs/requirements/index.json')
  if (!fs.existsSync(index)) {
    fail('缺少需求索引。三种做法：\n'
      + '  1) 复用工作流任务：npm run agents:plan -- --task <任务号> --req REQ-xxx\n'
      + '  2) 指定索引与用例表：--index <index.json> --table <cases.xlsx>\n'
      + '  3) 重建全局索引：npm run req:index（写入 docs/requirements/index.json）')
  }
  return { index, table: tableArg ? path.resolve(ROOT, tableArg) : tablePath('1.8.1'), task: '' }
}

/** 把当前用例表冻结进任务包：Planner 看到的是快照，不是会被随手改的原表。 */
function bindTable(source, dir) {
  const expected = definitionHash(source)
  const snapshot = path.join(dir, 'cases.xlsx')
  fs.copyFileSync(source, snapshot)
  if (definitionHash(snapshot) !== expected) fail('创建快照期间用例表发生变化，请重新生成任务包')
  return { source, snapshot, definitionHash: expected }
}

function request(dir, role, task, usage) {
  fs.writeFileSync(path.join(dir, 'task.json'), JSON.stringify(task, null, 2) + '\n')
  const label = role === 'planner' ? '页面探索与流程摸底' : 'Page Object / UI Action / Oracle / 测试代码辅助开发'
  fs.writeFileSync(path.join(dir, 'request.md'), [
    `[可选·辅助开发] 官方 Playwright ${role} 任务包（${label}）`,
    '',
    '这不属于正式测试生产流程。正式流程只有：',
    '  npm run qa:start  /  npm run qa:continue  /  npm run qa:revise',
    '正式流程里的 AI 阶段直连 DeepSeek，失败自动修复只有 Diagnosis Engine + directRepair。',
    '',
    `交给官方 Agent：playwright_test_${role}`,
    usage,
    '',
    '边界：',
    '  - 产出必须人工确认后才可采纳，不自动写入审核表或正式用例资产；',
    '  - 生成代码必须进入独立分支，不允许直接覆盖正式测试代码；',
    '  - 必须通过 tsc / 契约检查 / Playwright 测试才算可用。',
    '',
    `任务目录：${dir}`
  ].join('\n') + '\n')
  console.log(`上下文包：${dir}\n可选辅助开发任务包已生成，产出需人工确认；正式流程请用 qa:start / qa:continue。`)
  if (args.includes('--execute')) {
    throw new Error('agents:* --execute 已停用：正式流程全量直连 DeepSeek。要执行官方 Agent，请在自己的 Agent 客户端里加载 playwright_test_* 定义；正式测试用 npm run qa:start / qa:continue。')
  }
}

if (command === 'plan') {
  const ids = option('req').split(',').map((id) => id.trim()).filter(Boolean)
  if (!ids.length) fail('用法：npm run agents:plan -- (--task <任务号> | --index <index.json> --table <cases.xlsx>) --req REQ-331-01[,REQ-...]')
  const sources = resolveSources()
  const index = read(sources.index)
  const requirements = (index.requirements || []).filter((r) => ids.includes(r.id))
  if (requirements.length !== new Set(ids).size) fail('存在未知需求编号')
  if (!fs.existsSync(sources.table)) fail(`用例表不存在：${sources.table}`)
  const dir = path.join(ROOT, 'reports/agents', `${Date.now()}-plan`)
  let cases
  try { cases = loadCaseFile({ file: sources.table }).cases.filter((c) => c.reqs.some((r) => ids.includes(r))) } catch (error) {
    fail(`用例表无法严格读取：${String(error.message || error).split('\n')[0]}\n`
      + 'Planner 任务包只接受与模型定义一致的审核表；先 qa:revise 重新编译，或换一张合规的表（--table）。')
  }
  fs.mkdirSync(dir, { recursive: true })
  const providers = referenceProviders()
  const task = {
    schemaVersion: 1, stage: 'planner', boundary: BOUNDARY,
    requirements,
    cases: cases.map((c) => ({ id: c.id, title: c.title, dimension: c.dimension, assertType: c.assert?.type })),
    sourceTable: sources.table, sourceTask: sources.task || null, caseTable: bindTable(sources.table, dir),
    contract: { refs: UI_REFS, actions: UI_ACTION_NAMES, oracles: ORACLE_TYPES, predicates: EXPECT_PREDICATES, dataKeys: { CORPUS: Object.keys(providers.CORPUS), PARAM: Object.keys(providers.PARAM), SAMPLE: Object.keys(providers.SAMPLE), ENV: CASE_ENV_KEYS } },
    allowWrite: false
  }
  request(dir, 'planner', task, `产出 plan.json 到本目录后，人工确认场景与观察证据，再执行：npm run agents:generate -- --batch ${dir}`)
} else if (command === 'generate') {
  const dir = inside(option('batch') || fail('缺少 --batch <Planner任务目录>'))
  const task = read(path.join(dir, 'task.json'))
  if (!['planner', 'generator'].includes(task.stage)) fail('任务阶段不允许生成')
  verifyCaseBinding(task.caseTable)
  verifyCaseBinding(task.caseTable, { target: true })
  const plan = validatePlan(read(path.join(dir, 'plan.json')), task.requirements.map((r) => r.id))
  fs.copyFileSync(path.join(ROOT, 'agents/policies/generator.md'), path.join(dir, 'prompt.md'))
  request(dir, 'generator', { ...task, stage: 'generator', plan, requirements: task.requirements },
    `产出 schemaVersion 2 草稿到本目录后，走 ai:validate → ai:merge（默认 dry-run）由人工决定是否入表；不要直接覆盖正式测试代码。`)
} else fail('命令：plan --task <任务号> | --index/--table --req <需求编号>；generate --batch <任务目录>')
