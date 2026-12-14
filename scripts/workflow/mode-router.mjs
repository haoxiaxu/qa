/**
 * 执行模式路由（U8）。
 *
 * 只产出建议，不修改 models.json 里已经审核的 executionMode。
 * 置信度必须来自可计算依据（历史执行次数、通过率、是否有脚本资产、验证契约是否可映射），
 * 不接受模型打分。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { UI_ACTION_NAMES, UI_REFS } from '../../config/ui-contract.mjs'

export const MODE_ROUTER_VERSION = '1'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const SCRIPT_KINDS = new Set([
  'visible', 'hidden', 'textEquals', 'textContains', 'valueEquals',
  'count', 'attributeEquals', 'urlEquals', 'urlContains'
])

const TASKS_ROOT = () => path.resolve(String(process.env.QA_TASK_ROOT || '').trim() || path.join(ROOT, 'reports', 'workflows'))

function text(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function taskDirOf(value) {
  if (!value) throw new Error('请传 --task <任务号|任务目录>')
  if (fs.existsSync(path.join(value, 'task.json'))) return path.resolve(value)
  const dir = path.join(TASKS_ROOT(), value)
  if (!fs.existsSync(path.join(dir, 'task.json'))) throw new Error(`找不到任务 ${value}`)
  return dir
}

export function modelsOf(dir) {
  const file = path.join(dir, 'models.json')
  const alt = path.join(dir, 'models-executable.json')
  const target = fs.existsSync(file) ? file : alt
  if (!fs.existsSync(target)) return []
  const parsed = JSON.parse(fs.readFileSync(target, 'utf8'))
  return Array.isArray(parsed) ? parsed : parsed.models || []
}

/** 读取任务下每个批次的 normalized-results.json；坏文件跳过并返回 warning */
export function runsOf(dir) {
  const runs = []
  const warnings = []
  const runRoot = path.join(dir, 'runs')
  if (!fs.existsSync(runRoot)) return { runs, warnings }
  for (const name of fs.readdirSync(runRoot)) {
    const file = path.join(runRoot, name, 'normalized-results.json')
    if (!fs.existsSync(file)) continue
    try {
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
      runs.push({ runId: doc.runId || name, cases: doc.cases || {} })
    } catch (error) {
      warnings.push(`批次 ${name} 的 normalized-results.json 不可读：${error.message}`)
    }
  }
  return { runs, warnings }
}

/**
 * 跨任务历史。新版本通常新建任务目录，只看当前任务永远等不到「重复执行 ≥2 次」；
 * 只扫描最近若干个任务、只取需要的用例编号，避免每次路由把整棵报告目录读一遍。
 */
export function historyRuns({ excludeDir = '', caseIds = [], limit = 20 } = {}) {
  const runs = []
  const warnings = []
  const root = TASKS_ROOT()
  if (!fs.existsSync(root)) return { runs, warnings }
  const wanted = new Set(caseIds.map(String))
  const dirs = fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(root, entry.name))
    .filter((dir) => path.resolve(dir) !== path.resolve(excludeDir))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
    .slice(0, limit)
  for (const dir of dirs) {
    const loaded = runsOf(dir)
    warnings.push(...loaded.warnings)
    for (const run of loaded.runs) {
      const picked = Object.fromEntries(Object.entries(run.cases || {}).filter(([id]) => !wanted.size || wanted.has(id)))
      if (Object.keys(picked).length) runs.push({ ...run, taskId: path.basename(dir), cases: picked })
    }
  }
  return { runs, warnings }
}

/** 验证契约是否具备转 Script 的最小条件：kind 有实现，targetHint 是已注册 ref/动作 */
export function scriptMappable(testCase) {
  const expected = testCase?.expected || []
  const steps = testCase?.steps || []
  if (!expected.length || !steps.length) return { ok: false, reason: '缺少结构化步骤或预期' }
  for (const step of steps) {
    const action = text(step.action)
    const byName = text(step.text)
    if (!UI_ACTION_NAMES.includes(action) && !UI_ACTION_NAMES.includes(byName)) {
      return { ok: false, reason: `步骤「${byName || step.id}」没有已注册的 Script action` }
    }
  }
  for (const item of expected) {
    const verification = item.verification
    if (!verification || !SCRIPT_KINDS.has(verification.kind)) {
      return { ok: false, reason: `预期「${item.id}」的 ${verification?.kind || '(无)'} 没有 Script 谓词` }
    }
    if (verification.requiresReload) {
      return { ok: false, reason: `预期「${item.id}」requiresReload 需要刷新步骤，当前映射不支持` }
    }
    if (['urlEquals', 'urlContains'].includes(verification.kind)) continue
    if (!UI_REFS.includes(text(verification.targetHint))) {
      return { ok: false, reason: `预期「${item.id}」的 targetHint「${verification.targetHint || '(空)'}」不是已注册 ref` }
    }
  }
  return { ok: true, reason: '' }
}

/**
 * 单条建议。历史 = 该用例在各批次 normalized-results 中的记录。
 * 规则顺序固定，避免「有脚本资产但被判成 manual」这类互相覆盖。
 */
export function suggestMode(testCase, { runs = [], scriptAssets = {} } = {}) {
  const history = runs.map((run) => run.cases?.[testCase.id]).filter(Boolean)
  const attempts = history.length
  const passes = history.filter((item) => item.result === 'PASS').length
  const passRate = attempts ? passes / attempts : 0
  const mappable = scriptMappable(testCase)
  const asset = text(scriptAssets[testCase.id])
  const current = testCase.executionMode || 'script'
  let suggested = 'agent'
  let reason = ''
  let confidence = 0

  if (current === 'manual' || ['visual', 'track'].includes(testCase.tier)) {
    suggested = 'manual'
    reason = current === 'manual' ? '当前用例已声明为人工执行' : '视觉/埋点类预期无法由浏览器脚本稳定判定'
    confidence = 0.9
  } else if (asset) {
    suggested = 'script'
    reason = `已有脚本资产：${asset}`
    confidence = Math.min(0.95, 0.7 + Math.min(attempts, 3) * 0.05 + passRate * 0.1)
  } else if (mappable.ok && attempts >= 2 && passRate >= 0.8) {
    suggested = 'script'
    reason = `验证契约可映射，且已重复执行 ${attempts} 次、通过率 ${Math.round(passRate * 100)}%`
    confidence = Math.min(0.95, 0.55 + Math.min(attempts, 4) * 0.06 + passRate * 0.2)
  } else if (current === 'script') {
    suggested = 'script'
    reason = '当前已是脚本模式，没有足够证据支持改回 Agent'
    confidence = 0.6
  } else if (attempts === 0) {
    suggested = 'agent'
    reason = '没有历史执行记录，按新页面/新功能先走 Agent 探索'
    confidence = 0.6
  } else {
    suggested = 'agent'
    reason = mappable.ok
      ? `历史执行 ${attempts} 次、通过率 ${Math.round(passRate * 100)}%，未达到稳定脚本门槛`
      : `暂不转 Script：${mappable.reason}`
    confidence = Math.min(0.85, 0.45 + Math.min(attempts, 4) * 0.05 + passRate * 0.1)
  }

  return {
    caseId: testCase.id,
    currentMode: current,
    suggestedMode: suggested,
    reason,
    confidence: Math.round(confidence * 100) / 100,
    needsReview: true,
    evidence: { attempts, passes, passRate: Math.round(passRate * 100) / 100, scriptAsset: asset || null, mappable: mappable.ok }
  }
}

export function routeModes({ cases = [], runs = [], scriptAssets = {} } = {}) {
  const suggestions = cases.map((testCase) => suggestMode(testCase, { runs, scriptAssets }))
  return {
    version: MODE_ROUTER_VERSION,
    generatedAt: new Date().toISOString(),
    suggestions,
    summary: {
      total: suggestions.length,
      script: suggestions.filter((item) => item.suggestedMode === 'script').length,
      agent: suggestions.filter((item) => item.suggestedMode === 'agent').length,
      manual: suggestions.filter((item) => item.suggestedMode === 'manual').length
    }
  }
}

export function main(argv = process.argv.slice(2)) {
  const options = {}
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--json') options.json = true
    else if (['--task', '--out', '--script-assets'].includes(flag)) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${flag} 缺少值`)
      options[flag.slice(2)] = argv[++i]
    } else throw new Error(`未知参数：${flag}`)
  }
  const dir = taskDirOf(options.task)
  const cases = modelsOf(dir)
  const current = runsOf(dir)
  const history = historyRuns({ excludeDir: dir, caseIds: cases.map((item) => item.id) })
  const runs = [...current.runs, ...history.runs]
  const scriptAssets = options['script-assets']
    ? JSON.parse(fs.readFileSync(options['script-assets'], 'utf8'))
    : {}
  const result = routeModes({ cases, runs, scriptAssets })
  result.evidence = { currentRuns: current.runs.length, historyRuns: history.runs.length }
  for (const warning of [...current.warnings, ...history.warnings]) console.error(`警告：${warning}`)
  const out = options.out || path.join(dir, 'mode-suggestions.json')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify({ out, ...result.summary }))
  return result
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
