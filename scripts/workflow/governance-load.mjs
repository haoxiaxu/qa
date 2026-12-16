/** 治理层共用的数据加载：任务资产、变更记录、版本快照。 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read } from './model.mjs'
import { readVersion } from './requirement-versions.mjs'
import { changeDirOf } from './change-report.mjs'

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const TASKS_ROOT = process.env.QA_TASK_ROOT || path.join(PROJECT_ROOT, 'reports', 'workflows')

export function taskDirOf(value) {
  if (!value) throw new Error('请传 --task <任务号|任务目录>')
  if (fs.existsSync(path.join(value, 'task.json'))) return path.resolve(value)
  const dir = path.join(TASKS_ROOT, value)
  if (!fs.existsSync(path.join(dir, 'task.json'))) throw new Error(`找不到任务 ${value}`)
  return dir
}

/**
 * 加载任务资产。
 *
 * 用例集有两份，必须分清：
 *   - models-executable.json：引擎真正能执行的用例（每条都有 assert.type）；
 *   - models.json：人工/模型产出的用例设计稿全集，大部分没有可机器校验的断言。
 *
 * 治理与回归计划必须以可执行清单为依据。engine.mjs 执行的是 task.approval.models，
 * 计划里出现清单外的用例会在执行前直接抛错（assertPlanExecutable 之后的用例表复验）；
 * 反过来，拿设计稿全集出计划，会让「选中 N 条」里混进一批根本跑不了的用例——
 * 1.8.1 的 reset181 任务就是 165 条设计稿对 37 条可执行，资产报告里
 * staleAssertions 正好是差出来的 128 条。
 *
 * 设计稿不会被丢掉：designCases / nonExecutableCaseIds 一并返回，
 * 报告可以如实说明「本次结论基于哪一份、另有多少条不可执行」。
 */
export const FORMAL_CASES_SOURCE = 'models-executable.json'
const EXECUTABLE_FILE = 'models-executable.json'

export function loadTaskAssets(task) {
  const dir = taskDirOf(task)
  const readIf = (name, fallback) => {
    const file = path.join(dir, name)
    return fs.existsSync(file) ? read(file) : fallback
  }
  const toCases = (value) => (Array.isArray(value) ? value : value?.models || [])
  const plan = readIf('plan.json', null)
  const executableFileExists = fs.existsSync(path.join(dir, EXECUTABLE_FILE))
  const executableCases = toCases(readIf(EXECUTABLE_FILE, null))
  const designCases = toCases(readIf('models.json', null))
  const useExecutable = executableCases.length > 0
  const cases = useExecutable ? executableCases : designCases
  const casesSource = useExecutable ? EXECUTABLE_FILE : designCases.length ? 'models.json' : ''
  // 差集以「可执行清单」为基准：空的可执行清单不能把设计稿全部洗成可执行。
  const executableIds = new Set(executableCases.map((item) => String(item?.id ?? '')).filter(Boolean))
  const nonExecutableCaseIds = designCases
    .map((item) => String(item?.id ?? ''))
    .filter((id) => id && !executableIds.has(id))
    .sort()
  const executableCasesEmpty = executableFileExists && executableCases.length === 0
  const coverageMap = readIf('coverage-map.json', null)
  const gapsFile = readIf('capability-gaps.json', { gaps: [] })
  const gaps = Array.isArray(gapsFile) ? gapsFile : gapsFile.gaps || []
  const scenarios = plan?.scenarios || []
  return {
    dir, task: readIf('task.json', {}), plan, cases, coverageMap, gaps, scenarios,
    // 用例集来源与差集：让「结论建立在哪份清单上」在报告里可查，不靠猜。
    casesSource,
    executableCases,
    designCases,
    nonExecutableCaseIds,
    casesDiverged: useExecutable && nonExecutableCaseIds.length > 0,
    executableFileExists,
    executableCasesEmpty
  }
}

/**
 * 用例集来源说明：给报告用的一句话，说明结论基于哪份清单、有多少条没纳入。
 * 没有可执行清单时明确告警——此时的结论来自设计稿，不能当作可执行回归范围。
 */
export function casesSourceNote(assets) {
  if (!assets?.casesSource) return ''
  const total = assets.cases.length
  if (assets.casesSource === 'models-executable.json') {
    const extra = (assets.nonExecutableCaseIds || []).length
    return extra
      ? `用例依据 models-executable.json（${total} 条可执行）；设计稿另有 ${extra} 条不可执行用例未纳入回归范围`
      : `用例依据 models-executable.json（${total} 条可执行）`
  }
  if (assets.executableCasesEmpty) {
    return `警告：models-executable.json 存在但为空，已回退读取 models.json 设计稿（${total} 条）；`
      + '正式回归计划会拒绝该回退，本结论不能当作可执行回归范围'
  }
  return `警告：任务没有 models-executable.json，用例依据 models.json 设计稿（${total} 条）；`
    + '其中没有 assert.type 的用例无法被引擎执行，本结论不能当作可执行回归范围'
}

function executableCaseProblems(cases, { approvedCaseIds = null } = {}) {
  const problems = []
  const seen = new Set()
  for (const testCase of cases || []) {
    const id = String(testCase?.id ?? '').trim()
    if (!id) { problems.push('存在缺少用例编号的条目'); continue }
    if (seen.has(id)) problems.push(`${id} 在可执行清单中重复出现`)
    seen.add(id)
    if (!testCase.assert || !testCase.assert.type) problems.push(`${id} 缺少 assert.type，不是可执行用例`)
    if (!Array.isArray(testCase.steps) || !testCase.steps.length) problems.push(`${id} 缺少执行步骤（steps 为空）`)
    if (!Array.isArray(testCase.expected) || !testCase.expected.length) problems.push(`${id} 缺少预期结果（expected 为空）`)
    if (approvedCaseIds && !approvedCaseIds.has(id)) problems.push(`${id} 不在 approved.xlsx 的审批清单中`)
  }
  return problems
}

/**
 * 正式回归计划门禁：必须来自 models-executable.json，且非空、每条都是真正可执行的用例。
 * 设计稿 models.json 只能用于资产诊断，不能冒充可执行用例，空的可执行清单也不能回退。
 */
export function assertFormalExecutableCases(assets, { approvedCaseIds = null, label = '正式回归计划' } = {}) {
  if (!assets) throw new Error(`${label}缺少任务资产`)
  if (assets.casesSource !== FORMAL_CASES_SOURCE) {
    const reason = assets.executableCasesEmpty
      ? 'models-executable.json 存在但为空（正式回归禁止回退到 models.json 设计稿）'
      : assets.casesSource === 'models.json'
        ? `只有 models.json 设计稿（${assets.designCases?.length || assets.cases?.length || 0} 条），缺少 models-executable.json`
        : '缺少 models-executable.json 可执行用例清单'
    throw new Error(`${label}必须使用 models-executable.json 可执行用例：${reason}`)
  }
  if (!assets.cases.length) throw new Error(`${label}的 models-executable.json 为空，不能生成空的可执行计划`)
  const problems = executableCaseProblems(assets.cases, { approvedCaseIds })
  if (problems.length) {
    throw new Error(`${label}存在不可执行或未获人工批准的用例：\n${problems.map((item) => `  - ${item}`).join('\n')}`)
  }
  return assets.cases
}

/** 计划内每条用例都必须在可执行清单中并有对应审批记录，避免生成批准后无法执行的计划。 */
export function assertPlanCasesExecutable(plan, assets, { approvedCaseIds = null, label = '正式回归计划' } = {}) {
  const selected = Array.isArray(plan?.selectedCaseIds) ? plan.selectedCaseIds : []
  const byId = new Map((assets?.executableCases || []).map((item) => [String(item?.id ?? ''), item]))
  const problems = []
  for (const id of selected) {
    const key = String(id)
    if (!byId.has(key)) {
      problems.push(`${key} 不在 models-executable.json 中，没有可执行资产`)
      continue
    }
    const testCase = byId.get(key)
    if (!testCase.assert || !testCase.assert.type) problems.push(`${key} 缺少 assert.type，不是可执行用例`)
    if (!Array.isArray(testCase.steps) || !testCase.steps.length) problems.push(`${key} 缺少执行步骤（steps 为空）`)
    if (!Array.isArray(testCase.expected) || !testCase.expected.length) problems.push(`${key} 缺少预期结果（expected 为空）`)
    if (approvedCaseIds && !approvedCaseIds.has(key)) problems.push(`${key} 不在 approved.xlsx 的审批清单中`)
  }
  if (problems.length) {
    throw new Error(`${label}存在不可执行或未获人工批准的计划用例：\n${problems.map((item) => `  - ${item}`).join('\n')}`)
  }
  return selected
}

export function loadChange(changeId) {
  const dir = changeDirOf(changeId)
  const manifestFile = path.join(dir, 'change-manifest.json')
  if (!fs.existsSync(manifestFile)) throw new Error(`变更记录不存在：${changeId}`)
  const graphFile = path.join(dir, 'impact-graph.json')
  if (!fs.existsSync(graphFile)) throw new Error(`变更缺少影响图：${changeId}`)
  return { dir, manifest: read(manifestFile), graph: read(graphFile),
    workbook: path.join(dir, '需求变更影响分析.xlsx') }
}

export function snapshotOf(versionId) {
  return readVersion(versionId)
}
