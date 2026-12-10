/**
 * 需求变更影响报告（PR 5A / A4）。
 *
 * 生成与签署是两件事：
 *   - build 只根据 change-manifest + impact-graph + asset 事实落表，审核结论列留空；
 *   - sign 读取人工填写的工作表，逐条校验后写回 manifest.review。
 *
 * 为什么必须逐条签：报告的价值在于「哪条变化被确认、哪条被判定不构成业务变化」。
 * 允许批量「全部确认」等于把审核变成点一下按钮；这里要求每一行都有结论，
 * 「不构成业务变化」还必须写理由，「待进一步确认」不会被当成无影响放行。
 */
import fs from 'node:fs'
import path from 'node:path'
import { read, write } from './model.mjs'
import { runPythonJson } from '../lib/python.mjs'
import { changesRoot } from './requirement-versions.mjs'
import { REPORTABLE_TYPES, changeMetrics } from './change-detection.mjs'
import { impactOfChanges, brokenReport, pageUsageOf } from './impact-graph.mjs'
import { assessRisk, combineRisk } from './risk.mjs'

const XLSX = 'scripts/workflow/governance_xlsx.py'

const joinIds = (ids = []) => [...new Set(ids)].filter(Boolean).join('、')

/** 一条变化涉及的需求集合：合并/拆分时两侧都要算影响，否则会漏掉旧规则。 */
function requirementIdsOf(change) {
  return [...new Set([change.newRequirementId, change.requirementId,
    ...(change.mergedFrom || []), ...(change.splitInto || [])].filter(Boolean))]
}

/** 把影响图的节点 key 变成人能核对的标签。 */
function labelsOf(graph, kind, keys) {
  return keys.map((key) => {
    const node = (graph.nodes || []).find((item) => item.id === `${kind}:${key}`)
    return node?.label ? `${key}（${node.label}）` : key
  })
}

export function buildChangeReport({ manifest, graph, snapshot, cases = [], history = {}, catalog = {} } = {}) {
  if (!manifest || !graph) throw new Error('需求变更报告需要 change-manifest 与 impact-graph')
  const requirements = new Map((snapshot?.index?.requirements || []).map((req) => [req.id, req]))
  const allCases = new Map((cases || []).map((testCase) => [testCase.id, testCase]))
  const pageUsage = Object.fromEntries(Object.entries(pageUsageOf(graph)).map(([page, ids]) => [page, ids.length]))
  const reportable = (manifest.changes || []).filter((change) => REPORTABLE_TYPES.includes(change.type))
  const impacts = impactOfChanges(graph, reportable)
  const rows = [], riskList = []
  reportable.forEach((change, index) => {
    // 合并/拆分：把两侧需求的影响并起来，不能只看匹配到的那一条。
    // 旧编号在新版本里可能已经没有需求节点（已合并/删除），这些不参与影响合并，
    // 否则会把「旧需求不存在」误报成追溯断裂。
    const graphRequirementIds = new Set((graph.nodes || []).filter((node) => node.type === 'requirement').map((node) => node.key))
    const perRequirement = requirementIdsOf(change).filter((requirementId) => graphRequirementIds.has(requirementId))
      .map((requirementId) => impactOfChanges(graph, [{
        changeId: change.changeId, type: change.type, requirementId, newRequirementId: requirementId, evidenceChanges: []
      }])[0]).filter(Boolean)
    const impact = {
      ...impacts[index],
      ruleIds: [...new Set([...impacts[index].ruleIds, ...perRequirement.flatMap((item) => item.ruleIds)])],
      scenarioIds: [...new Set([...impacts[index].scenarioIds, ...perRequirement.flatMap((item) => item.scenarioIds)])],
      caseIds: [...new Set([...impacts[index].caseIds, ...perRequirement.flatMap((item) => item.caseIds)])],
      assertionIds: [...new Set([...impacts[index].assertionIds, ...perRequirement.flatMap((item) => item.assertionIds)])],
      pageIds: [...new Set([...impacts[index].pageIds, ...perRequirement.flatMap((item) => item.pageIds)])],
      reasons: [...new Set([...(impacts[index].reasons || []), ...perRequirement.flatMap((item) => item.reasons || [])])],
      complete: impacts[index].complete && perRequirement.every((item) => item.complete)
    }
    change.affectedRuleIds = impact.ruleIds
    change.affectedScenarioIds = impact.scenarioIds
    change.affectedCaseIds = impact.caseIds
    const affectedCases = impact.caseIds.map((id) => allCases.get(id)).filter(Boolean)
    const requirement = requirements.get(change.newRequirementId) || requirements.get(change.requirementId)
    const risk = assessRisk({ change, impact, requirement, cases: affectedCases, history, pageUsage })
    riskList.push(risk)
    const reasons = [
      ...(change.basis || []),
      ...(impact.reasons || []),
      ...(impact.complete ? [] : ['追溯关系不完整，按扩大范围处理'])
    ]
    rows.push({
      旧需求编号: joinIds(change.oldRequirementIds || [change.requirementId]) || '(无)',
      新需求编号: joinIds(change.newRequirementIds || [change.newRequirementId]) || '(无)',
      旧需求内容: change.oldText || '',
      新需求内容: change.newText || '',
      变化类型: change.typeLabel || change.type,
      受影响规则: joinIds(labelsOf(graph, 'rule', impact.ruleIds)),
      受影响场景: joinIds(impact.scenarioIds),
      受影响用例: joinIds(impact.caseIds),
      受影响断言: joinIds(impact.assertionIds.map((id) => id.replace(':', ' / '))),
      受影响页面能力: joinIds(labelsOf(graph, 'pageObject', impact.pageIds)),
      影响原因: reasons.join('；'),
      风险等级: risk.level,
      人工审核结论: '',
      审核意见: '',
      变更编号: change.changeId,
      业务语义变化: change.businessChange === 'yes' ? '实质变化' : change.businessChange === 'no' ? '不构成业务变化' : '待确认',
      置信度: change.confidence,
      判定依据: (change.basis || []).join('；')
    })
  })
  const evidenceRows = (manifest.evidenceChanges || []).map((item) => ({
    变更编号: (manifest.changes || []).find((change) => (change.evidenceChanges || []).some((entry) => entry.key === item.key))?.changeId || '',
    证据键: item.key,
    变化类型: item.change === 'added' ? '新增证据' : item.change === 'removed' ? '删除证据' : '证据内容变化',
    旧证据编号: item.oldEvidenceId,
    新证据编号: item.newEvidenceId,
    原文块: item.blockId,
    新原文块: item.newBlockId,
    旧状态: item.oldStatus,
    新状态: item.newStatus,
    涉及需求: joinIds(item.requirementIds),
    人工审核结论: '',
    审核意见: ''
  }))
  const brokenRows = (graph.broken || []).map((item, index) => ({
    编号: `BROKEN-${String(index + 1).padStart(3, '0')}`,
    严重程度: item.severity === 'blocks' ? '阻断' : '提示',
    来源文件: item.source?.file || '',
    来源字段: item.source?.field || '',
    来源对象: item.source?.id || '',
    说明: item.message
  }))
  const overall = combineRisk(riskList)
  const complete = (manifest.changes || []).filter((change) => REPORTABLE_TYPES.includes(change.type))
    .every((change) => change.review?.decision === '确认变化' || change.review?.decision === '不构成业务变化')
  return {
    rows, evidenceRows, brokenRows,
    risk: overall,
    impacts: Object.fromEntries(impacts.map((item) => [item.changeId, item])),
    summary: {
      changes: reportable.length,
      rowsWithImpact: rows.filter((row) => row.受影响规则).length,
      unlinkedRows: rows.filter((row) => !row.受影响规则).length,
      overallRisk: overall.level,
      decisionComplete: complete
    },
    notes: [
      `变更编号：${manifest.changeId}`,
      `风险汇总：${overall.level}（${overall.basis.join('；') || '无触发项'}）`,
      `断裂关系：${graph.broken?.length || 0} 条；断裂未修复前不得依据本报告缩小回归范围`,
      complete ? '全部变化已有人工结论，可进入回归计划审批。' : '仍存在未签署或「待进一步确认」的变化。'
    ]
  }
}

export function changeDirOf(changeId, { root } = {}) {
  return path.join(changesRoot(root), changeId)
}

/** 写入变更目录：manifest / graph / xlsx / markdown 一次落盘，manifest 最后写保证目录完整。 */
export function writeChangeArtifacts({ manifest, graph, report, root } = {}) {
  const dir = changeDirOf(manifest.changeId, { root })
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, '需求变更影响分析.xlsx')
  const payloadFile = path.join(dir, 'change-review.json')
  const payload = {
    range: `${manifest.from.versionId} → ${manifest.to.versionId}`,
    rows: report.rows, evidenceRows: report.evidenceRows, brokenRows: report.brokenRows, notes: report.notes
  }
  write(payloadFile, payload)
  runPythonJson(XLSX, ['change-review', '--source', payloadFile, '--target', target])
  write(path.join(dir, 'impact-graph.json'), graph)
  write(path.join(dir, 'change-manifest.json'), manifest)
  fs.writeFileSync(path.join(dir, 'change-report.md'), renderMarkdown(manifest, report, target))
  return { dir, workbook: target, manifest: path.join(dir, 'change-manifest.json'),
    graph: path.join(dir, 'impact-graph.json') }
}

function renderMarkdown(manifest, report, workbook) {
  const lines = [
    `# 需求变更影响分析：${manifest.changeId}`,
    '',
    `- 版本：${manifest.from.versionId} → ${manifest.to.versionId}`,
    `- 变化：${manifest.summary.total} 条（实质变化 ${manifest.summary.substantive}，待审核 ${manifest.summary.pendingReview}）`,
    `- 整体风险：${report.risk.level}`,
    `- 审核表：[${path.basename(workbook)}](${encodeURI(path.basename(workbook))})`,
    '',
    '| 变化 | 类型 | 业务结论 | 受影响规则 | 受影响用例 | 风险 |',
    '| --- | --- | --- | --- | --- | --- |'
  ]
  for (const row of report.rows) {
    lines.push(`| ${row.变更编号} | ${row.变化类型} | ${row.业务语义变化} | ${row.受影响规则 || '—'} | ${row.受影响用例 || '—'} | ${row.风险等级} |`)
  }
  if (report.brokenRows.length) {
    lines.push('', '## 断裂关系', '')
    for (const row of report.brokenRows) lines.push(`- ${row.编号} ${row.说明}（${row.来源文件} / ${row.来源字段} / ${row.来源对象}）`)
  }
  lines.push('', '## 审核说明', '')
  for (const note of report.notes) lines.push(`- ${note}`)
  return `${lines.join('\n')}\n`
}

/**
 * 回写人工结论。
 * 所有变化都必须有结论；「不构成业务变化」必须有理由；「待进一步确认」不算完成。
 */
export function signChangeReview({ changeId, workbook, root, at = new Date().toISOString() } = {}) {
  const dir = changeDirOf(changeId, { root })
  const manifestFile = path.join(dir, 'change-manifest.json')
  if (!fs.existsSync(manifestFile)) throw new Error(`变更记录不存在：${changeId}`)
  const manifest = read(manifestFile)
  const table = workbook || path.join(dir, '需求变更影响分析.xlsx')
  const parsed = runPythonJson(XLSX, ['read', '--source', table, '--target', 'change'])
  const rows = parsed['需求变更影响分析'] || []
  const byId = new Map()
  for (const row of rows) {
    const changeIdValue = String(row.变更编号 || '').trim()
    if (!changeIdValue) continue
    if (byId.has(changeIdValue)) throw new Error(`审核表出现重复变更编号：${changeIdValue}`)
    byId.set(changeIdValue, row)
  }
  const problems = []
  const squeeze = (value) => String(value ?? '').replace(/\s+/g, '')
  const reportable = manifest.changes.filter((change) => REPORTABLE_TYPES.includes(change.type))
  for (const change of reportable) {
    const row = byId.get(change.changeId)
    if (!row) { problems.push(`${change.changeId} 不在审核表中（表被删行或编号被改）`); continue }
    // 审核表被改写时不能只看签字：原文/类型变了，签的就不再是那条变化。
    if (squeeze(row.旧需求内容) !== squeeze(change.oldText) || squeeze(row.新需求内容) !== squeeze(change.newText)) {
      problems.push(`${change.changeId} 的原文内容与 manifest 不一致（审核表被改写），请重新生成审核表`)
      continue
    }
    if (String(row.变化类型 || '').trim() !== (change.typeLabel || change.type)) {
      problems.push(`${change.changeId} 的变化类型与 manifest 不一致（审核表被改写）`)
      continue
    }
    const decision = String(row.人工审核结论 || '').trim()
    const opinion = String(row.审核意见 || '').trim()
    if (!['确认变化', '不构成业务变化', '待进一步确认'].includes(decision)) {
      problems.push(`${change.changeId} 的审核结论为「${decision || '空'}」，必须逐条选择`)
      continue
    }
    if (decision === '不构成业务变化' && !opinion) {
      problems.push(`${change.changeId} 被判为不构成业务变化，但未写审核意见：不能用空理由放行`)
      continue
    }
    if (decision === '待进一步确认' && !opinion) {
      problems.push(`${change.changeId} 标为待进一步确认，但未写需要确认什么`)
      continue
    }
    change.review = { decision, opinion, at }
  }
  if (problems.length) throw new Error(`需求变更审核未通过：\n${problems.join('\n')}`)
  const remaining = reportable.filter((change) => !['确认变化', '不构成业务变化'].includes(change.review?.decision))
  manifest.reviewedAt = at
  manifest.approved = remaining.length === 0
  manifest.pendingReview = remaining.map((change) => change.changeId)
  write(manifestFile, manifest)
  write(path.join(dir, 'change-decisions.json'), {
    at, approved: manifest.approved,
    decisions: reportable.map((change) => ({ changeId: change.changeId, ...change.review }))
  })
  return { approved: manifest.approved, pending: manifest.pendingReview.length, manifest }
}

export { changeMetrics }
