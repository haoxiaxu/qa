/**
 * 资产治理报告与人工确认（PR 5B / B5）。
 *
 * 生成与签署分开，和需求变更审核一致：
 *   - 状态由关系计算，审核结论列留空；
 *   - 人工可以「确认失效 / 确认有效」，但两者都必须写理由；
 *   - 复用建议逐条签署，被拒绝的不会进入回归集，原资产始终保留。
 */
import fs from 'node:fs'
import path from 'node:path'
import { read, write } from './model.mjs'
import { runPythonJson } from '../lib/python.mjs'
import { assetsRoot } from './requirement-versions.mjs'
import { setStatus, decideReuse, assetKeyOf, ASSET_TYPES } from './asset-governance.mjs'

const XLSX = 'scripts/workflow/governance_xlsx.py'
const TYPE_LABELS = Object.freeze({ rule: '业务规则', scenario: '测试场景', testCase: '测试用例',
  assertion: '自动化断言', pageObject: '页面对象', ref: '页面元素' })
const STATUS_LABELS = Object.freeze({ ACTIVE: '正常有效', NEEDS_REVIEW: '待审核', OBSOLETE: '已过期',
  DUPLICATE: '疑似重复', BLOCKED: '环境/能力阻塞', UNMAPPED: '追溯断裂' })

function scopeOf(asset) {
  if (asset.type === 'rule') return `${(asset.caseIds || []).length} 条用例`
  if (asset.type === 'testCase') return `${(asset.scenarioIds || []).length} 个场景 / ${(asset.ruleIds || []).length} 条规则`
  if (asset.type === 'scenario') return `${(asset.caseIds || []).length} 条用例`
  return ''
}

export function buildAssetReport({ store, graph, suggestions = [] } = {}) {
  if (!store?.assets) throw new Error('资产报告需要 asset-status.json')
  const reuseByAsset = new Map()
  for (const suggestion of suggestions) {
    for (const asset of [...suggestion.reusableRules, ...suggestion.reusableScenarios, ...suggestion.reusableCases]) {
      const key = `${suggestion.newRequirementId}:${asset.assetId}`
      if (!reuseByAsset.has(asset.assetId)) reuseByAsset.set(asset.assetId, [])
      reuseByAsset.get(asset.assetId).push(key)
    }
  }
  const order = (asset) => `${ASSET_TYPES.indexOf(asset.type)}|${asset.id}`
  const rows = Object.values(store.assets).sort((a, b) => order(a).localeCompare(order(b))).map((asset) => {
    const duplicate = [...(asset.duplicateOf || [])]
    for (const near of asset.nearDuplicates || []) {
      duplicate.push(`${near.a === asset.id ? near.b : near.a}（相似${near.similarity}，${near.equivalent ? '待确认' : '不等价'}）`)
    }
    const history = (store.history || []).filter((item) => item.key === asset.key)
    const node = (graph?.nodes || []).find((item) => item.id === asset.key)
    return {
      资产编号: asset.id,
      资产类型: TYPE_LABELS[asset.type] || asset.type,
      当前状态: STATUS_LABELS[asset.status] || asset.status,
      原始需求: asset.requirementId || (asset.reqIds || []).join('、'),
      最近更新时间: asset.updatedAt || '',
      失效原因: asset.status === 'ACTIVE' ? '' : asset.reason,
      重复资产: [...new Set(duplicate)].join('、'),
      复用建议: (reuseByAsset.get(asset.id) || []).join('、'),
      影响范围: scopeOf(asset),
      人工审核结论: '',
      审核意见: '',
      历史状态变更: history.map((item) => `${item.at}: ${item.from || '(无)'} → ${item.to}（${item.reason}）`).join('\n'),
      追溯来源: node ? `${node.source?.file || ''} / ${node.source?.field || ''}` : (asset.source || []).join('、')
    }
  })
  const duplicateRows = []
  for (const item of store.duplicates?.trueDuplicates || []) {
    duplicateRows.push({ 资产类型: TYPE_LABELS[item.type] || item.type, 资产A: item.a, 资产B: item.b,
      相似度: 1, 是否等价: '等价', 判定依据: '步骤/预期/断言/规则归属签名完全一致',
      建议动作: `保留 ${item.a}，其余合并（需人工确认，不自动删除）`, 人工审核结论: '', 审核意见: '' })
  }
  for (const item of store.duplicates?.nearDuplicates || []) {
    duplicateRows.push({ 资产类型: '测试用例', 资产A: item.a, 资产B: item.b, 相似度: item.similarity,
      是否等价: item.equivalent ? '步骤与预期一致但规则归属不同' : '不等价',
      判定依据: item.reason,
      建议动作: item.equivalent ? '建议人工核对规则归属后再决定' : '不得合并',
      人工审核结论: '', 审核意见: '' })
  }
  const reuseRows = []
  for (const suggestion of suggestions) {
    for (const asset of [...suggestion.reusableRules, ...suggestion.reusableScenarios, ...suggestion.reusableCases]) {
      reuseRows.push({
        新需求: suggestion.newRequirementId,
        可复用资产: asset.assetId,
        资产类型: TYPE_LABELS[asset.type] || asset.type,
        当前状态: 'ACTIVE',
        相似度: asset.score,
        需调整前置条件: (asset.adjustments?.preconditions || []).join('；'),
        需调整预期结果: (asset.adjustments?.expected || []).join('；'),
        不可复用原因: '',
        人工审核结论: suggestion.decision || '',
        审核意见: suggestion.opinion || ''
      })
    }
    for (const item of suggestion.rejected) {
      reuseRows.push({ 新需求: suggestion.newRequirementId, 可复用资产: item.assetId,
        资产类型: TYPE_LABELS[item.type] || item.type, 当前状态: '', 相似度: '',
        需调整前置条件: '', 需调整预期结果: '', 不可复用原因: item.reason,
        人工审核结论: '', 审核意见: '' })
    }
  }
  return {
    rows, duplicateRows, reuseRows,
    summary: {
      assets: rows.length,
      byStatus: store.counts || {},
      duplicates: (store.duplicates?.trueDuplicates || []).length,
      nearDuplicates: (store.duplicates?.nearDuplicates || []).length,
      reuseSuggestions: suggestions.length,
      staleAssertions: Object.values(store.assets).filter((asset) => asset.type === 'assertion'
        && ['OBSOLETE', 'UNMAPPED'].includes(asset.status)).length
    },
    notes: [
      `版本：${store.versionId || '-'}`,
      `状态分布：${Object.entries(store.counts || {}).map(([status, count]) => `${STATUS_LABELS[status] || status} ${count}`).join(' / ')}`,
      'OBSOLETE / UNMAPPED / BLOCKED / DUPLICATE 资产不得进入正式回归集。',
      '重复资产只提供合并建议，不自动删除；相似但预期不同的用例不得合并。'
    ]
  }
}

export function writeAssetArtifacts({ store, report, suggestions = [], graph = null, root } = {}) {
  const dir = assetsRoot(root)
  fs.mkdirSync(dir, { recursive: true })
  const payloadFile = path.join(dir, 'asset-health.json')
  const target = path.join(dir, '测试资产健康度.xlsx')
  write(payloadFile, { rows: report.rows, duplicateRows: report.duplicateRows,
    reuseRows: report.reuseRows, notes: report.notes })
  runPythonJson(XLSX, ['asset-health', '--source', payloadFile, '--target', target])
  write(path.join(dir, 'asset-status.json'), store)
  if (graph) write(path.join(dir, 'asset-graph.json'), graph)
  write(path.join(dir, 'reuse-suggestions.json'), { schemaVersion: 1, suggestions })
  fs.writeFileSync(path.join(dir, 'asset-report.md'), renderAssetMarkdown(store, report))
  return { dir, workbook: target, status: path.join(dir, 'asset-status.json'),
    suggestions: path.join(dir, 'reuse-suggestions.json') }
}

function renderAssetMarkdown(store, report) {
  const lines = [
    `# 测试资产健康度：${store.versionId || '-'}`, '',
    `- 资产总数：${report.summary.assets}`,
    `- 状态分布：${Object.entries(report.summary.byStatus).map(([status, count]) => `${STATUS_LABELS[status] || status} ${count}`).join(' / ')}`,
    `- 真正重复：${report.summary.duplicates} 组；相似但不等价：${report.summary.nearDuplicates} 组`,
    `- 失效断言：${report.summary.staleAssertions} 条`, '',
    '| 资产 | 类型 | 状态 | 原因 |', '| --- | --- | --- | --- |'
  ]
  for (const row of report.rows.filter((item) => item.当前状态 !== '正常有效')) {
    lines.push(`| ${row.资产编号} | ${row.资产类型} | ${row.当前状态} | ${row.失效原因 || row.重复资产} |`)
  }
  return `${lines.join('\n')}\n`
}

/** 人工签署资产健康度：确认失效/确认有效都要理由；复用结论按需求聚合。 */
export function signAssetReview({ workbook, statusFile, suggestionsFile, root, at = new Date().toISOString() } = {}) {
  const dir = assetsRoot(root)
  const storePath = statusFile || path.join(dir, 'asset-status.json')
  const reusePath = suggestionsFile || path.join(dir, 'reuse-suggestions.json')
  if (!fs.existsSync(storePath)) throw new Error('资产状态不存在，请先运行 asset:report')
  const store = read(storePath)
  const table = workbook || path.join(dir, '测试资产健康度.xlsx')
  const parsed = runPythonJson(XLSX, ['read', '--source', table, '--target', 'asset'])
  const rows = parsed['测试资产健康度'] || []
  const problems = []
  const reviewOf = new Map()
  for (const row of rows) {
    const id = String(row.资产编号 || '').trim()
    if (!id) continue
    const decision = String(row.人工审核结论 || '').trim()
    const opinion = String(row.审核意见 || '').trim()
    if (!decision) { problems.push(`资产 ${id} 未填写人工审核结论`); continue }
    if (!['确认失效', '确认有效', '接受复用', '拒绝复用', '待确认'].includes(decision)) {
      problems.push(`资产 ${id} 的审核结论「${decision}」不合法`); continue
    }
    if (['确认失效', '确认有效', '待确认'].includes(decision) && !opinion) {
      problems.push(`资产 ${id} 的「${decision}」必须写审核意见`); continue
    }
    reviewOf.set(id, { decision, opinion })
  }
  if (problems.length) throw new Error(`资产审核未通过：\n${problems.join('\n')}`)
  for (const asset of Object.values(store.assets)) {
    const review = reviewOf.get(asset.id)
    if (!review) continue
    asset.review = { ...review, at }
    if (review.decision === '确认失效') {
      setStatus(store, { key: asset.key, type: asset.type, status: 'OBSOLETE',
        reason: `人工确认失效：${review.opinion}`, at, actor: 'reviewer' })
    } else if (review.decision === '确认有效') {
      setStatus(store, { key: asset.key, type: asset.type, status: 'ACTIVE',
        reason: `人工确认有效：${review.opinion}`, at, actor: 'reviewer' })
    } else if (review.decision === '待确认') {
      setStatus(store, { key: asset.key, type: asset.type, status: 'NEEDS_REVIEW',
        reason: `人工待确认：${review.opinion}`, at, actor: 'reviewer' })
    }
  }
  // 复用建议：同一需求下所有资产必须给出一致结论，否则按未确认处理。
  const reuseRows = parsed['复用建议'] || []
  const suggestionsFileValue = fs.existsSync(reusePath) ? read(reusePath) : { suggestions: [] }
  const byRequirement = new Map()
  for (const row of reuseRows) {
    const requirement = String(row.新需求 || '').trim()
    const assetId = String(row.可复用资产 || '').trim()
    const decision = String(row.人工审核结论 || '').trim()
    if (!requirement || !assetId) continue
    if (!byRequirement.has(requirement)) byRequirement.set(requirement, { decisions: new Set(), opinion: '' })
    const bucket = byRequirement.get(requirement)
    if (decision) bucket.decisions.add(decision)
    if (row.审核意见) bucket.opinion = String(row.审核意见).trim()
  }
  const updated = suggestionsFileValue.suggestions.map((suggestion) => {
    const bucket = byRequirement.get(suggestion.newRequirementId)
    if (!bucket || !bucket.decisions.size) return suggestion
    if (bucket.decisions.size > 1) {
      problems.push(`需求 ${suggestion.newRequirementId} 的复用结论不一致：${[...bucket.decisions].join('、')}`)
      return suggestion
    }
    const decision = [...bucket.decisions][0]
    if (!['接受复用', '拒绝复用'].includes(decision)) return suggestion
    if (decision === '拒绝复用' && !bucket.opinion) {
      problems.push(`需求 ${suggestion.newRequirementId} 拒绝复用未写原因`)
      return suggestion
    }
    return decideReuse(suggestion, { decision, opinion: bucket.opinion, at })
  })
  if (problems.length) throw new Error(`资产审核未通过：\n${problems.join('\n')}`)
  store.reuseDecisions = updated.map((item) => ({ requirementId: item.newRequirementId,
    decision: item.decision || '', opinion: item.opinion || '', at: item.at || '', versions: item.versions || [] }))
  store.generatedAt = at
  store.reviewedAt = at
  write(storePath, store)
  write(reusePath, { schemaVersion: 1, suggestions: updated })
  write(path.join(dir, 'asset-decisions.json'), {
    at,
    pending: Object.values(store.assets).filter((asset) => !asset.review).length,
    decisions: Object.values(store.assets).filter((asset) => asset.review)
      .map((asset) => ({ assetId: asset.id, type: asset.type, ...asset.review })),
    reuse: store.reuseDecisions
  })
  return { pending: Object.values(store.assets).filter((asset) => !asset.review).length,
    approvedReuse: updated.filter((item) => item.approval === 'approved').length,
    rejectedReuse: updated.filter((item) => item.approval === 'rejected').length }
}

export { assetKeyOf }
