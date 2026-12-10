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

export function loadTaskAssets(task) {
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
  const scenarios = plan?.scenarios || []
  return { dir, task: readIf('task.json', {}), plan, cases, coverageMap, gaps, scenarios }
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
