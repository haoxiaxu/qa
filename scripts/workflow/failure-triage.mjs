/**
 * PR 6B：失败智能归因、重复缺陷聚类与 Flaky 识别。
 *
 * 核心口径：
 *   - 分类必须结合「实际错误 + 断言 + 页面 URL/DOM + Console + Network + API 响应 +
 *     前置检查 + 历史执行」，绝不只看错误文本；
 *   - 证据不足一律 UNKNOWN；没有证据不能认定 PRODUCT；低置信度必须人工审核；
 *   - UNKNOWN 不自动归入已知缺陷；人工可推翻 AI 分类，但建议与历史都保留；
 *   - 失败指纹含归一化错误 + 页面 + 动作 + 断言类型 + 业务规则，避免相似文本被错误合并；
 *   - Flaky 至少 3 次独立执行且 PASS/FAIL 混合，环境或数据变化时不判；
 *   - 重跑成功不删除第一次失败记录（本模块只读历史，从不删记录）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { read, write, digest } from './model.mjs'
import { runPythonJson } from '../lib/python.mjs'
import { evidenceCategory } from './run-manifest.mjs'

const text = (value) => String(value ?? '').trim()
const stamp = () => new Date().toISOString()
const XLSX = 'scripts/workflow/quality_xlsx.py'

export const FAILURE_CLASSES = Object.freeze({
  PRODUCT: '产品功能缺陷', AUTOMATION: '自动化脚本或定位问题', TEST_CASE: '测试用例本身的问题',
  ENVIRONMENT: '测试环境问题', TEST_DATA: '测试数据问题', DEPENDENCY: '外部依赖问题',
  FLAKY: '不稳定测试', UNKNOWN: '证据不足，无法判断'
})

export const EVIDENCE_KINDS = Object.freeze(['error', 'assertion', 'pageSnapshot', 'pageUrl', 'dom',
  'console', 'network', 'apiResponse', 'preflight', 'history'])

const LOCATOR = /locator|strict mode violation|resolved to 0 elements|element is not|element\(s\) not found|等待.*定位|选择器/i
const NETWORK = /net::|ECONNREFUSED|ENOTFOUND|socket hang up|fetch failed|ERR_CONNECTION|502|503|504|gateway/i
const DATA = /样本缺失|数据不存在|记录不存在|记录 ID|缺少样本|fixture|测试数据|数据失效|no such record/i
const DEPENDENCY = /邮件通道|MAIL_|第三方|外部依赖|外部服务|external service/i
const TIMEOUT = /TimeoutError|Timed out|超时|异步|等待|networkidle|抖动|timeout/i
const ASSERTION = /expect\(|expected|received|断言|toBe|toContain|toEqual|checkpoint/i

/** 归一化错误信息：去掉 ANSI、时间戳、长数字、URL 查询与多余空白，保留可比较的骨架。 */
export function normalizeError(message) {
  return text(message)
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/https?:\/\/[^\s'"<>]+/gi, (url) => url.split('?')[0].replace(/\/\d{4,}/g, '/<id>'))
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, '<time>')
    .replace(/\b\d{3,}\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .slice(0, 400)
}

/**
 * 失败指纹：同一缺陷跨批次要一致，不同业务问题不能只因文本相似而合并。
 * 因此把「归一化错误 + 页面/接口 + 失败动作 + 断言类型 + 业务规则」一起纳入。
 */
export function failureFingerprint({ caseId = '', error = '', pageKey = '', failedAction = '',
  assertionType = '', ruleIds = [] } = {}) {
  return digest({ error: normalizeError(error), pageKey: text(pageKey), failedAction: text(failedAction),
    assertionType: text(assertionType), ruleIds: [...new Set((ruleIds || []).map(text).filter(Boolean))].sort() })
}

export const businessKeyOf = ({ pageKey = '', ruleIds = [] } = {}) =>
  `${text(pageKey)}|${[...new Set((ruleIds || []).map(text).filter(Boolean))].sort().join(',')}`

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(abs))
    else if (entry.isFile()) out.push(abs)
  }
  return out
}

function readEvidenceContent(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    try { return { json: JSON.parse(raw), raw } } catch { return { raw } }
  } catch { return { raw: '' } }
}

/** 单条失败的证据事实：从批次目录里的截图 / 日志 / 失败证据里提取可核对的现场信息。 */
export function collectFailureFacts({ dir, runDir, caseId, resultsEntry = {} }) {
  const base = path.resolve(dir, runDir)
  const refs = []
  const facts = { error: text(resultsEntry.error || ''), assertion: '', pageUrl: '', dom: '',
    consoleErrors: [], networkErrors: [], api5xx: [], console: '', network: '', apiResponse: '' }
  let seq = 0
  for (const file of walk(base)) {
    const relativePath = path.relative(dir, file).replaceAll('\\', '/')
    const name = path.basename(file)
    if (['run-manifest.json', 'evidence-manifest.json', 'failure-triage.json', 'failure-clusters.json'].includes(name)) continue
    const category = evidenceCategory(relativePath)
    const caseScoped = relativePath.includes(caseId)
    if (!caseScoped && !['console-logs', 'network-logs'].includes(category)) continue
    const { json, raw } = readEvidenceContent(file)
    const body = json ? JSON.stringify(json) : raw
    seq += 1
    refs.push({ evidenceId: `EVID-${seq}`, path: relativePath, category,
      scope: caseScoped ? 'case' : 'run', sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') })
    // 批次级日志只有明确提到该用例时才进入该用例的现场事实，避免跨用例串证据。
    if (!caseScoped && !body.includes(caseId)) continue
    if (category === 'screenshot') facts.pageSnapshot = true
    if (category === 'playwright-trace') facts.trace = true
    if (category === 'console-logs') {
      facts.console = body.slice(0, 4000)
      for (const line of body.split(/\r?\n/)) if (/error|ERR_|net::|failed/i.test(line)) facts.consoleErrors.push(line.slice(0, 200))
    }
    if (category === 'network-logs' || /\.har$/.test(file)) {
      facts.network = body.slice(0, 4000)
      for (const line of body.split(/\r?\n/)) if (NETWORK.test(line) || /\s5\d{2}\s/.test(line)) facts.networkErrors.push(line.slice(0, 200))
    }
    if (category === 'failure-evidence' || /assert|failure/i.test(path.basename(file))) {
      const url = text(json?.url || json?.pageUrl || (body.match(/https?:\/\/[^\s'"]+/)?.[0] || '')).split('?')[0]
      if (url) facts.pageUrl = facts.pageUrl || url
      const domText = text(json?.dom || json?.pageText || json?.text || json?.snapshot)
      if (domText) facts.dom = (facts.dom + ' ' + domText).trim().slice(0, 4000)
      const assertion = text(json?.assertion || json?.expected || json?.expect || '')
      if (assertion) facts.assertion = facts.assertion || assertion.slice(0, 400)
      if (json?.apiResponse || json?.response) facts.apiResponse = JSON.stringify(json.apiResponse || json.response).slice(0, 2000)
    }
    if (ASSERTION.test(body) && !facts.assertion) facts.assertion = body.replace(/\s+/g, ' ').slice(0, 300)
    if (/\b(?:50[0-9]|40[134])\b/.test(body) && /status|code|response/i.test(body)) {
      facts.api5xx.push(`${path.basename(file)}: ${body.replace(/\s+/g, ' ').slice(0, 160)}`)
    }
  }
  // 附件路径也是证据：normalized-results 里记录但文件丢失时，不能算「有证据」。
  for (const attachment of resultsEntry.evidence || []) {
    const abs = path.isAbsolute(attachment) ? attachment : path.join(dir, attachment)
    if (!fs.existsSync(abs)) continue
    const relativePath = path.relative(dir, abs).replaceAll('\\', '/')
    if (refs.some((r) => r.path === relativePath)) continue
    seq += 1
    refs.push({ evidenceId: `EVID-${seq}`, path: relativePath,
      category: evidenceCategory(relativePath), scope: 'case',
      sha256: createHash('sha256').update(fs.readFileSync(abs)).digest('hex') })
    if (/\.png$|\.jpe?g$/i.test(relativePath)) facts.pageSnapshot = true
  }
  return { refs, facts }
}

function presentKinds(facts, preflight, history) {
  const kinds = new Set()
  if (facts.error) kinds.add('error')
  if (facts.assertion || ASSERTION.test(facts.error)) kinds.add('assertion')
  if (facts.pageSnapshot) kinds.add('pageSnapshot')
  if (facts.pageUrl) kinds.add('pageUrl')
  if (facts.dom) kinds.add('dom')
  if (facts.console) kinds.add('console')
  if (facts.network) kinds.add('network')
  if (facts.apiResponse) kinds.add('apiResponse')
  if (preflight != null) kinds.add('preflight')
  if (history?.length) kinds.add('history')
  return kinds
}

function confidenceOf(classification, kinds) {
  if (classification === 'UNKNOWN') return Math.min(0.45, 0.2 + kinds.size * 0.03)
  const signatureBonus = ['ENVIRONMENT', 'TEST_DATA', 'AUTOMATION', 'DEPENDENCY'].includes(classification) ? 0.2 : 0.1
  return Math.min(0.95, 0.35 + kinds.size * 0.06 + signatureBonus)
}

/**
 * 证据驱动的归因（纯函数）。返回分类、置信度、理由、缺失证据与建议动作。
 */
export function classifyFailure({ caseId, facts = {}, preflight = null, preflightBlocked = null,
  history = [], caseModel = null, flaky = false, requirementIds = [] } = {}) {
  const error = text(facts.error)
  const kinds = presentKinds(facts, preflight, history)
  const missingEvidence = EVIDENCE_KINDS.filter((kind) => !kinds.has(kind))
  const decide = (classification, reason, action) => ({
    classification, confidence: confidenceOf(classification, kinds), reason,
    missingEvidence, suggestedAction: action
  })

  // 1) 前置检查是最强的现场证据：没跑起来的用例不能算产品失败。
  if (preflightBlocked?.reasons?.length) {
    const reasons = preflightBlocked.reasons.join('；')
    if (DATA.test(reasons)) return decide('TEST_DATA', `前置检查判定测试数据缺失：${reasons}`, '补齐测试数据后重跑，登记数据缺口')
    return decide('ENVIRONMENT', `前置检查判定环境阻塞：${reasons}`, '修复环境/账号/通道后重跑，不得记成产品通过')
  }
  // 2) 网络与 Console：先分「环境」与「外部依赖」，不能混入产品缺陷。
  const networkText = [error, ...(facts.networkErrors || []), ...(facts.consoleErrors || [])].join(' ')
  if (NETWORK.test(networkText)) {
    const external = DEPENDENCY.test(networkText) || /\b(?:mail|smtp|sms|thirdparty|external)\b/i.test(networkText)
    return decide(external ? 'DEPENDENCY' : 'ENVIRONMENT',
      `现场存在网络/网关故障证据：${networkText.slice(0, 220)}`,
      external ? '确认外部依赖状态后重跑；外部依赖失败不能判产品通过' : '修复网络或环境后重跑；环境失败不能伪装成产品通过')
  }
  if ((facts.api5xx || []).length) {
    return decide('DEPENDENCY', `API 响应存在错误状态：${facts.api5xx.join('；').slice(0, 220)}`, '核对后端/外部依赖状态，不能判产品通过')
  }
  // 3) 测试数据类故障。
  if (DATA.test(error) || DATA.test(facts.dom || '')) {
    return decide('TEST_DATA', `错误/DOM 指向测试数据或样本缺失：${error.slice(0, 200)}`, '补齐或修复测试数据，复核数据引用后重跑')
  }
  if (DEPENDENCY.test(error)) {
    return decide('DEPENDENCY', `错误指向外部依赖：${error.slice(0, 200)}`, '确认外部依赖可用性，必要时登记依赖缺口')
  }
  // 4) 自动化定位/等待问题：这类失败与产品功能无关。
  if (LOCATOR.test(error) || (TIMEOUT.test(error) && !ASSERTION.test(error))) {
    return decide('AUTOMATION', `错误为定位器/等待形态：${error.slice(0, 200)}`, '修复定位或等待策略并走正式修复流程，不得改断言')
  }
  // 5) 用例本身的问题：弱断言、未声明能力、断言定义与规则不对应。
  const weak = Boolean(caseModel?.weakAssertion || caseModel?.capabilityGap || caseModel?.assertionProblem)
  if (weak || /断言定义|unknown assertion|未实现的断言|verifies/i.test(error)) {
    return decide('TEST_CASE', '用例断言或能力声明存在问题，不能据此判定产品缺陷', '人工复核用例预期与断言定义，走用例修订流程')
  }
  // 6) Flaky 只在多次混合结果、环境/数据未变化时给出。
  if (flaky) {
    return decide('FLAKY', '同一用例在多次独立执行中出现 PASS/FAIL 混合，且环境/数据未变化', '排查异步等待与抖动，保留全部历史失败记录')
  }
  // 7) PRODUCT 必须证据齐全：错误 + 断言 + 页面 URL/DOM + 截图，且无控制台/网络/API 异常。
  const core = kinds.has('error') && (kinds.has('assertion') || ASSERTION.test(error))
    && (kinds.has('pageUrl') || kinds.has('dom')) && kinds.has('pageSnapshot')
  const clean = !(facts.consoleErrors || []).length && !(facts.networkErrors || []).length && !(facts.api5xx || []).length
  if (core && clean && !LOCATOR.test(error) && !TIMEOUT.test(error)) {
    return decide('PRODUCT', `断言失败且现场证据完整（URL/DOM/截图齐全，无环境异常），关联需求 ${requirementIds.join('、') || '未标注'}`,
      '提交产品缺陷并走修复验证流程；不得修改断言或删除失败记录')
  }
  // 8) 证据不足：UNKNOWN，绝不自动归入已知缺陷。
  return decide('UNKNOWN', `证据不足以判定：缺少 ${missingEvidence.filter((k) => ['assertion', 'pageUrl', 'dom', 'pageSnapshot', 'console', 'network'].includes(k)).join('、') || '关键现场证据'}`,
    '补齐截图/Trace/Console/Network/DOM 证据后人工复核；不得自动归入已知缺陷')
}

/** 历史执行记录：同一用例在不同批次的结论，含环境与数据指纹，供 Flaky 判定。 */
export function caseHistory(runs = []) {
  const byCase = new Map()
  for (const run of runs) {
    const manifest = run.manifest || {}
    const env = text(manifest.environmentFingerprint)
    const data = digest(manifest.testDataReferences || [])
    for (const [id, item] of Object.entries(run.results?.cases || {})) {
      if (!byCase.has(id)) byCase.set(id, [])
      byCase.get(id).push({ runId: run.runId, result: item?.result || '',
        error: text(item?.error), at: text(item?.at), environmentFingerprint: env, testDataHash: data })
    }
  }
  return byCase
}

/** Flaky 判定口径：≥3 次独立执行 + PASS/FAIL 混合 + 环境与数据未变。 */
export function detectFlaky(historyByCase, { minRuns = 3 } = {}) {
  const out = []
  for (const [caseId, records] of historyByCase) {
    const independent = new Map()
    for (const record of records) if (!independent.has(record.runId)) independent.set(record.runId, record)
    const list = [...independent.values()].sort((a, b) => text(a.at).localeCompare(text(b.at)))
    const pass = list.filter((item) => item.result === 'PASS').length
    const fail = list.filter((item) => item.result === 'FAIL').length
    const environmentChanged = new Set(list.map((item) => item.environmentFingerprint)).size > 1
    const dataChanged = new Set(list.map((item) => item.testDataHash)).size > 1
    const signals = [...new Set(list.map((item) => item.error).filter((e) => TIMEOUT.test(e) || NETWORK.test(e))
      .map((e) => TIMEOUT.test(e) ? '超时/异步等待' : '网络抖动'))]
    const flaky = list.length >= minRuns && pass > 0 && fail > 0 && !environmentChanged && !dataChanged
    out.push({ caseId, runCount: list.length, sequence: list.map((item) => `${item.runId}:${item.result}`),
      passCount: pass, failCount: fail, environmentChanged, dataChanged, signals, flaky,
      reason: flaky ? `${list.length} 次独立执行出现 PASS/FAIL 混合，环境与数据未变化`
        : list.length < minRuns ? `独立执行 ${list.length} 次，未达到 ${minRuns} 次门槛`
          : !pass || !fail ? '没有 PASS/FAIL 混合结果'
            : environmentChanged ? '环境指纹发生变化，不能判 Flaky' : '测试数据引用发生变化，不能判 Flaky' })
  }
  return out
}

/** 聚类：相同指纹 + 相同业务键才能合并；聚类关系保留历史，不静默覆盖。 */
export function clusterFailures(failures = [], { existingClusters = [], defects = [], at = stamp() } = {}) {
  const byKey = new Map()
  for (const old of existingClusters) byKey.set(`${old.failureFingerprint}|${old.businessKey}`, { ...old, history: [...(old.history || [])] })
  for (const failure of failures) {
    const key = `${failure.failureFingerprint}|${failure.businessKey}`
    let cluster = byKey.get(key)
    if (!cluster) {
      cluster = { clusterId: `CLUSTER-${digest(key).slice(0, 10)}`, failureFingerprint: failure.failureFingerprint,
        businessKey: failure.businessKey, caseIds: [], runIds: [], failureIds: [], occurrenceCount: 0,
        classification: failure.classification, requirementIds: [], ruleIds: [], evidenceIds: [],
        history: [{ at, action: 'created', detail: `由 ${failure.failureId} 建立` }], humanSplit: null }
      byKey.set(key, cluster)
    }
    for (const value of [failure.caseId]) if (!cluster.caseIds.includes(value)) cluster.caseIds.push(value)
    if (!cluster.runIds.includes(failure.runId)) cluster.runIds.push(failure.runId)
    if (!cluster.failureIds.includes(failure.failureId)) cluster.failureIds.push(failure.failureId)
    for (const id of failure.requirementIds || []) if (!cluster.requirementIds.includes(id)) cluster.requirementIds.push(id)
    for (const id of failure.ruleIds || []) if (!cluster.ruleIds.includes(id)) cluster.ruleIds.push(id)
    for (const id of failure.evidenceIds || []) if (!cluster.evidenceIds.includes(id)) cluster.evidenceIds.push(id)
    cluster.occurrenceCount = cluster.failureIds.length
    cluster.classification = failure.classification
    cluster.history.push({ at, action: 'linked', detail: `${failure.failureId}（${failure.runId}）关联到本聚类` })
  }
  for (const cluster of byKey.values()) {
    cluster.relatedDefectIds = (defects || []).filter((d) => text(d.failureFingerprint) === cluster.failureFingerprint)
      .map((d) => d.defectId)
  }
  return [...byKey.values()].sort((a, b) => a.clusterId.localeCompare(b.clusterId))
}

/** 人工拆分错误聚类：保留原聚类历史，另建聚类并写明理由。 */
export function splitCluster(clusters, { clusterId, failureIds = [], role = '', note = '', at = stamp() } = {}) {
  const source = clusters.find((cluster) => cluster.clusterId === clusterId)
  if (!source) throw new Error(`聚类不存在：${clusterId}`)
  if (!role || !note) throw new Error('人工拆分必须写明操作者与原因')
  const moved = (source.failureIds || []).filter((id) => failureIds.includes(id))
  if (!moved.length) throw new Error('拆分列表里没有属于该聚类的失败')
  const rest = source.failureIds.filter((id) => !moved.includes(id))
  const history = [...(source.history || []), { at, action: 'split', detail: `人工 ${role} 拆出 ${moved.join('、')}：${note}` }]
  const updated = { ...source, failureIds: rest, occurrenceCount: rest.length, history,
    humanSplit: { at, role, note, movedFailureIds: moved, newClusterId: `CLUSTER-SPLIT-${digest(`${clusterId}|${moved.join('|')}|${at}`).slice(0, 10)}` } }
  const created = { clusterId: updated.humanSplit.newClusterId,
    failureFingerprint: `manual-split:${digest(moved.join('|'))}`, businessKey: source.businessKey,
    caseIds: [], runIds: [], failureIds: moved, occurrenceCount: moved.length,
    classification: 'UNKNOWN', requirementIds: [...(source.requirementIds || [])], ruleIds: [...(source.ruleIds || [])],
    evidenceIds: [], relatedDefectIds: [], humanSplit: { at, role, note, splitFrom: clusterId },
    history: [{ at, action: 'manual-split', detail: `由 ${clusterId} 人工拆出：${note}` }] }
  return [...clusters.filter((cluster) => cluster.clusterId !== clusterId), updated, created]
}

/** 人工推翻/确认 AI 分类：AI 建议与历次决定全部保留。 */
export function applyHumanDecision(triageJson, { failureId, classification = '', role = '', note = '', at = stamp() } = {}) {
  const failure = (triageJson.failures || []).find((item) => item.failureId === failureId)
  if (!failure) throw new Error(`失败不存在：${failureId}`)
  if (!role || !note) throw new Error('人工决策必须记录操作者与原因')
  if (classification && !FAILURE_CLASSES[classification]) throw new Error(`未知分类 ${classification}`)
  const decision = { at, role, note, status: classification && classification !== failure.classification ? 'overridden' : 'accepted',
    aiClassification: failure.aiClassification || failure.classification,
    classification: classification || failure.classification }
  failure.decisionHistory = [...(failure.decisionHistory || []), decision]
  failure.humanDecision = { ...decision, required: false }
  failure.classification = decision.classification
  failure.aiSuggestion = failure.aiSuggestion || failure.suggestedAction
  return triageJson
}

function loadIf(file, fallback) {
  return fs.existsSync(file) ? read(file) : fallback
}

function caseIndex(dir, task) {
  const models = loadIf(path.join(dir, 'models.json'), null) || loadIf(path.join(dir, 'models-executable.json'), null)
  const list = Array.isArray(models) ? models : (models?.models || task.approval?.models || [])
  const coverage = loadIf(path.join(dir, 'coverage-map.json'), null)
  const trace = loadIf(path.join(dir, 'rule-trace.json'), null)
  const gaps = loadIf(path.join(dir, 'capability-gaps.json'), null)
  const gapIds = new Set((gaps?.gaps || []).map((gap) => text(gap.caseId)))
  const byId = new Map(list.map((item) => [text(item.id), item]))
  const ruleIdsOf = (id) => {
    const fromMap = coverage?.cases?.[id]?.ruleIds || []
    const rows = (trace?.rows || []).filter((row) => (row.caseIds || []).includes(id))
    return [...new Set([...fromMap, ...rows.map((row) => text(row.ruleId)).filter(Boolean)])].sort()
  }
  return {
    modelOf: (id) => byId.get(id) || null,
    requirementIdsOf: (id) => (byId.get(id)?.reqs || []).map(text).filter(Boolean).sort(),
    ruleIdsOf,
    assertionIdsOf: (id) => (byId.get(id)?.expected || []).map((item) => text(item.id)).filter(Boolean),
    scenarioIdsOf: (id) => {
      const scenarios = loadIf(path.join(dir, 'plan.json'), null)?.scenarios || []
      return scenarios.filter((s) => (s.caseIds || []).includes(id)).map((s) => text(s.id)).filter(Boolean)
    },
    assertionTypeOf: (id) => text(byId.get(id)?.assert?.type),
    weakOf: (id) => Boolean(gapIds.has(id) || byId.get(id)?.weakAssertion)
  }
}

/**
 * 主流程（IO 壳）：读任务各批次 → 抽失败 → 归因 → 聚类 → Flaky → 写四类报告。
 */
export function buildTriage({ dir, task = null, runIds = [], existingClusters = [], defects = [] } = {}) {
  const taskJson = task || loadIf(path.join(dir, 'task.json'), {})
  const index = caseIndex(dir, taskJson)
  const wanted = runIds.length ? runIds : (taskJson.runs || []).map((run) => run.runId)
  const runs = []
  for (const runId of wanted) {
    const record = (taskJson.runs || []).find((run) => run.runId === runId)
    const runDir = record?.runDir || `runs/${runId}`
    const results = loadIf(path.join(dir, runDir, 'normalized-results.json'), null)
    if (!results) continue
    const manifest = loadIf(path.join(dir, runDir, 'run-manifest.json'), null)
    runs.push({ runId, runDir, results, manifest })
  }
  const historyByCase = caseHistory(runs)
  const flakyCases = detectFlaky(historyByCase)
  const flakyByCase = new Map(flakyCases.map((item) => [item.caseId, item]))
  const failures = []
  for (const run of runs) {
    for (const [caseId, entry] of Object.entries(run.results.cases || {})) {
      if (entry?.result !== 'FAIL') continue
      const { refs, facts } = collectFailureFacts({ dir, runDir: run.runDir, caseId, resultsEntry: entry })
      const requirementIds = index.requirementIdsOf(caseId)
      const ruleIds = index.ruleIdsOf(caseId)
      const model = index.modelOf(caseId)
      const pageKey = text(run.manifest?.linkage?.reason || factPage(facts))
      const failedAction = (model?.steps || []).at(-1)?.action || ''
      const flaky = Boolean(flakyByCase.get(caseId)?.flaky)
      const verdict = classifyFailure({ caseId, facts,
        preflight: run.results.preflight || null,
        preflightBlocked: run.results.preflight?.blocked?.[caseId] || null,
        history: historyByCase.get(caseId) || [],
        caseModel: { weakAssertion: index.weakOf(caseId), capabilityGap: false },
        flaky, requirementIds })
      const fingerprint = failureFingerprint({ caseId, error: facts.error, pageKey,
        failedAction, assertionType: index.assertionTypeOf(caseId), ruleIds })
      const cluster = null
      const failure = {
        failureId: `${run.runId}:${caseId}`, caseId, runId: run.runId,
        classification: verdict.classification, aiClassification: verdict.classification,
        confidence: Number(verdict.confidence.toFixed(2)), reason: verdict.reason,
        errorSummary: normalizeError(facts.error).slice(0, 200),
        assertion: facts.assertion, pageUrl: facts.pageUrl,
        evidenceRefs: refs, evidenceIds: refs.map((ref) => ref.evidenceId),
        missingEvidence: verdict.missingEvidence,
        relatedDefectIds: (defects || []).filter((d) => text(d.failureFingerprint) === fingerprint).map((d) => d.defectId),
        suggestedAction: verdict.suggestedAction, aiSuggestion: verdict.suggestedAction,
        humanDecision: { status: 'pending', required: verdict.confidence < 0.6 || verdict.classification === 'UNKNOWN',
          reason: verdict.confidence < 0.6 ? '低置信度结论必须人工审核' : verdict.classification === 'UNKNOWN' ? 'UNKNOWN 必须人工审核' : '' },
        decisionHistory: [],
        failureFingerprint: fingerprint, businessKey: businessKeyOf({ pageKey, ruleIds }),
        requirementIds, ruleIds, scenarioIds: index.scenarioIdsOf(caseId),
        assertionIds: index.assertionIdsOf(caseId),
        assertionType: index.assertionTypeOf(caseId),
        occurrenceCount: (historyByCase.get(caseId) || []).filter((item) => item.result === 'FAIL').length,
        flakySuspected: flaky, environmentFingerprint: text(run.manifest?.environmentFingerprint),
        preflight: run.results.preflight || null
      }
      failures.push(failure)
    }
  }
  const clusters = clusterFailures(failures, { existingClusters, defects })
  const clusterByKey = new Map(clusters.map((c) => [`${c.failureFingerprint}|${c.businessKey}`, c]))
  for (const failure of failures) {
    const cluster = clusterByKey.get(`${failure.failureFingerprint}|${failure.businessKey}`)
    failure.clusterId = cluster?.clusterId || ''
    failure.duplicate = (cluster?.failureIds?.length || 0) > 1
    failure.relatedDefectIds = [...new Set([...failure.relatedDefectIds, ...(cluster?.relatedDefectIds || [])])]
  }
  const summary = {
    failures: failures.length,
    byClassification: Object.fromEntries(Object.keys(FAILURE_CLASSES).map((key) => [key, failures.filter((f) => f.classification === key).length])),
    unknown: failures.filter((f) => f.classification === 'UNKNOWN').length,
    needsHumanReview: failures.filter((f) => f.humanDecision.required).length,
    clusters: clusters.length, duplicate: failures.filter((f) => f.duplicate).length,
    flakyCases: flakyCases.filter((item) => item.flaky).length,
    evidenceRefs: failures.reduce((n, f) => n + f.evidenceRefs.length, 0)
  }
  return { schemaVersion: 1, generatedAt: stamp(), taskId: text(taskJson.id),
    runIds: runs.map((run) => run.runId), thresholds: { flakyMinRuns: 3, lowConfidence: 0.6 },
    failures, clusters, flakyCases, summary }
}

function factPage(facts) {
  if (!facts.pageUrl) return ''
  try { return new URL(facts.pageUrl).pathname } catch { return facts.pageUrl }
}

export function renderTriageMarkdown(triage) {
  const lines = ['# 失败归因与重复缺陷分析', '',
    `任务 ${triage.taskId}｜批次 ${triage.runIds.join('、') || '无'}｜生成 ${triage.generatedAt}`, '',
    `失败 ${triage.summary.failures} 条，聚类 ${triage.summary.clusters} 个，重复 ${triage.summary.duplicate} 条，`
      + `UNKNOWN ${triage.summary.unknown} 条，需人工审核 ${triage.summary.needsHumanReview} 条，疑似 Flaky ${triage.summary.flakyCases} 条`, '',
    '## 失败归因', '',
    '| 用例编号 | 执行批次 | 失败分类 | 置信度 | 错误摘要 | 关联需求 | 关联业务规则 | 证据编号 | 历史出现次数 | 是否重复缺陷 | 是否疑似 Flaky | AI 建议 | 人工审核结论 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|']
  for (const f of triage.failures) {
    lines.push(`| ${f.caseId} | ${f.runId} | ${f.classification} | ${f.confidence} | ${f.errorSummary.replaceAll('|', '\\|')} | ${(f.requirementIds || []).join('、')} | ${(f.ruleIds || []).join('、')} | ${(f.evidenceIds || []).join('、')} | ${f.occurrenceCount} | ${f.duplicate ? '是' : '否'} | ${f.flakySuspected ? '是' : '否'} | ${f.suggestedAction.replaceAll('|', '\\|')} | ${f.humanDecision?.status === 'pending' ? '待人工审核' : f.humanDecision?.classification || ''} |`)
  }
  lines.push('', '## 失败聚类', '', '| 聚类 | 指纹 | 业务键 | 次数 | 批次 | 用例 | 分类 |', '|---|---|---|---|---|---|---|')
  for (const c of triage.clusters) {
    lines.push(`| ${c.clusterId} | ${c.failureFingerprint.slice(0, 12)}… | ${c.businessKey} | ${c.occurrenceCount} | ${(c.runIds || []).join('、')} | ${(c.caseIds || []).join('、')} | ${c.classification} |`)
  }
  lines.push('', '## 不稳定用例', '', '| 用例 | 执行次数 | 结果序列 | 判定 | 原因 |', '|---|---|---|---|---|')
  for (const x of triage.flakyCases) lines.push(`| ${x.caseId} | ${x.runCount} | ${x.sequence.join(' → ')} | ${x.flaky ? '疑似 Flaky' : '否'} | ${x.reason} |`)
  lines.push('', '## 口径', '', '- 分类基于错误、断言、URL/DOM、Console、Network、API、前置检查与历史记录；证据不足为 UNKNOWN。',
    '- UNKNOWN 不自动归入已知缺陷；人工可推翻 AI 分类并留原因，历史不删除。',
    '- Flaky 至少 3 次独立执行且 PASS/FAIL 混合；环境或数据变化时不判；重跑成功不删原失败。')
  return lines.join('\n') + '\n'
}

/** 写四类报告；xlsx 由 python 生成，失败不吞掉，直接抛出以便人工看到。 */
export function writeTriageArtifacts({ dir, triage }) {
  const files = {
    triage: path.join(dir, 'failure-triage.json'),
    clusters: path.join(dir, 'failure-clusters.json'),
    markdown: path.join(dir, 'failure-triage.md'),
    workbook: path.join(dir, 'failure-triage.xlsx')
  }
  write(files.triage, triage)
  write(files.clusters, { schemaVersion: 1, generatedAt: triage.generatedAt,
    taskId: triage.taskId, clusters: triage.clusters, history: triage.clusters.flatMap((c) => c.history || []) })
  fs.writeFileSync(files.markdown, renderTriageMarkdown(triage), 'utf8')
  const payload = { ...triage, flakyCases: triage.flakyCases }
  write(path.join(dir, '.triage-workbook.json'), payload)
  runPythonJson(XLSX, ['triage', '--source', path.join(dir, '.triage-workbook.json'), '--target', files.workbook])
  return files
}

/** 读取已有归因结论，供人工决策命令使用。 */
export function loadTriage(dir) {
  return loadIf(path.join(dir, 'failure-triage.json'), null)
}
