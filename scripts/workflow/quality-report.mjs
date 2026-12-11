/**
 * PR 6C：质量运营报告（C7）。
 *
 * 输出：
 *   defect-ledger.json / defect-history.json / quality-trends.json /
 *   quality-dashboard.xlsx / release-quality-report.md
 *
 * 口径：
 *   - 只把台账、归因、批次结果、清单校验结论整理成事实视图，不做发布判定；
 *   - 「新增/已解决/重新打开/未解决高风险」都从 history 与 status 复算，不由 AI 给结论；
 *   - 每条缺陷都给出 需求 → 规则 → 场景 → 用例 → 断言 → 证据 → 批次 的可回溯链；
 *   - 按版本 / 模块 / 需求 / 批次四个维度切片，缺数据的维度标「缺测」而不是填 0 冒充已统计。
 */
import fs from 'node:fs'
import path from 'node:path'
import { read, write } from './model.mjs'
import { runPythonJson } from '../lib/python.mjs'
import { qualityRoot } from './defect-ledger.mjs'
import { qualityTrends } from './quality-trends.mjs'

const text = (value) => String(value ?? '').trim()
const stamp = () => new Date().toISOString()
const XLSX = 'scripts/workflow/quality_xlsx.py'
const CLOSED = new Set(['CLOSED', 'WONT_FIX'])
const join = (list) => (list || []).map(text).filter(Boolean)

/** 模块口径：用例编号前缀（AI-001 → AI）；取不到时归到「未标注」。 */
export function moduleOf(caseId, models = []) {
  const found = models.find((item) => text(item.id) === text(caseId))
  if (text(found?.module)) return text(found.module)
  const id = text(caseId)
  const match = id.match(/^([A-Za-z]+)-/)
  return match ? match[1].toUpperCase() : id ? '未标注' : ''
}

function versionOfRun(runs, runId) {
  const run = runs.find((item) => text(item.runId) === text(runId))
  return text(run?.manifest?.requirementVersion) || text(run?.task?.version) || ''
}

function defectVersions(defect, runs) {
  const versions = new Set()
  const fromRuns = [defect.firstSeenRun, defect.lastSeenRun,
    ...(defect.verificationRuns || []).map((v) => v.runId)].map((id) => versionOfRun(runs, id)).filter(Boolean)
  fromRuns.forEach((v) => versions.add(v))
  if (!versions.size) versions.add('未关联批次')
  return [...versions]
}

function statusCounts(defects) {
  const out = {}
  for (const defect of defects) out[defect.status || 'UNKNOWN'] = (out[defect.status || 'UNKNOWN'] || 0) + 1
  return out
}

/**
 * @param {object} input
 * @param {object} [input.ledger]      defect-ledger.json
 * @param {object} [input.triage]      failure-triage.json
 * @param {Array}  [input.runs]        [{ runId, results, manifest, task }]
 * @param {Array}  [input.runChecks]   [{ runId, evidenceComplete, ok, problems }]
 * @param {Array}  [input.models]      用例模型（用于模块归属）
 * @param {object} [input.task]        工作流任务（版本/批次）
 */
export function buildQualityReport({ ledger = null, triage = null, runs = [], runChecks = [],
  models = [], task = null, at = stamp() } = {}) {
  const defects = ledger?.defects || []
  const history = ledger?.history || []
  const flakyCases = triage?.flakyCases || []
  const byRun = new Map()

  // ---------- 缺陷维度视图 ----------
  const newDefects = defects.filter((d) => d.status === 'NEW').map((d) => d.defectId)
  const resolved = defects.filter((d) => d.status === 'CLOSED').map((d) => d.defectId)
  const reopened = defects.filter((d) => d.status === 'REOPENED'
    || (d.history || []).some((h) => h.to === 'REOPENED')).map((d) => d.defectId)
  const unresolvedHighRisk = defects.filter((d) => !CLOSED.has(d.status) && ['P0', 'P1'].includes(d.priority))
    .map((d) => ({ defectId: d.defectId, priority: d.priority, status: d.status, title: d.title }))
  const waiverIds = new Set((ledger?.waivers || []).map((w) => w.defectId))

  // 按版本
  const versionMap = new Map()
  for (const defect of defects) {
    for (const version of defectVersions(defect, runs)) {
      const row = versionMap.get(version) || { version, defects: [], newCount: 0, resolved: 0,
        reopened: 0, unresolvedP0: 0, unresolvedP1: 0 }
      row.defects.push(defect.defectId)
      versionMap.set(version, row)
    }
    const versions = defectVersions(defect, runs)
    for (const version of versions) {
      const row = versionMap.get(version)
      if (defect.status === 'NEW') row.newCount += 1
      if (defect.status === 'CLOSED') row.resolved += 1
      if (reopened.includes(defect.defectId)) row.reopened += 1
      if (!CLOSED.has(defect.status) && defect.priority === 'P0' && !waiverIds.has(defect.defectId)) row.unresolvedP0 += 1
      if (!CLOSED.has(defect.status) && defect.priority === 'P1' && !waiverIds.has(defect.defectId)) row.unresolvedP1 += 1
    }
  }

  // 按模块
  const moduleMap = new Map()
  for (const defect of defects) {
    const modules = [...new Set(join(defect.caseIds).map((id) => moduleOf(id, models) || '未标注'))]
    for (const module of (modules.length ? modules : ['未标注'])) {
      const row = moduleMap.get(module) || { module, defects: [], unresolvedHighRisk: 0, flakyCases: 0 }
      row.defects.push(defect.defectId)
      if (!CLOSED.has(defect.status) && ['P0', 'P1'].includes(defect.priority)) row.unresolvedHighRisk += 1
      moduleMap.set(module, row)
    }
  }
  for (const item of flakyCases.filter((f) => f.flaky)) {
    const module = moduleOf(item.caseId, models) || '未标注'
    const row = moduleMap.get(module) || { module, defects: [], unresolvedHighRisk: 0, flakyCases: 0 }
    row.flakyCases += 1
    moduleMap.set(module, row)
  }

  // 按需求（含反向查询：某需求变化能找到历史关联缺陷）
  const requirementMap = new Map()
  for (const defect of defects) {
    const ids = join(defect.requirementIds).length ? join(defect.requirementIds) : ['未关联需求']
    for (const requirementId of ids) {
      const row = requirementMap.get(requirementId) || { requirementId, defects: [],
        ruleIds: new Set(), caseIds: new Set(), unresolvedHighRisk: 0 }
      row.defects.push(defect.defectId)
      join(defect.ruleIds).forEach((id) => row.ruleIds.add(id))
      join(defect.caseIds).forEach((id) => row.caseIds.add(id))
      if (!CLOSED.has(defect.status) && ['P0', 'P1'].includes(defect.priority)) row.unresolvedHighRisk += 1
      requirementMap.set(requirementId, row)
    }
  }
  const byRequirement = [...requirementMap.values()].map((row) => ({ ...row,
    ruleIds: [...row.ruleIds], caseIds: [...row.caseIds] })).sort((a, b) => a.requirementId.localeCompare(b.requirementId))

  // 按批次（执行覆盖 + 证据 + 该批次出现的缺陷）
  const allRunIds = [...new Set([
    ...runs.map((r) => text(r.runId)),
    ...defects.flatMap((d) => [text(d.firstSeenRun), text(d.lastSeenRun)]),
    ...(triage?.runIds || []),
    ...runChecks.map((c) => text(c.runId))
  ].filter(Boolean))].sort()
  const checkByRun = new Map(runChecks.map((c) => [text(c.runId), c]))
  for (const runId of allRunIds) {
    const run = runs.find((r) => text(r.runId) === runId) || {}
    const cases = run.results?.cases || {}
    const resultsOf = (kind) => Object.entries(cases).filter(([, c]) => c?.result === kind).map(([id]) => id)
    const check = checkByRun.get(runId)
    byRun.set(runId, {
      runId,
      version: versionOfRun(runs, runId) || text(task?.version) || '缺测',
      executed: Object.keys(cases).length,
      notRun: resultsOf('NOT_RUN'), blocked: resultsOf('BLOCKED'), skip: resultsOf('SKIP'),
      fail: resultsOf('FAIL'),
      evidenceComplete: check ? Boolean(check.evidenceComplete) : null,
      planId: text(run.manifest?.regressionPlanId),
      approvalRevision: run.manifest?.approvalRevision ?? null,
      planMatchesRun: run.manifest?.linkage?.planSelectedMatchesExecutionSet ?? null,
      newDefects: defects.filter((d) => text(d.firstSeenRun) === runId).map((d) => d.defectId),
      seenDefects: defects.filter((d) => [text(d.firstSeenRun), text(d.lastSeenRun)].includes(runId)).map((d) => d.defectId),
      flakyCaseIds: flakyCases.filter((f) => f.flaky
        && (f.sequence || []).some((step) => text(step).startsWith(`${runId}:`))).map((f) => f.caseId)
    })
  }
  const byRunList = [...byRun.values()]

  // 发布风险变化：按批次顺序累计未解决 P0/P1 与证据完整情况
  const riskTrend = byRunList.map((row) => {
    const upto = defects.filter((d) => !CLOSED.has(d.status)
      && (!text(d.firstSeenRun) || text(d.firstSeenRun) <= row.runId))
    const p0 = upto.filter((d) => d.priority === 'P0' && !waiverIds.has(d.defectId)).length
    const p1 = upto.filter((d) => d.priority === 'P1' && !waiverIds.has(d.defectId)).length
    return { runId: row.runId, version: row.version, unresolvedP0: p0, unresolvedP1: p1,
      evidenceComplete: row.evidenceComplete,
      riskLevel: p0 > 0 ? 'HIGH' : p1 > 0 || row.evidenceComplete === false ? 'MEDIUM' : 'LOW' }
  })

  // 回归覆盖：只展示事实，不把未执行算作通过
  const regressionCoverage = {
    runsWithPlan: byRunList.filter((r) => r.planId).map((r) => r.runId),
    approvedRevisions: [...new Set(byRunList.map((r) => r.approvalRevision).filter((v) => v !== null))],
    planMatchesRun: byRunList.filter((r) => r.planMatchesRun === true).length,
    planMismatch: byRunList.filter((r) => r.planMatchesRun === false).map((r) => r.runId),
    notRunCaseIds: [...new Set(byRunList.flatMap((r) => r.notRun))],
    blockedCaseIds: [...new Set(byRunList.flatMap((r) => r.blocked))],
    skipCaseIds: [...new Set(byRunList.flatMap((r) => r.skip))],
    evidenceCompleteRuns: byRunList.filter((r) => r.evidenceComplete === true).length,
    evidenceIncompleteRuns: byRunList.filter((r) => r.evidenceComplete === false).map((r) => r.runId),
    unverifiedRuns: byRunList.filter((r) => r.evidenceComplete === null).map((r) => r.runId)
  }

  // 可追溯链：每条缺陷都能回到原始需求与测试证据
  const traceability = defects.map((d) => ({
    defectId: d.defectId, title: d.title, status: d.status, priority: d.priority,
    requirementIds: join(d.requirementIds), ruleIds: join(d.ruleIds), scenarioIds: join(d.scenarioIds),
    caseIds: join(d.caseIds), assertionIds: join(d.assertionIds), evidenceIds: join(d.evidenceIds),
    firstSeenRun: text(d.firstSeenRun), lastSeenRun: text(d.lastSeenRun),
    occurrenceCount: Number(d.occurrenceCount || 0),
    verificationRuns: (d.verificationRuns || []).map((v) => ({ runId: text(v.runId), result: v.result,
      evidenceComplete: Boolean(v.evidenceComplete) })),
    chain: `需求 ${join(d.requirementIds).join('、') || '缺'} → 规则 ${join(d.ruleIds).join('、') || '缺'} → `
      + `场景 ${join(d.scenarioIds).join('、') || '缺'} → 用例 ${join(d.caseIds).join('、') || '缺'} → `
      + `断言 ${join(d.assertionIds).join('、') || '缺'} → 证据 ${join(d.evidenceIds).join('、') || '缺'}`
  }))

  const trends = qualityTrends({ triage, ledger, runChecks, runs })
  const summary = {
    totalDefects: defects.length, status: statusCounts(defects),
    newDefects: newDefects.length, resolved: resolved.length, reopened: reopened.length,
    unresolvedHighRisk: unresolvedHighRisk.length,
    waivedDefects: waiverIds.size, flakyCases: flakyCases.filter((f) => f.flaky).length,
    historyEntries: history.length, clusters: (triage?.clusters || []).length,
    failures: (triage?.failures || []).length
  }
  const risk = {
    '未解决 P0（未豁免）': unresolvedHighRisk.filter((d) => d.priority === 'P0').length,
    '未解决 P1（未豁免）': unresolvedHighRisk.filter((d) => d.priority === 'P1').length,
    '已豁免缺陷': waiverIds.size,
    '证据不完整批次': regressionCoverage.evidenceIncompleteRuns.length,
    '计划与执行不一致批次': regressionCoverage.planMismatch.length,
    'NOT_RUN 用例': regressionCoverage.notRunCaseIds.length,
    'BLOCKED 用例': regressionCoverage.blockedCaseIds.length,
    '疑似 Flaky 用例': summary.flakyCases,
    '最新风险等级': riskTrend.at(-1)?.riskLevel || '缺测',
    '门禁判定': '本报告不替代 scripts/release-gate.mjs；以 evaluateGate(quality=…) 的结论为准'
  }

  return {
    schemaVersion: 1, generatedAt: at,
    sources: { ledger: 'defect-ledger.json', triage: 'failure-triage.json',
      runs: runs.map((r) => text(r.runId)), runChecks: runChecks.length,
      metrics: trends.metrics.length, reportBasis: '台账 history/status + 批次 results + verifyRunManifest 结论' },
    summary,
    byVersion: [...versionMap.values()].sort((a, b) => a.version.localeCompare(b.version)),
    byModule: [...moduleMap.values()].sort((a, b) => a.module.localeCompare(b.module)),
    byRequirement,
    byRun: byRunList,
    riskTrend,
    regressionCoverage,
    flakyCases: flakyCases.map((f) => ({ caseId: text(f.caseId), flaky: Boolean(f.flaky),
      runCount: Number(f.runCount || 0), sequence: f.sequence || [], reason: text(f.reason) })),
    unresolvedHighRisk,
    traceability,
    metrics: trends.metrics,
    risk
  }
}

export function renderReleaseQualityReport(report) {
  const s = report.summary
  const lines = ['# 发布质量运营报告', '',
    `生成时间：${report.generatedAt}｜缺陷 ${s.totalDefects} 条｜失败记录 ${s.failures} 条｜聚类 ${s.clusters} 个`, '',
    '> 本报告只整理事实，不替代 `scripts/release-gate.mjs` 的发布判定；人工决策与豁免均留在台账 history 中。', '',
    '## 一、缺陷总览', '',
    `- 新增：${s.newDefects}；已解决（CLOSED）：${s.resolved}；重新打开：${s.reopened}；未解决高风险：${s.unresolvedHighRisk}`,
    `- 历史状态变化 ${s.historyEntries} 条；人工豁免 ${s.waivedDefects} 条；疑似 Flaky 用例 ${s.flakyCases} 个`, '',
    '| 状态 | 条数 |', '| --- | --- |',
    ...Object.entries(s.status).sort().map(([k, v]) => `| ${k} | ${v} |`), '',
    '## 二、按版本', '',
    '| 版本 | 缺陷数 | 新增 | 已解决 | 重开 | 未解决 P0 | 未解决 P1 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...report.byVersion.map((r) => `| ${r.version} | ${r.defects.length} | ${r.newCount} | ${r.resolved} | ${r.reopened} | ${r.unresolvedP0} | ${r.unresolvedP1} |`), '',
    '## 三、按模块', '',
    '| 模块 | 关联缺陷 | 未解决高风险 | Flaky 用例 |', '| --- | --- | --- | --- |',
    ...report.byModule.map((r) => `| ${r.module} | ${r.defects.length} | ${r.unresolvedHighRisk} | ${r.flakyCases} |`), '',
    '## 四、按需求（支持反向查询）', '',
    '| 需求 | 关联缺陷 | 关联规则 | 关联用例 | 未解决高风险 |', '| --- | --- | --- | --- | --- |',
    ...report.byRequirement.map((r) => `| ${r.requirementId} | ${r.defects.join('、') || '-'} | ${r.ruleIds.join('、') || '-'} | ${r.caseIds.join('、') || '-'} | ${r.unresolvedHighRisk} |`), '',
    '## 五、按测试批次与回归覆盖', '',
    '| 批次 | 版本 | 执行用例 | NOT_RUN | BLOCKED | SKIP | FAIL | 证据完整 | 计划一致 | 新增缺陷 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...report.byRun.map((r) => `| ${r.runId} | ${r.version} | ${r.executed} | ${r.notRun.length} | ${r.blocked.length} | ${r.skip.length} | ${r.fail.length} | ${r.evidenceComplete === null ? '未校验（缺测）' : r.evidenceComplete ? '是' : '否'} | ${r.planMatchesRun === null ? '缺测' : r.planMatchesRun ? '是' : '否'} | ${r.newDefects.length} |`), '',
    `- 计划与执行不一致批次：${report.regressionCoverage.planMismatch.join('、') || '无'}`,
    `- 证据不完整批次：${report.regressionCoverage.evidenceIncompleteRuns.join('、') || '无'}；未校验批次（缺测）：${report.regressionCoverage.unverifiedRuns.join('、') || '无'}`,
    `- NOT_RUN / BLOCKED / SKIP 一律不计为 PASS：${report.regressionCoverage.notRunCaseIds.length} / ${report.regressionCoverage.blockedCaseIds.length} / ${report.regressionCoverage.skipCaseIds.length} 条`, '',
    '## 六、发布风险变化', '',
    '| 批次 | 版本 | 未解决 P0 | 未解决 P1 | 证据完整 | 风险等级 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...report.riskTrend.map((r) => `| ${r.runId} | ${r.version} | ${r.unresolvedP0} | ${r.unresolvedP1} | ${r.evidenceComplete === null ? '缺测' : r.evidenceComplete ? '是' : '否'} | ${r.riskLevel} |`), '',
    '## 七、不稳定用例', '',
    '| 用例 | 执行次数 | 结果序列 | 判定 | 说明 |', '| --- | --- | --- | --- | --- |',
    ...(report.flakyCases.length ? report.flakyCases.map((f) => `| ${f.caseId} | ${f.runCount} | ${(f.sequence || []).join(' → ') || '缺测'} | ${f.flaky ? '疑似 Flaky' : '稳定'} | ${f.reason || '-'} |`)
      : ['| （无执行记录，缺测） | - | - | - | - |']), '',
    '## 八、质量趋势指标（真实分母，缺测为 null）', '',
    '| 指标 | 口径 | 分子 | 分母 | 取值 | 缺测处理 |', '| --- | --- | --- | --- | --- | --- |',
    ...report.metrics.map((m) => `| ${m.name} | ${m.formula} | ${m.numerator} | ${m.denominator ?? '—'} | ${m.value === null ? 'null（缺测）' : m.value} | ${m.missingPolicy} |`), '',
    '## 九、缺陷可追溯链', '',
    '每条缺陷都能回到：需求 → 业务规则 → 测试场景 → 测试用例 → 断言 → 实际失败证据 → 执行批次。', '',
    ...report.traceability.flatMap((d) => [
      `### ${d.defectId} · ${d.title}`, '',
      `- 状态 ${d.status}｜优先级 ${d.priority}｜首次 ${d.firstSeenRun || '缺'}｜最近 ${d.lastSeenRun || '缺'}｜出现 ${d.occurrenceCount} 次`,
      `- ${d.chain}`,
      `- 修复验证：${d.verificationRuns.length ? d.verificationRuns.map((v) => `${v.runId || '?'}=${v.result}（证据${v.evidenceComplete ? '完整' : '不完整'}）`).join('；') : '尚无验证记录'}`,
      ''
    ]),
    '## 十、数据来源与复算', '',
    `- 缺陷与状态历史：\`docs/quality-governance/defect-ledger.json\`（${s.historyEntries} 条 history，不可静默覆盖）`,
    '- 失败归因与聚类：`failure-triage.json` / `failure-clusters.json`',
    '- 执行证据：`run-manifest.json` / `evidence-manifest.json`，由 `run:verify` 实检哈希',
    '- 指标复算依据见各指标行的 `recompute` 字段，由 `quality-trends.json` 保存',
    '- 发布结论以 `scripts/release-gate.mjs --task … --quality-file …` 的 `evaluateGate(quality)` 输出为准', ''
  ]
  return lines.join('\n')
}

/**
 * 落盘五份产物。工作簿通过 quality_xlsx.py 生成（只展示不判定）。
 * @param {object} input 同 buildQualityReport，另可传 qualityDir / writeLedger
 */
export function writeQualityArtifacts({ qualityDir = '', ledger = null, writeLedger = false, ...input } = {}) {
  const dir = qualityDir || qualityRoot()
  fs.mkdirSync(dir, { recursive: true })
  const report = buildQualityReport({ ledger: ledger || undefined, ...input })
  const files = {
    ledger: path.join(dir, 'defect-ledger.json'),
    history: path.join(dir, 'defect-history.json'),
    trends: path.join(dir, 'quality-trends.json'),
    dashboard: path.join(dir, 'quality-dashboard.xlsx'),
    markdown: path.join(dir, 'release-quality-report.md')
  }
  if (writeLedger && ledger) {
    // 报告生成也要遵守「历史不可静默覆盖」：目标台账若已存在且 history 前缀不一致，直接拒绝。
    if (fs.existsSync(files.ledger)) {
      const existing = read(files.ledger)
      const old = existing.history || []
      const next = ledger.history || []
      if (next.length < old.length || old.some((item, i) => JSON.stringify(item) !== JSON.stringify(next[i]))) {
        throw new Error('缺陷历史被删改，拒绝写出报告；历史结论必须可追溯')
      }
    }
    write(files.ledger, ledger)
  }
  const defects = ledger?.defects || []
  write(files.history, { schemaVersion: 1, generatedAt: report.generatedAt,
    entries: ledger?.history || [],
    byDefect: defects.map((d) => ({ defectId: d.defectId, history: d.history || [],
      verificationRuns: d.verificationRuns || [] })),
    note: '状态变化必须留时间、操作者、原状态、新状态、原因与对应执行批次；历史不可静默覆盖' })
  write(files.trends, { schemaVersion: 1, generatedAt: report.generatedAt,
    sources: report.sources, metrics: report.metrics })
  fs.writeFileSync(files.markdown, renderReleaseQualityReport(report), 'utf8')
  const payload = { defects, metrics: report.metrics, risk: report.risk,
    summary: report.summary, byVersion: report.byVersion, byModule: report.byModule,
    byRequirement: report.byRequirement, byRun: report.byRun, riskTrend: report.riskTrend,
    regressionCoverage: report.regressionCoverage, flakyCases: report.flakyCases,
    traceability: report.traceability, unresolvedHighRisk: report.unresolvedHighRisk }
  const source = path.join(dir, '.quality-workbook.json')
  write(source, payload)
  runPythonJson(XLSX, ['dashboard', '--source', source, '--target', files.dashboard])
  return { report, files }
}
