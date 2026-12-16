/**
 * WP5-D Lite：AI 快速实现核对。
 *
 * 位置：qa:start 生成 review.xlsx 之后、人工审核之前。只调查当前模块，
 * 不做全平台扫描；只读观察，不改产品代码，不扩大写请求白名单。
 *
 * 证据来源（全部复用现有资产）：
 *   - WP4 页面/API 注册表 config/site/pages.json
 *   - 任务生成阶段的页面快照 snapshots/
 *   - WP4 巡检结果 reports/site/<run>/routes.json
 *   - 只读浏览器探测 site/tests/implementation-probe.spec.ts（复用巡检守卫与登录态）
 *   - 可选 --source-root 产品源码（检索不到不等于未实现）
 *
 * 判断只有三种：NO_OBVIOUS_GAP / GAP_FOUND / UNKNOWN。
 * 结果写 implementation-check.json（机器记录）+ review.xlsx「实现核对」Sheet（人工入口）。
 * AI 失败只记录错误，不生成假结论。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { RUNTIME_ROOT as ROOT, runtimeEnvironment } from '../lib/qa-runtime.mjs'
import { qaAiEnvironment, qaAiSettings, callQaChat } from '../lib/qa-ai.mjs'
import { runPythonJson } from '../lib/python.mjs'
import { read, write, digest } from './model.mjs'
import { taskDirOf } from './governance-load.mjs'
import { MODULES } from '../../config/modules.mjs'

export const IMPLEMENTATION_RESULTS = Object.freeze(['NO_OBVIOUS_GAP', 'GAP_FOUND', 'UNKNOWN'])
export const IMPLEMENTATION_DECISIONS = Object.freeze(['AUTO', 'MANUAL', 'DEFER'])
/** 独立版本锚点：升级核对 Prompt 不得使生成阶段的规则/计划缓存失效。 */
export const IMPLEMENTATION_PROMPT_VERSION = '2026-12-16.1'
export const IMPLEMENTATION_SHEET = '实现核对'
const ARTIFACTS = path.join(ROOT, 'scripts/workflow/artifacts.py')
const PLAYWRIGHT_CLI = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js')

export function resolveModuleKey(input) {
  const text = String(input || '').trim()
  if (!text) throw new Error('请传 --module <模块>，例如 --module Activity')
  const normalized = text.replace(/\s/g, '').toLowerCase()
  for (const [key, item] of Object.entries(MODULES)) {
    if (key.toLowerCase() === normalized || String(item.name).replace(/\s/g, '').toLowerCase() === normalized) return key
  }
  throw new Error(`未知模块 ${text}；可选：${Object.entries(MODULES).map(([key, item]) => `${key}(${item.name})`).join('、')}`)
}

/** 模块 → 候选页面：按注册表 id/path/name/component 与模块中文标签匹配，只查当前模块。 */
export function modulePages(pages = [], key) {
  const token = key.toLowerCase()
  const labels = [MODULES[key]?.name, ...(MODULES[key]?.pages || [])]
    .map(value => String(value || '').replace(/\s/g, '')).filter(Boolean)
  return pages.filter(page => {
    const haystack = [page.id, page.path, page.name, page.component].join(' ').toLowerCase()
    if (haystack.includes(token)) return true
    const title = String(page.title || '').replace(/\s/g, '')
    return Boolean(title) && labels.some(label => title.includes(label) || label.includes(title))
  })
}

const clip = (value, max = 300) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

function registryFacts(pages) {
  return pages.map(page => ({
    id: `REG:${page.id}`, kind: 'registry', pageId: page.id,
    ref: `config/site/pages.json#${page.id}`,
    detail: clip(`页面「${page.title || page.name}」${page.path}（${page.pageType}），登记 API ${page.apiCount || 0} 个：` +
      `${(page.apis || []).map(api => api.name).join('、') || '无'}；` +
      (page.mainQuery ? `主查询 ${String(page.mainQuery.method).toUpperCase()} ${page.mainQuery.url}` : '注册表未登记主查询'), 420),
  }))
}

function snapshotFacts(dir, key) {
  const file = path.join(dir, 'snapshots', 'pages.json')
  if (!fs.existsSync(file)) return []
  const index = read(file, null)
  const rows = Array.isArray(index) ? index : (index?.pages || [])
  return rows.filter(row => row.module === key || String(row.key || '').toLowerCase().includes(key.toLowerCase()))
    .map(row => ({
      id: `SNAP:${row.key}`, kind: 'snapshot', positive: row.status === 'ok',
      ref: `snapshots/${row.key}.json`,
      detail: row.status === 'ok'
        ? clip(`生成阶段快照可达：${row.url || row.key}，标题「${row.title || ''}」，按钮 ${(row.buttons || []).length} 个`)
        : clip(`生成阶段快照不可达：${row.reason || '未知原因'}（页面可能不存在或环境不可用）`),
    }))
}

/** 已有 WP4 巡检结果：只取当前模块页面、每页最新一条，不重新跑全站。 */
function patrolFacts(pages) {
  const siteRoot = path.join(ROOT, 'reports', 'site')
  if (!fs.existsSync(siteRoot)) return []
  const wanted = new Set(pages.map(page => page.id))
  const latest = new Map()
  for (const entry of fs.readdirSync(siteRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = path.join(siteRoot, entry.name, 'routes.json')
    if (!fs.existsSync(file)) continue
    let rows = []
    try { rows = read(file, []) || [] } catch { continue }
    for (const row of rows) {
      if (!wanted.has(row.id)) continue
      const prev = latest.get(row.id)
      if (!prev || String(row.finishedAt || '') > String(prev.finishedAt || '')) latest.set(row.id, { row, run: entry.name })
    }
  }
  return [...latest.values()].map(({ row, run }) => ({
    id: `PATROL:${row.id}`, kind: 'patrol', pageId: row.id,
    positive: row.mainQueryState === 'observed' && row.status === 'PASS',
    ref: `reports/site/${run}/routes.json#${row.id}`,
    detail: clip(`WP4 巡检（${row.role || 'admin'}）：${row.status}，主查询 ${row.mainQueryState}，` +
      `表格 ${row.observation?.tables ?? '?'}，登录跳转 ${row.loginRedirect ? '是' : '否'}；${(row.reasons || []).join('；')}`),
  }))
}

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'build', 'coverage', '.runtime', 'test-results', 'reports'])

/**
 * 源码事实：只做定向检索与摘录，不建知识图谱。
 * 目录不存在 → sourceAvailable=false，且不得产出任何可被引用的源码证据。
 */
export function collectSourceFacts({ sourceRoot, pages, key }) {
  if (!sourceRoot) return { available: false, note: '未提供源码目录，仅用注册表/快照/巡检/浏览器证据', facts: [] }
  const resolved = path.resolve(String(sourceRoot))
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return { available: false, note: `源码目录不存在或不是目录：${resolved}（不能作为证据，也不能据此判未实现）`, facts: [] }
  }
  const token = key.toLowerCase()
  const basenames = new Set(pages.map(page => path.basename(String(page.component || ''))).filter(Boolean))
  const apiNames = [...new Set(pages.flatMap(page => (page.apis || []).map(api => api.name)).filter(Boolean))]
  const files = []
  const walk = (dir, depth) => {
    if (depth > 8 || files.length >= 60) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (files.length >= 60) return
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(full, depth + 1); continue }
      if (!/\.(vue|js|ts|jsx|tsx)$/i.test(entry.name)) continue
      const rel = path.relative(resolved, full).split(path.sep).join('/')
      if (rel.toLowerCase().includes(token) || basenames.has(entry.name)) files.push({ full, rel })
    }
  }
  try { walk(resolved, 0) } catch (error) {
    return { available: false, note: `源码目录读取失败：${error.message}`, facts: [] }
  }
  if (!files.length) {
    return { available: true, note: '源码目录可访问，但未检索到模块相关文件（检索不到不等于未实现）',
      facts: [{ id: 'SRC:miss', kind: 'source', negative: true, ref: resolved,
        detail: `在 ${resolved} 未检索到 ${key} 模块相关文件；这是检索未命中，不是未实现的证据` }] }
  }
  const facts = []
  const fixedPattern = /mock|写死|硬编码|固定数据|固定返回/i
  const arrayReturn = /return\s*\[\s*\{|const\s+\w+\s*=\s*\[\s*\{/
  for (const file of files) {
    let text = ''
    try { if (fs.statSync(file.full).size > 400_000) continue; text = fs.readFileSync(file.full, 'utf8') } catch { continue }
    const lines = text.split(/\r?\n/)
    lines.forEach((line, index) => {
      if (facts.length >= 80) return
      const trimmed = line.trim()
      if (!trimmed || trimmed.length < 6) return
      const hitApi = apiNames.find(name => trimmed.includes(name))
      if (hitApi) {
        facts.push({ id: `SRC:${facts.length + 1}`, kind: 'source', positive: true, api: hitApi,
          ref: `${file.rel}:${index + 1}`, detail: clip(`调用/定义 ${hitApi}：${trimmed}`, 260) })
        return
      }
      if (fixedPattern.test(trimmed) || arrayReturn.test(trimmed)) {
        facts.push({ id: `SRC:${facts.length + 1}`, kind: 'source', suspect: 'fixed-data',
          ref: `${file.rel}:${index + 1}`, detail: clip(`疑似固定数据/Mock 线索（需人工或其他证据佐证）：${trimmed}`, 260) })
      }
    })
  }
  return { available: true, note: `源码可访问：${resolved}，定向摘录 ${files.length} 个文件`, facts }
}

/** 探测输入复用既有语料资产；不在代码里新写业务关键词。 */
export function probeInputs(root = ROOT) {
  const corpusFile = path.join(root, 'docs', 'datasets', 'ai-keywords.json')
  let corpus = {}
  try { corpus = JSON.parse(fs.readFileSync(corpusFile, 'utf8')) } catch { /* 语料缺失时退化为生成词 */ }
  const first = String(corpus.marketKeyword || '').trim() || '测试'
  const second = String(corpus.matchSortKeyword || '').trim() || '验证'
  const missing = String(corpus.missingKeyword || '').trim() || `impl-probe-absent-${Date.now().toString(36)}`
  return [...new Set([first, second, missing])]
}

/** 从源码摘录页面搜索框 placeholder，供只读探测定位输入框；没有源码时探测端用通用表单输入框。 */
function placeholdersForPage(sourceRoot, page) {
  if (!sourceRoot || !page.component) return []
  const resolved = path.resolve(String(sourceRoot))
  const component = String(page.component)
  const candidates = [
    path.resolve(resolved, component),
    path.resolve(resolved, component.replace(/^(\.\.\/)+/, '')),
    path.resolve(resolved, 'src', component.split('/src/')[1] || ''),
  ]
  for (const file of candidates) {
    if (!file.startsWith(resolved) || !fs.existsSync(file)) continue
    try {
      const text = fs.readFileSync(file, 'utf8')
      return [...text.matchAll(/placeholder="([^"]{2,30})"/g)].map(match => match[1])
        .filter(value => /请输入|检索|搜索|关键/.test(value)).slice(0, 4)
    } catch { /* 读取失败交给探测端兜底 */ }
  }
  return []
}

function runLiveProbe({ dir, pages, inputs, env }) {
  const probeDir = path.join(dir, 'implementation-check')
  fs.mkdirSync(probeDir, { recursive: true })
  const specFile = path.join(probeDir, 'probe-spec.json')
  const outFile = path.join(probeDir, 'probe-results.json')
  const probePages = pages.filter(page => page.mainQuery?.url).map(page => ({
    id: page.id, path: page.path,
    mainQuery: { url: page.mainQuery.url, method: String(page.mainQuery.method || 'get').toUpperCase() },
    placeholders: placeholdersForPage(env.IMPL_SOURCE_ROOT, page),
  }))
  if (!probePages.length) return { ran: false, skipped: true, reason: '候选页面没有可观察的主查询接口', pages: [], results: [] }
  if (!fs.existsSync(PLAYWRIGHT_CLI)) return { ran: false, reason: '项目内 Playwright 不可用', pages: probePages, results: [] }
  write(specFile, { outFile, role: 'admin', pages: probePages, inputs })
  const result = spawnSync(process.execPath, [PLAYWRIGHT_CLI, 'test', '--config', 'playwright.site.config.ts', 'site/tests/implementation-probe.spec.ts'], {
    cwd: ROOT, encoding: 'utf8', timeout: 10 * 60_000,
    env: { ...process.env, ...env, IMPL_PROBE_SPEC: specFile, SITE_RUN_ID: `impl-${Date.now()}` },
  })
  if (result.error || !fs.existsSync(outFile)) {
    return { ran: false, reason: clip(result.error?.message || result.stderr || result.stdout || '探测未产出结果', 400), pages: probePages, results: [] }
  }
  return { ran: true, pages: probePages, results: read(outFile, []) || [] }
}

function probeFacts(probe) {
  const facts = []
  for (const page of probe.results || []) {
    if (page.error) {
      facts.push({ id: `PROBE:${page.id}:err`, kind: 'probe', pageId: page.id, positive: false,
        ref: 'implementation-check/probe-results.json', detail: clip(`页面探测失败：${page.error}`) })
      continue
    }
    const base = page.baseline || {}
    facts.push({ id: `PROBE:${page.id}:base`, kind: 'probe', pageId: page.id, positive: base.observed === true,
      ref: 'implementation-check/probe-results.json',
      detail: clip(`首屏主查询：${base.observed ? `HTTP ${base.status} code=${base.code} 记录数=${base.recordCount}` : '未观察到响应'}${base.blocked ? '（被守卫拦截）' : ''}`) })
    ;(page.probes || []).forEach((item, index) => {
      facts.push({
        id: `PROBE:${page.id}:${index}`, kind: 'probe', pageId: page.id, positive: item.observed === true,
        input: item.input, recordCount: item.recordCount, signature: item.signature,
        identicalToBaseline: item.identicalToBaseline === true, requestContainsInput: item.requestContainsInput === true,
        ref: 'implementation-check/probe-results.json',
        detail: clip(`输入「${item.input}」→ ${item.observed ? `HTTP ${item.status} code=${item.code} 记录数=${item.recordCount}，首行「${item.firstRow || ''}」` : '未观察到响应'}；` +
          `请求体${item.requestContainsInput ? '包含' : '不包含'}该输入；与首屏结果${item.identicalToBaseline ? '完全相同' : '不同'}`),
      })
    })
  }
  return facts
}

const SYSTEM_PROMPT = `你是产品实现核对员。只依据用户给出的 facts 证据，对每条业务规则判断需求与产品实际实现的差异。
只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。

三种结论（只能三选一）：
NO_OBVIOUS_GAP：有足够正面证据（真实页面观察/接口响应/源码行为）支持实现与需求基本一致。这不是正式 PASS，只是初步核对。
GAP_FOUND：发现具体差异——功能缺失、部分实现、固定返回、Mock/硬编码、行为与需求不符、与需求冲突的额外行为。必须写明具体问题。
UNKNOWN：证据不足——页面不可达、接口不可观察、权限不足、源码不可访问、测试数据不足。

硬规则：
1. 源码检索不到不等于未实现；只有 negative/检索未命中证据时必须 UNKNOWN。
2. HTTP 200 不等于业务正确；页面能打开不等于功能完整实现。
3. 不同输入返回相同结果不能单独判定固定数据：必须结合请求参数是否真正参与处理、源码固定数组/Mock 等证据；只有响应相同而无其他佐证时判 UNKNOWN。
4. evidence 只能引用 facts 中真实存在的 id，不得编造；没有可引用证据时判 UNKNOWN。
5. 需求之外的额外行为写入 extraBehavior 与 extraBehaviors，只描述事实，不建议改需求、不生成用例。
6. 部分实现：implemented 写已观察到的范围，missing 写缺失范围，suggestion 指出需要人工拆分的步骤与断言。
7. 每个输入 unit 恰好输出一条 assessment；caseIds 只能从该 unit 给定的 caseIds 中选。

输出结构：
{"assessments":[{"ruleId":"","requirementId":"","caseIds":[],"result":"NO_OBVIOUS_GAP|GAP_FOUND|UNKNOWN","problem":"","implemented":"","missing":"","evidence":["事实id"],"confidence":"HIGH|MEDIUM|LOW","extraBehavior":"","suggestion":""}],"extraBehaviors":[{"behavior":"","evidence":["事实id"],"needsHumanConfirm":true}]}`

/**
 * 确定性护栏：AI 结论必须被证据约束。
 * - 非法枚举/无效证据引用 → 降级 UNKNOWN；
 * - 只有负面证据的 GAP_FOUND → UNKNOWN（检索不到≠未实现）；
 * - 固定数据类 GAP_FOUND 只有「响应相同」探测而无源码/参数佐证 → UNKNOWN；
 * - NO_OBVIOUS_GAP 必须有正面观察证据（注册表静态登记不算）。
 */
export function validateAssessments(raw, units, facts) {
  const factById = new Map(facts.map(fact => [fact.id, fact]))
  const unitByKey = new Map(units.map(unit => [unit.ruleId || unit.requirementId, unit]))
  const out = []
  const notes = []
  for (const item of Array.isArray(raw) ? raw : []) {
    const unit = unitByKey.get(String(item?.ruleId || item?.requirementId || ''))
    if (!unit) { notes.push(`丢弃无法对应规则的结论：${item?.ruleId || item?.requirementId || '(空)'}`); continue }
    let result = IMPLEMENTATION_RESULTS.includes(item.result) ? item.result : 'UNKNOWN'
    let problem = clip(item.problem, 600)
    if (!IMPLEMENTATION_RESULTS.includes(item.result)) notes.push(`${unit.ruleId || unit.requirementId}：非法结论 ${item.result}，降级 UNKNOWN`)
    const cited = [...new Set((Array.isArray(item.evidence) ? item.evidence : []).map(String))]
      .filter(id => factById.has(id))
    const invalid = (Array.isArray(item.evidence) ? item.evidence : []).filter(id => !factById.has(String(id)))
    if (invalid.length) notes.push(`${unit.ruleId || unit.requirementId}：无效证据引用 ${invalid.join('、')} 已剔除`)
    const citedFacts = cited.map(id => factById.get(id))
    const positive = citedFacts.filter(fact => fact.positive === true || (fact.kind === 'source' && !fact.negative))
    const negativeOnly = citedFacts.length > 0 && citedFacts.every(fact => fact.negative === true)
    if (!citedFacts.length) {
      if (result !== 'UNKNOWN') notes.push(`${unit.ruleId || unit.requirementId}：无可引用证据，降级 UNKNOWN`)
      result = 'UNKNOWN'
      problem = clip(`${problem}；证据不足（无有效证据引用）`, 600)
    } else if (result === 'GAP_FOUND' && negativeOnly) {
      result = 'UNKNOWN'
      problem = clip(`${problem}；仅有检索未命中等负面证据，不能据此判未实现`, 600)
      notes.push(`${unit.ruleId || unit.requirementId}：仅负面证据，GAP_FOUND 降级 UNKNOWN`)
    } else if (result === 'GAP_FOUND' && /固定|mock|硬编码|写死|stub/i.test(problem)) {
      const probeOnly = citedFacts.every(fact => ['probe', 'registry', 'snapshot', 'patrol'].includes(fact.kind))
      const identicalOnly = citedFacts.filter(fact => fact.kind === 'probe').every(fact => fact.identicalToBaseline !== false)
      const hasSourceCorroboration = citedFacts.some(fact => fact.kind === 'source' && fact.suspect === 'fixed-data')
      const paramMissing = citedFacts.some(fact => fact.kind === 'probe' && fact.requestContainsInput === false)
      if (probeOnly && identicalOnly && !hasSourceCorroboration && !paramMissing) {
        result = 'UNKNOWN'
        problem = clip(`${problem}；仅凭不同输入响应相同不足以判定固定数据，需源码或参数参与证据`, 600)
        notes.push(`${unit.ruleId || unit.requirementId}：固定数据证据不足，降级 UNKNOWN`)
      }
    } else if (result === 'NO_OBVIOUS_GAP' && !positive.length) {
      result = 'UNKNOWN'
      problem = clip(`${problem}；缺少正面观察证据（静态登记不足以确认行为一致）`, 600)
      notes.push(`${unit.ruleId || unit.requirementId}：无正面证据，NO_OBVIOUS_GAP 降级 UNKNOWN`)
    }
    const allowedCases = new Set(unit.caseIds || [])
    const caseIds = (Array.isArray(item.caseIds) ? item.caseIds : []).map(String).filter(id => allowedCases.has(id))
    out.push({
      ruleId: unit.ruleId || '', requirementId: unit.requirementId,
      caseIds: caseIds.length ? caseIds : [...(unit.caseIds || [])],
      result, problem, implemented: clip(item.implemented, 500), missing: clip(item.missing, 500),
      evidence: cited, confidence: ['HIGH', 'MEDIUM', 'LOW'].includes(item.confidence) ? item.confidence : 'LOW',
      extraBehavior: clip(item.extraBehavior, 500), suggestion: clip(item.suggestion, 500),
    })
  }
  return { assessments: out, notes }
}

function parseJson(content) {
  const text = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  return JSON.parse(text)
}

/** 审批侧：读取人工决定。无 Sheet/空表 → null（旧任务行为不变）。DEFER 必须留原因。 */
export function inspectImplementation(rows, { active = [], excluded = [] } = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter(row => row && Object.values(row).some(value => String(value ?? '').trim()))
  if (!list.length) return null
  const activeIds = new Set(active.map(item => item.id))
  const excludedIds = new Set(excluded.map(item => item.id))
  const problems = []
  const byCase = new Map()
  const rank = { AUTO: 0, MANUAL: 1, DEFER: 2 }
  for (const row of list) {
    const raw = String(row['人工决定'] ?? '').trim()
    const decision = raw || 'AUTO'
    const label = String(row.ruleId || row.caseId || row['需求内容'] || '(未知行)').slice(0, 40)
    if (!IMPLEMENTATION_DECISIONS.includes(decision)) { problems.push(`实现核对「${label}」人工决定非法：${raw}（只能 AUTO/MANUAL/DEFER）`); continue }
    const opinion = String(row['人工意见'] ?? '').trim()
    if (decision === 'DEFER' && !opinion) { problems.push(`实现核对「${label}」选择 DEFER 必须在人工意见填写暂缓原因`); continue }
    const ids = String(row.caseId ?? '').split(/[、,，;；\s]+/).map(value => value.trim()).filter(Boolean)
    for (const id of ids) {
      if (excludedIds.has(id)) continue
      if (!activeIds.has(id)) { problems.push(`实现核对引用了审批清单之外的用例 ${id}`); continue }
      const reason = opinion || clip(row['发现的问题'], 200) || (decision === 'MANUAL' ? '人工测试（实现核对人工决定）' : '')
      const prev = byCase.get(id)
      if (!prev || rank[decision] > rank[prev.decision]) {
        byCase.set(id, { decision, reason, opinion, ruleIds: row.ruleId ? [String(row.ruleId)] : [] })
      } else if (prev.decision === decision && row.ruleId) {
        prev.ruleIds.push(String(row.ruleId))
      }
    }
  }
  if (problems.length) throw new Error(`实现核对审核未通过：\n${problems.join('\n')}`)
  const decisions = Object.fromEntries(byCase)
  return {
    decisions, rowCount: list.length,
    manual: [...byCase.entries()].filter(([, item]) => item.decision === 'MANUAL').map(([id]) => id),
    deferred: [...byCase.entries()].filter(([, item]) => item.decision === 'DEFER').map(([id, item]) => ({ caseId: id, reason: item.reason })),
  }
}

/** 把核对结果写进现有 review.xlsx（复用 artifacts.py，保留其他 Sheet 与人工填写）。 */
export function applyImplementationSheet(dir, record, { carry = null } = {}) {
  const payloadFile = path.join(dir, 'implementation-check', 'sheet-payload.json')
  fs.mkdirSync(path.dirname(payloadFile), { recursive: true })
  write(payloadFile, { rows: record.sheetRows || [], previous: record.sheetBaseline || {}, meta: {
    taskId: record.taskId, module: record.module, createdAt: record.createdAt, assessmentHash: record.assessmentHash,
  } })
  const args = ['implementation', '--source', payloadFile, '--target', path.join(dir, 'review.xlsx')]
  if (carry) args.push('--carry', carry)
  return runPythonJson(ARTIFACTS, args)
}

const AI_COLUMNS = ['ruleId', 'caseId', '页面模块', '需求内容', 'AI核对结果', '发现的问题', '已实现范围', '未实现范围', '证据', '可信程度', '需求外行为', 'AI建议']

function sheetRows(assessments, units, facts, moduleName) {
  const factById = new Map(facts.map(fact => [fact.id, fact]))
  const unitByKey = new Map(units.map(unit => [unit.ruleId || unit.requirementId, unit]))
  return assessments.map(item => {
    const unit = unitByKey.get(item.ruleId || item.requirementId) || {}
    const row = {
      rowKey: item.ruleId || item.requirementId,
      ruleId: item.ruleId || '', caseId: (item.caseIds || []).join('、'), '页面模块': moduleName,
      '需求内容': unit.requirementText || '', 'AI核对结果': item.result, '发现的问题': item.problem || '',
      '已实现范围': item.implemented || '', '未实现范围': item.missing || '',
      '证据': (item.evidence || []).map(id => `${id} ${factById.get(id)?.ref || ''}`.trim()).join('\n'),
      '可信程度': item.confidence, '需求外行为': item.extraBehavior || '', 'AI建议': item.suggestion || '',
    }
    return row
  })
}

export async function runImplementationCheck(options, deps = {}) {
  const dir = taskDirOf(options.task)
  const task = read(path.join(dir, 'task.json'))
  if (task.state !== 'AWAITING_REVIEW') {
    throw new Error(`任务 ${task.id} 当前 ${task.state}：实现核对只在 AWAITING_REVIEW（人工审核前）运行；请先 qa:start 生成 review.xlsx`)
  }
  const key = resolveModuleKey(options.module)
  const moduleName = MODULES[key].name
  const index = read(path.join(dir, 'index.json'), { requirements: [] })
  const requirements = (index.requirements || []).filter(item => item.module === moduleName || item.module === key)
  if (!requirements.length) throw new Error(`任务 ${task.id} 没有 ${moduleName} 模块的需求`)
  const reqIds = new Set(requirements.map(item => item.id))
  const rules = (read(path.join(dir, 'rules.json'), { rules: [] }).rules || []).filter(rule => reqIds.has(rule.requirementId))
  const cases = (read(path.join(dir, 'models.json'), []) || []).filter(item => String(item.id || '').startsWith(`${key}-`))
  const casesByReq = new Map()
  for (const item of cases) for (const req of item.reqs || []) {
    if (!casesByReq.has(req)) casesByReq.set(req, [])
    casesByReq.get(req).push(item)
  }
  const units = []
  for (const requirement of requirements) {
    const reqRules = rules.filter(rule => rule.requirementId === requirement.id)
    const reqCases = casesByReq.get(requirement.id) || []
    const brief = reqCases.map(item => ({ id: item.id, title: item.title, steps: (item.steps || []).map(step => step.text), expected: (item.expected || []).map(item2 => item2.text) }))
    if (reqRules.length) {
      for (const rule of reqRules) units.push({ ruleId: rule.id, requirementId: requirement.id, requirementText: requirement.text,
        condition: rule.condition || '', expected: rule.expected || '', ruleStatus: rule.status,
        caseIds: reqCases.map(item => item.id), cases: brief })
    } else {
      units.push({ ruleId: '', requirementId: requirement.id, requirementText: requirement.text, condition: '', expected: '',
        caseIds: reqCases.map(item => item.id), cases: brief })
    }
  }

  const registry = read(path.join(ROOT, 'config', 'site', 'pages.json'), { pages: [] })
  const pages = modulePages(registry.pages || [], key)
  const source = collectSourceFacts({ sourceRoot: options.sourceRoot, pages, key })
  const facts = [...registryFacts(pages), ...snapshotFacts(dir, key), ...patrolFacts(pages), ...source.facts]
  const env = deps.env || runtimeEnvironment({ ...qaAiEnvironment(), BASE_URL: task.baseUrl, BASE_URL_181: task.baseUrl,
    ...(options.sourceRoot ? { IMPL_SOURCE_ROOT: path.resolve(String(options.sourceRoot)) } : {}) })
  const inputs = deps.inputs || probeInputs(ROOT)
  const probe = deps.probe ? await deps.probe({ dir, pages, inputs, env })
    : options.probe === false ? { ran: false, skipped: true, reason: '--no-probe 显式跳过浏览器探测', pages: [], results: [] }
      : runLiveProbe({ dir, pages, inputs, env })
  facts.push(...probeFacts(probe))

  const createdAt = new Date().toISOString()
  const recordFile = path.join(dir, 'implementation-check.json')
  const previous = fs.existsSync(recordFile) ? read(recordFile, null) : null
  let modelKey = 'unknown'
  try { modelKey = qaAiSettings(env, ROOT).model } catch { /* 配置缺失时下面 chat 会报错并留痕 */ }
  const chat = deps.chat !== undefined ? deps.chat : callQaChat
  const assessments = []
  const extraBehaviors = []
  const validationNotes = []
  const batches = []
  for (let offset = 0; offset < units.length; offset += 6) batches.push(units.slice(offset, offset + 6))
  try {
    for (let index2 = 0; index2 < batches.length; index2++) {
      const batch = batches[index2]
      const payload = {
        module: `${key}(${moduleName})`, sourceAvailable: source.available, sourceNote: source.note,
        probe: { ran: probe.ran === true, inputs, reason: probe.reason || '' },
        units: batch.map(unit => ({ ruleId: unit.ruleId, requirementId: unit.requirementId, requirement: unit.requirementText,
          condition: unit.condition, expected: unit.expected, ruleStatus: unit.ruleStatus, caseIds: unit.caseIds, cases: unit.cases })),
        facts: facts.map(fact => ({ id: fact.id, kind: fact.kind, detail: fact.detail,
          ...(fact.negative ? { negative: true } : {}), ...(fact.positive ? { positive: true } : {}),
          ...(fact.suspect ? { suspect: fact.suspect } : {}),
          ...(fact.identicalToBaseline !== undefined ? { identicalToBaseline: fact.identicalToBaseline, requestContainsInput: fact.requestContainsInput } : {}) })),
      }
      const response = await chat({
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: JSON.stringify(payload) }],
        responseFormat: { type: 'json_object' }, label: `implcheck-b${index2 + 1}`, role: 'implementation-check',
        promptVersion: IMPLEMENTATION_PROMPT_VERSION, timeoutMs: 180_000, retries: 1,
      }, env)
      const parsed = parseJson(response.content)
      const validated = validateAssessments(parsed.assessments, batch, facts)
      assessments.push(...validated.assessments)
      validationNotes.push(...validated.notes)
      for (const item of Array.isArray(parsed.extraBehaviors) ? parsed.extraBehaviors : []) {
        extraBehaviors.push({ behavior: clip(item.behavior, 400),
          evidence: (Array.isArray(item.evidence) ? item.evidence : []).filter(id => facts.some(fact => fact.id === id)),
          needsHumanConfirm: item.needsHumanConfirm !== false })
      }
      console.log(`[impl-check] 批次 ${index2 + 1}/${batches.length} 完成：${validated.assessments.length} 条结论`)
    }
  } catch (error) {
    write(recordFile, { schemaVersion: 1, taskId: task.id, module: key, createdAt, state: 'FAILED',
      sourceAvailable: source.available, sourceRoot: options.sourceRoot ? path.resolve(String(options.sourceRoot)) : null,
      model: modelKey, promptVersion: IMPLEMENTATION_PROMPT_VERSION, error: String(error?.message || error),
      assessmentResults: [], evidence: facts, relatedCaseIds: [], assessmentHash: digest([]),
      probe: { ran: probe.ran === true, inputs }, extraBehaviors: [], validationNotes })
    throw new Error(`AI 实现核对失败（已留痕，未写入任何核对结论）：${error?.message || error}`)
  }

  const rows = sheetRows(assessments, units, facts, moduleName)
  const baseline = Object.fromEntries(rows.map(row => [row.rowKey, Object.fromEntries(AI_COLUMNS.map(column => [column, row[column] ?? '']))]))
  const relatedCaseIds = [...new Set(assessments.flatMap(item => item.caseIds || []))]
  const record = {
    schemaVersion: 1, taskId: task.id, module: key, createdAt, state: 'COMPLETED',
    sourceAvailable: source.available, sourceRoot: options.sourceRoot ? path.resolve(String(options.sourceRoot)) : null,
    model: modelKey, promptVersion: IMPLEMENTATION_PROMPT_VERSION,
    assessmentResults: assessments, evidence: facts, relatedCaseIds,
    assessmentHash: digest(assessments), extraBehaviors, validationNotes,
    probe: { ran: probe.ran === true, inputs, reason: probe.reason || '' },
    sheetRows: rows, sheetBaseline: baseline,
    previousAssessmentHash: previous?.assessmentHash || null,
  }
  write(recordFile, record)
  const sheet = applyImplementationSheet(dir, record)
  const counts = Object.fromEntries(IMPLEMENTATION_RESULTS.map(result => [result, assessments.filter(item => item.result === result).length]))
  console.log(`[impl-check] ${task.id} ${moduleName}：${JSON.stringify(counts)}；需求外行为 ${extraBehaviors.length} 条；Sheet ${sheet.rows} 行`)
  console.log(`[impl-check] 记录 ${path.relative(ROOT, recordFile)}；人工审核入口 ${path.relative(ROOT, path.join(dir, 'review.xlsx'))}#${IMPLEMENTATION_SHEET}`)
  return { dir, record, sheet, counts }
}

export function parseCheckArgs(argv) {
  const out = { probe: true }
  const valueFlags = { '--task': 'task', '--module': 'module', '--source-root': 'sourceRoot' }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--no-probe') out.probe = false
    else if (valueFlags[flag]) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${flag} 缺少值`)
      out[valueFlags[flag]] = argv[++i]
    } else throw new Error(`未知参数 ${flag}`)
  }
  if (!out.task) throw new Error('请传 --task <任务号>')
  if (!out.module) throw new Error('请传 --module <模块>，例如 --module Activity')
  return out
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runImplementationCheck(parseCheckArgs(process.argv.slice(2))).catch(error => {
    console.error(`[impl-check] ${error.message}`)
    process.exitCode = 1
  })
}