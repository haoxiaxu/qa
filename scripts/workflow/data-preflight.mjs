/**
 * 数据就绪预检（U4）。
 *
 * 解决的问题：样本不足会让用例失败，但失败结果看起来像产品缺陷。
 * 这里在开浏览器之前拿到**实际可用数量**，不足就 BLOCKED，绝不进入执行、也绝不记成 FAIL。
 *
 * 数据来源只有三种，全部是显式提供的真实数据：
 *   1) 任务目录 samples.json（{"SAMPLE-001":{"kind":"collection","items":[...]}}）
 *   2) 环境变量 QA_SAMPLE_FILE 指向的 JSON
 *   3) 现有受控引用 $SAMPLE.main / $CORPUS.xxx 等（referenceProviders，无数据库访问）
 *
 * 不引入 SQL；不允许模型生成查询；提供器键存在 != 数据足够——必须按 items 实际计数。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeDataRefs, isObject, SAMPLE_KINDS } from '../../config/samples.mjs'
import { referenceProviders } from '../../src/data/references.mjs'
import { resolveReferences } from '../../src/domain/references.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tasksRoot = () => path.resolve(String(process.env.QA_TASK_ROOT || '').trim() || path.join(ROOT, 'reports/workflows'))

function readPoolFile(file, warnings) {
  if (!file || !fs.existsSync(file)) return {}
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (Array.isArray(doc)) {
      return Object.fromEntries(doc.filter((item) => isObject(item) && item.id).map((item) => [String(item.id), item]))
    }
    if (!isObject(doc)) throw new Error('顶层必须是对象或数组')
    return isObject(doc.items) ? doc.items : doc
  } catch (error) {
    warnings.push(`数据样本文件不可用（${path.basename(file)}）：${error.message}`)
    return {}
  }
}

/** 任务级样本池：samples.json + QA_SAMPLE_FILE。文件坏了只告警，不伪造数据。 */
export function loadSamplePools({ dir = '', env = process.env, warnings = [] } = {}) {
  const pools = new Map()
  const files = [dir ? path.join(dir, 'samples.json') : '', String(env.QA_SAMPLE_FILE || '').trim()]
    .filter(Boolean)
    .map((file) => (path.isAbsolute(file) ? file : path.resolve(ROOT, file)))
  for (const file of files) {
    for (const [id, value] of Object.entries(readPoolFile(file, warnings))) {
      if (!pools.has(id)) pools.set(id, { value, source: path.basename(file) })
    }
  }
  return pools
}

function providerOf(id, pools, env) {
  const key = String(id || '')
  if (pools.has(key)) return { ok: true, value: pools.get(key).value, source: pools.get(key).source }
  if (key.startsWith('$')) {
    try {
      const value = resolveReferences(key, referenceProviders())
      return { ok: true, value, source: 'referenceProviders' }
    } catch (error) {
      return { ok: false, reason: error.message, source: 'referenceProviders' }
    }
  }
  return { ok: false, reason: `引用不存在：${key}（任务 samples.json、QA_SAMPLE_FILE 与受控引用中均未找到）`, source: '' }
}

function interpret(kind, raw) {
  if (isObject(raw) && raw.kind && raw.kind !== kind) {
    return { ok: false, reason: `提供器登记为 ${raw.kind}，用例要求 ${kind}` }
  }
  if (kind === 'collection') {
    const items = Array.isArray(raw) ? raw : (isObject(raw) && Array.isArray(raw.items) ? raw.items : null)
    return items ? { ok: true, items } : { ok: false, reason: '提供器返回的不是集合（需要数组或 {items: []}）' }
  }
  if (kind === 'record') {
    const value = isObject(raw) && Array.isArray(raw.items)
      ? (raw.items.length === 1 ? raw.items[0] : null)
      : raw
    if (value === null) return { ok: false, reason: `提供器返回 ${raw.items.length} 条记录，不是单条` }
    if (!isObject(value) || Array.isArray(value)) return { ok: false, reason: '提供器返回的不是单条记录（需要对象）' }
    return { ok: true, items: [value] }
  }
  if (kind === 'field') {
    if (isObject(raw) || Array.isArray(raw) || raw === undefined || raw === null || String(raw).trim() === '') {
      return { ok: false, reason: '提供器没有可用的字段值' }
    }
    return { ok: true, items: [raw] }
  }
  return { ok: false, reason: `kind 不合法：${kind}` }
}

function missingFieldsOf(items, fields) {
  if (!fields.length) return []
  return fields.filter((field) => items.some((item) => {
    if (!isObject(item)) return true
    const value = item[field]
    return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
  }))
}

/** 检查一条用例的数据引用，返回逐引用结果。配置非法也落 BLOCKED，不抛穿主流程。 */
export function checkCaseData(testCase, { pools, env = process.env } = {}) {
  let refs
  try {
    refs = normalizeDataRefs(testCase?.dataRefs)
  } catch (error) {
    return [{ caseId: testCase?.id || '', referenceId: '', kind: '', expectedCount: null, actualCount: 0,
      missingFields: [], status: 'BLOCKED', reason: `dataRefs 配置非法：${error.message}` }]
  }
  const checks = []
  for (const ref of refs) {
    const entry = { caseId: testCase.id, referenceId: ref.id, kind: ref.kind, expectedCount: ref.expect.minCount,
      actualCount: 0, missingFields: [], status: 'READY', reason: '', source: '' }
    const provider = providerOf(ref.id, pools, env)
    entry.source = provider.source
    if (!provider.ok) {
      entry.status = 'BLOCKED'
      entry.reason = provider.reason
      checks.push(entry)
      continue
    }
    if (!SAMPLE_KINDS.includes(ref.kind)) {
      entry.status = 'BLOCKED'
      entry.reason = `kind 不合法：${ref.kind}`
      checks.push(entry)
      continue
    }
    const data = interpret(ref.kind, provider.value)
    if (!data.ok) {
      entry.status = 'BLOCKED'
      entry.reason = `数据提供器不可用：${data.reason}`
      checks.push(entry)
      continue
    }
    entry.actualCount = data.items.length
    entry.missingFields = missingFieldsOf(data.items, ref.expect.fields)
    const problems = []
    if (entry.actualCount < ref.expect.minCount) {
      problems.push(`样本不足：期望至少 ${ref.expect.minCount} 条，实际 ${entry.actualCount} 条`)
    }
    if (entry.missingFields.length) problems.push(`缺少必需字段：${entry.missingFields.join('、')}`)
    if (problems.length) {
      entry.status = 'BLOCKED'
      entry.reason = problems.join('；')
    } else {
      entry.reason = `数据充足（实际 ${entry.actualCount} 条）`
    }
    checks.push(entry)
  }
  return checks
}

/**
 * 任务级数据预检。没有配置 dataRefs 时不写文件、不返回阻塞项，旧用例行为不变。
 */
export function dataPreflight({ dir, cases = [], env = process.env } = {}) {
  const warnings = []
  const pools = loadSamplePools({ dir, env, warnings })
  const checks = []
  for (const testCase of cases) {
    if (!Array.isArray(testCase?.dataRefs) || !testCase.dataRefs.length) continue
    checks.push(...checkCaseData(testCase, { pools, env }))
  }
  const blocked = {}
  for (const check of checks) {
    if (check.status !== 'BLOCKED') continue
    const entry = blocked[check.caseId] || { reasons: [] }
    entry.reasons.push(check.referenceId ? `${check.referenceId}：${check.reason}` : check.reason)
    blocked[check.caseId] = entry
  }
  const result = { schemaVersion: 1, generatedAt: new Date().toISOString(), taskId: dir ? path.basename(dir) : '',
    checks, blocked, warnings }
  if (checks.length && dir) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'data-readiness.json'), `${JSON.stringify(result, null, 2)}\n`)
  }
  return result
}

function taskDirOf(id) {
  if (!/^[\w-]+$/.test(id || '')) throw new Error('任务编号非法')
  const dir = path.join(tasksRoot(), id)
  if (!fs.existsSync(path.join(dir, 'task.json'))) throw new Error(`找不到任务 ${id}`)
  return dir
}

export function main(argv = process.argv.slice(2)) {
  const options = {}
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--strict') options.strict = true
    else if (['--task', '--samples', '--out'].includes(flag)) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${flag} 缺少值`)
      options[flag.slice(2)] = argv[++i]
    } else throw new Error(`未知参数：${flag}`)
  }
  if (!options.task) throw new Error('必须指定 --task <任务号>')
  const dir = taskDirOf(options.task)
  const cases = JSON.parse(fs.readFileSync(path.join(dir, 'models.json'), 'utf8'))
  const env = { ...process.env, ...(options.samples ? { QA_SAMPLE_FILE: options.samples } : {}) }
  const result = dataPreflight({ dir, cases, env })
  const out = options.out || path.join(dir, 'data-readiness.json')
  fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify({ taskId: options.task, checks: result.checks.length,
    blocked: Object.keys(result.blocked).length, warnings: result.warnings.length }))
  if (options.strict && Object.keys(result.blocked).length) {
    for (const [caseId, item] of Object.entries(result.blocked)) console.error(`BLOCKED ${caseId}：${item.reasons.join('；')}`)
    process.exitCode = 1
  }
  return result
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (error) { console.error(`data-preflight 失败：${error.message}`); process.exitCode = 1 }
}
