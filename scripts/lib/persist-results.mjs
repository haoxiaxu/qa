/**
 * 批次结果落盘的**唯一出口**。
 *
 * 为什么需要它：
 *   改造前 `sync-registry` 只在 qa-run 的 ARCHIVED 阶段调用，而 ARCHIVED 又要求
 *   release 审批；Excel 回填则是另一条人工命令。结果是「测试已经跑完，交付物还是旧的」。
 *   本模块把「结果 JSON + Excel 三列」收进同一次调用，供 qa-run 在 EVIDENCE 之后执行，
 *   与审批解耦。
 *
 * 职责边界：
 *   - 只写 `docs/results-<版本>.json` 与用例表的三列，不解析 Playwright 原始报告
 *     （归并规则只有 sync-registry 一处）；
 *   - 不判断门禁、不改 run.json，调用方负责把返回值记进批次记录；
 *   - Excel 失败不阻断：Python 缺失属环境问题，结果 JSON 已经落盘时应继续归档。
 *
 * 用法：
 *   import { persistResults } from './lib/persist-results.mjs'
 *   const sync = persistResults({ runId, version })
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { sha256 } from './flow-state.mjs'
import { runPython } from './python.mjs'
import { verifyCaseBinding } from './case-binding.mjs'
import { tablePath } from './case-source.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const DOCS = path.join(ROOT, 'docs')
const BACKFILL = path.join(ROOT, 'scripts', 'case-table', 'backfill_xlsx.py')

function hashIfExists(file) {
  return fs.existsSync(file) ? sha256(fs.readFileSync(file)) : ''
}

/** 同版本最新一份用例表；找不到返回空串 */
export function latestXlsx(version) {
  if (!fs.existsSync(DOCS)) return ''
  const prefix = `测试用例表-${version}-`
  const files = fs
    .readdirSync(DOCS)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.xlsx'))
    .sort()
  return files.length ? path.join(DOCS, files[files.length - 1]) : ''
}

/**
 * 回写一次批次结果。
 *
 * @param {object} opts
 * @param {string} opts.runId   批次号（sync-registry 按它找 reports/runs/<id>/results.json）
 * @param {string} opts.version 版本（决定 docs/results-<版本>.json 与用例表）
 * @param {string} [opts.xlsx]  指定用例表；缺省取同版本最新一份
 * @param {boolean} [opts.backfill] 是否回填 Excel，默认 true
 * @returns {{at:string,runId:string,version:string,results:'ok'|'failed',table:'ok'|'skipped'|'failed',changed:boolean,detail:string,tableDetail:string,xlsx:string}}
 */
export function persistResults({ runId, version, xlsx = '', binding, backfill = true, log = console.log } = {}) {
  const out = {
    at: new Date().toISOString(),
    runId,
    version,
    results: 'failed',
    table: 'skipped',
    changed: false,
    detail: '',
    tableDetail: '',
    xlsx: ''
  }

  const resultsFile = path.join(DOCS, `results-${version}.json`)
  const before = hashIfExists(resultsFile)

  // Bind registry interpretation to the same case snapshot used by Playwright.
  let executionTable
  try { executionTable = binding ? verifyCaseBinding(binding) : (xlsx || tablePath(version)) }
  catch (e) { out.detail = e.message; return out }
  const sync = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'sync-registry.mjs'), '--run', runId, '--version', version],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true, env: { ...process.env, CASE_TABLE: executionTable } }
  )
  const syncOut = `${sync.stdout || ''}${sync.stderr || ''}`.trim()
  if (syncOut) log(syncOut)

  if (sync.status !== 0) {
    out.detail = `结果回写失败：sync-registry 退出码 ${sync.status}`
    return out
  }
  out.results = 'ok'
  out.changed = hashIfExists(resultsFile) !== before
  out.detail = out.changed ? '结果文件已更新' : '结果文件已是最新'

  if (!backfill) {
    out.tableDetail = '本次以 --no-table 跳过'
    return out
  }

  let target
  try { target = binding ? verifyCaseBinding(binding, { target: true }) : (xlsx || tablePath(version)) }
  catch (e) { out.table = 'failed'; out.tableDetail = e.message; return out }
  if (!target || !fs.existsSync(target)) {
    out.table = 'failed'
    out.tableDetail = '本次执行的用例表不存在，无法回填'
    return out
  }

  const tableBefore = hashIfExists(target)
  try {
    const code = runPython(BACKFILL, ['--version', version, '--xlsx', target, '--run', runId,
      '--results', path.join(ROOT, 'reports', 'runs', runId, 'normalized-results.json'),
      ...(binding ? ['--expected-definition', binding.definitionHash, '--snapshot', binding.snapshot] : [])])
    if (code !== 0) {
      out.table = 'failed'
      out.tableDetail = `backfill_xlsx.py 退出码 ${code}`
      return out
    }
    out.table = 'ok'
    out.xlsx = path.relative(ROOT, target).split(path.sep).join('/')
    out.tableDetail = hashIfExists(target) !== tableBefore ? '用例表已更新' : '用例表内容无变化'
  } catch (e) {
    // Python / openpyxl 缺失属环境问题：结果 JSON 已落盘，不应阻断归档
    out.table = 'failed'
    out.tableDetail = e instanceof Error ? e.message : String(e)
  }
  return out
}
