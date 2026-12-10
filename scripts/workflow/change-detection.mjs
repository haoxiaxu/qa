/**
 * 需求差异引擎（PR 5A / A2）。
 *
 * 判定顺序是刻意的：先确定性匹配（编号 → 内容 → 章节内相似度），再判变化类型，
 * 最后才让可选的语义辅助抬高风险。模型永远不能把一条变化降级成「无影响」：
 *   - 否定词、阈值、条件词、引号字段发生变化 → 实质变化（可解释、可复核）；
 *   - 只有标点/空白/全角差异 → 纯格式变化，不算业务变化；
 *   - 其余改写 → businessChange=unknown，必须人工确认，不能自动当成没变。
 *
 * 合并/拆分是派生类型：一条新需求覆盖两条旧需求记为 MERGED，反之 SPLIT。
 * 它们不会替换 ADDED/DELETED，而是把那一对记录合并成一条，避免审核表出现
 * 「删两条、加一条」这种正确但看不懂的结论。
 */
import { createHash } from 'node:crypto'
import {
  stripFormat, stripWhitespaceOnly, similarity, coverage, businessSignalDiff,
  numberDiff, quotedDiff, diffSet, textSpanDiff
} from './change-text.mjs'
import { blocksOfRequirement } from './requirement-versions.mjs'

export const CHANGE_TYPES = Object.freeze([
  'ADDED', 'DELETED', 'MODIFIED', 'MOVED', 'RENAMED', 'REORDERED', 'EVIDENCE_CHANGED',
  'UNCHANGED', 'MERGED', 'SPLIT'
])

/** 只有这些类型需要进入「需求变更影响分析」工作表。 */
export const REPORTABLE_TYPES = Object.freeze(['ADDED', 'DELETED', 'MODIFIED', 'MOVED', 'RENAMED',
  'REORDERED', 'EVIDENCE_CHANGED', 'MERGED', 'SPLIT'])

const TYPE_LABELS = Object.freeze({
  ADDED: '新增需求', DELETED: '删除需求', MODIFIED: '需求内容变化', MOVED: '需求位置变化',
  RENAMED: '标题或编号变化', REORDERED: '仅顺序变化', EVIDENCE_CHANGED: '图片/表格等证据变化',
  UNCHANGED: '无实质变化', MERGED: '两条需求合并', SPLIT: '一条需求拆分'
})
export const typeLabel = (type) => TYPE_LABELS[type] || type

const REQUIREMENT_ORDER = (requirements) => new Map((requirements || []).map((req, index) => [req.id, index]))
const same = (a, b) => stripFormat(a) === stripFormat(b)

/** 变化记录的统一构造：所有字段都是可回读的事实，不放「模型觉得」。 */
function changeOf({ type, before = null, after = null, businessChange, changeLevel, confidence, basis,
  requiresHumanReview = true, matchedBy = '', extra = {} }) {
  const requirementId = before?.id || ''
  const newRequirementId = after?.id || ''
  const anchor = requirementId || newRequirementId || `BLOCK-${before?.blockId || after?.blockId || 'NONE'}`
  const changeId = `CHG-${anchor}->${newRequirementId || requirementId || 'NONE'}-${type}`
  return {
    changeId, type, typeLabel: typeLabel(type),
    requirementId, newRequirementId,
    oldText: before?.text || '', newText: after?.text || '',
    blockId: before?.blockId || '', newBlockId: after?.blockId || '',
    oldSection: before?.section || '', newSection: after?.section || '',
    oldModule: before?.module || '', newModule: after?.module || '',
    requirementPriority: after?.priority || before?.priority || '',
    businessChange, changeLevel, confidence, basis, requiresHumanReview, matchedBy,
    oldContentHash: before?.contentHash || '', newContentHash: after?.contentHash || '',
    evidenceChanges: [], review: { decision: '', opinion: '' },
    ...extra
  }
}

/** 文本改写的确定性判定：返回业务结论、置信度与依据。 */
function classifyRewrite(before, after) {
  const basis = []
  const signalChanges = businessSignalDiff(before, after)
  const numbers = numberDiff(before, after)
  const quoted = quotedDiff(before, after)
  const score = similarity(before, after)
  for (const change of signalChanges) {
    basis.push(`${change.label}信号变化：删除 ${change.removed.length ? `「${change.removed.join('、')}」` : '（无）'}，新增 ${change.added.length ? `「${change.added.join('、')}」` : '（无）'}`)
  }
  if (numbers) basis.push(`数值变化：删除 ${numbers.removed.length ? `「${numbers.removed.join('、')}」` : '（无）'}，新增 ${numbers.added.length ? `「${numbers.added.join('、')}」` : '（无）'}`)
  if (quoted) basis.push(`引号字段变化：删除 ${quoted.removed.length ? `「${quoted.removed.join('、')}」` : '（无）'}，新增 ${quoted.added.length ? `「${quoted.added.join('、')}」` : '（无）'}`)
  if (signalChanges.length || numbers || quoted) {
    return { businessChange: 'yes', changeLevel: 'business', confidence: 0.9, basis, score }
  }
  basis.push(`未命中否定/阈值/条件/字段等业务信号，字符相似度 ${score.toFixed(2)}`)
  if (score >= 0.55) {
    return {
      businessChange: 'unknown', changeLevel: 'wording',
      confidence: Number((0.55 + score * 0.3).toFixed(2)), basis, score
    }
  }
  return {
    businessChange: 'unknown', changeLevel: 'unknown', confidence: 0.5,
    basis: [...basis, '相似度低于 0.55，无法用确定性规则判断语义是否等价'], score
  }
}

/** 主匹配：同编号 → 同内容 → 同章节高相似度。任何一步都保留匹配依据。 */
function matchRequirements(before, after) {
  const oldById = new Map(before.map((req) => [req.id, req]))
  const newById = new Map(after.map((req) => [req.id, req]))
  const pairs = [], usedOld = new Set(), usedNew = new Set()
  for (const [id, oldReq] of oldById) {
    const newReq = newById.get(id)
    if (!newReq) continue
    pairs.push({ old: oldReq, new: newReq, matchedBy: 'id' })
    usedOld.add(id); usedNew.add(id)
  }
  // 编号变了但内容一字不差：先按内容配对，才能把它判成「改名」而不是「删一条加一条」。
  const byContent = new Map()
  for (const oldReq of before) {
    if (usedOld.has(oldReq.id)) continue
    const key = oldReq.contentHash || stripFormat(oldReq.text)
    if (!byContent.has(key)) byContent.set(key, [])
    byContent.get(key).push(oldReq)
  }
  for (const newReq of after) {
    if (usedNew.has(newReq.id)) continue
    const key = newReq.contentHash || stripFormat(newReq.text)
    const candidates = (byContent.get(key) || []).filter((oldReq) => !usedOld.has(oldReq.id))
    if (!candidates.length) continue
    const oldReq = candidates[0]
    pairs.push({ old: oldReq, new: newReq, matchedBy: 'content' })
    usedOld.add(oldReq.id); usedNew.add(newReq.id)
  }
  // 同章节内的高相似度改写：改写通常会换编号，只能靠内容定位。
  for (const newReq of after) {
    if (usedNew.has(newReq.id)) continue
    let best = null
    for (const oldReq of before) {
      if (usedOld.has(oldReq.id)) continue
      if (String(oldReq.section) !== String(newReq.section)) continue
      const score = similarity(oldReq.text, newReq.text)
      if (score < 0.55) continue
      if (!best || score > best.score) best = { old: oldReq, score }
    }
    if (best) {
      pairs.push({ old: best.old, new: newReq, matchedBy: 'similarity' })
      usedOld.add(best.old.id); usedNew.add(newReq.id)
    }
  }
  return {
    pairs,
    deleted: before.filter((req) => !usedOld.has(req.id)),
    added: after.filter((req) => !usedNew.has(req.id))
  }
}

/** 合并识别：一条新需求同时覆盖一对旧需求。 */
function detectMerges(pairs, deleted) {
  const merged = []
  for (const pair of pairs) {
    if (!['id', 'similarity'].includes(pair.matchedBy) || String(pair.old.text).length < 12) continue
    const partner = deleted.find((oldReq) => !merged.includes(oldReq)
      && String(oldReq.section) === String(pair.new.section)
      && coverage(oldReq.text, pair.new.text) >= 0.8
      && coverage(pair.old.text, pair.new.text) >= 0.6
      && similarity(oldReq.text, pair.new.text) >= 0.3)
    if (partner) merged.push({ pair, partner, consumed: partner })
  }
  return merged
}

/** 拆分识别：一条旧需求被一条已配对的新需求 + 一条新增需求共同覆盖。 */
function detectSplits(pairs, added) {
  const splits = []
  for (const pair of pairs) {
    if (!['id', 'similarity'].includes(pair.matchedBy) || String(pair.old.text).length < 12) continue
    const partner = added.find((newReq) => !splits.some((item) => item.partner === newReq)
      && String(newReq.section) === String(pair.old.section)
      && coverage(newReq.text, pair.old.text) >= 0.45
      && coverage(pair.old.text, `${pair.new.text}${newReq.text}`) >= 0.85)
    if (partner) splits.push({ pair, partner })
  }
  return splits
}

/**
 * 位置关系：章节变了是 MOVED，仅相对顺序变了是 REORDERED。
 * 顺序必须按「两版都存在且已匹配的需求」排名，不能用文档绝对下标——
 * 否则在中间删一条需求，会把后面所有需求都误判成顺序变化。
 */
function positionChange(oldReq, newReq, beforeRank, afterRank) {
  if (String(oldReq.section) !== String(newReq.section)) return 'MOVED'
  const oldIndex = beforeRank.get(oldReq.id), newIndex = afterRank.get(newReq.id)
  if (typeof oldIndex === 'number' && typeof newIndex === 'number' && oldIndex !== newIndex) return 'REORDERED'
  return ''
}

/** 证据变化：按 blockId + 证据绑定键匹配，编号后移不算变化。 */
function evidenceDiff(beforeEvidence = [], afterEvidence = []) {
  const keyOf = (item) => `${item.blockId}|${item.relationId || item.sourceFile || item.type}`
  const oldMap = new Map((beforeEvidence || []).map((item) => [keyOf(item), item]))
  const newMap = new Map((afterEvidence || []).map((item) => [keyOf(item), item]))
  const changes = []
  for (const [key, oldItem] of oldMap) {
    const newItem = newMap.get(key)
    if (!newItem) {
      changes.push({ key, change: 'removed', oldEvidenceId: oldItem.evidenceId, newEvidenceId: '',
        blockId: oldItem.blockId, newBlockId: '', oldStatus: oldItem.status, newStatus: '',
        oldContentHash: oldItem.contentHash || '', newContentHash: '' })
      continue
    }
    const contentChanged = (oldItem.contentHash || '') !== (newItem.contentHash || '')
    const statusChanged = String(oldItem.status) !== String(newItem.status)
    if (contentChanged || statusChanged) {
      changes.push({ key, change: 'modified', oldEvidenceId: oldItem.evidenceId, newEvidenceId: newItem.evidenceId,
        blockId: oldItem.blockId, newBlockId: newItem.blockId, oldStatus: oldItem.status, newStatus: newItem.status,
        oldContentHash: oldItem.contentHash || '', newContentHash: newItem.contentHash || '' })
    }
  }
  for (const [key, newItem] of newMap) {
    if (oldMap.has(key)) continue
    changes.push({ key, change: 'added', oldEvidenceId: '', newEvidenceId: newItem.evidenceId,
      blockId: '', newBlockId: newItem.blockId, oldStatus: '', newStatus: newItem.status,
      oldContentHash: '', newContentHash: newItem.contentHash || '' })
  }
  return changes
}

function evidenceOwnerMap(index) {
  const map = new Map()
  for (const requirement of index.requirements || []) {
    for (const blockId of blocksOfRequirement(requirement)) {
      if (!map.has(blockId)) map.set(blockId, [])
      map.get(blockId).push(requirement.id)
    }
  }
  return map
}

/**
 * 生成 change-manifest.json。
 *
 * @param {object} options
 * @param {object} options.from  readVersion() 的旧版本
 * @param {object} options.to    新版本
 * @param {Function} [options.assist] 语义辅助（同步）：{ businessChange, confidence, rationale }
 *        只允许把 unknown 抬成 yes，不能把 yes/unknown 判成 no；且仍保留人工确认标记。
 */
export function detectChanges({ from, to, assist = null, generatedAt = new Date().toISOString() } = {}) {
  if (!from?.manifest || !to?.manifest) throw new Error('需求差异需要两个已存在的版本快照')
  if (from.manifest.versionId === to.manifest.versionId) throw new Error('同一版本不能与自己比较')
  const before = from.index.requirements || []
  const after = to.index.requirements || []
  const { pairs, deleted, added } = matchRequirements(before, after)
  // 排名只统计两版都匹配上的需求：删除/新增不应把其他需求判成顺序变化。
  const matchedOld = new Set(pairs.map((pair) => pair.old.id))
  const matchedNew = new Set(pairs.map((pair) => pair.new.id))
  const beforeRank = new Map(before.filter((reqItem) => matchedOld.has(reqItem.id)).map((reqItem, index) => [reqItem.id, index]))
  const afterRank = new Map(after.filter((reqItem) => matchedNew.has(reqItem.id)).map((reqItem, index) => [reqItem.id, index]))
  const merges = detectMerges(pairs, deleted)
  const splits = detectSplits(pairs, added)
  const consumedOld = new Set(), consumedNew = new Set()
  const changes = []

  for (const pair of pairs) {
    const { old: oldReq, new: newReq } = pair
    const merge = merges.find((item) => item.pair === pair)
    const split = splits.find((item) => item.pair === pair)
    if (merge) {
      consumedOld.add(merge.partner.id)
      changes.push(changeOf({ type: 'MERGED', before: oldReq, after: newReq,
        businessChange: 'unknown', changeLevel: 'structure', confidence: 0.7,
        basis: [`新需求覆盖旧需求 ${merge.partner.id} 的 ${Math.round(coverage(merge.partner.text, newReq.text) * 100)}% 内容`,
          `旧需求 ${oldReq.id} 的内容保留 ${Math.round(coverage(oldReq.text, newReq.text) * 100)}%`],
        matchedBy: pair.matchedBy,
        extra: { mergedFrom: [oldReq.id, merge.partner.id], oldRequirementIds: [oldReq.id, merge.partner.id],
          consumedRequirementId: merge.partner.id,
          oldText: [oldReq.text, merge.partner.text].join('\n---\n') } }))
      continue
    }
    if (split) {
      consumedNew.add(split.partner.id)
      changes.push(changeOf({ type: 'SPLIT', before: oldReq, after: newReq,
        businessChange: 'unknown', changeLevel: 'structure', confidence: 0.7,
        basis: [`旧需求正文被 ${newReq.id} 与 ${split.partner.id} 共同覆盖`,
          `新增部分 ${split.partner.id} 覆盖旧需求 ${Math.round(coverage(split.partner.text, oldReq.text) * 100)}%`],
        matchedBy: pair.matchedBy,
        extra: { splitInto: [newReq.id, split.partner.id], newRequirementIds: [newReq.id, split.partner.id],
          consumedRequirementId: split.partner.id,
          newText: [newReq.text, split.partner.text].join('\n---\n') } }))
      continue
    }
    if (String(oldReq.id) !== String(newReq.id)) {
      // 编号变了：内容完全一致就不构成业务变化；内容也变了则按改写判定，同时记录改名事实。
      if (same(oldReq.text, newReq.text)) {
        changes.push(changeOf({ type: 'RENAMED', before: oldReq, after: newReq,
          businessChange: 'no', changeLevel: 'structure', confidence: 1,
          basis: ['需求编号变化，需求正文逐字一致（格式归一后）'], requiresHumanReview: false,
          matchedBy: pair.matchedBy, extra: { idChanged: true } }))
        continue
      }
      const verdict = classifyRewrite(oldReq.text, newReq.text)
      changes.push(changeOf({ type: 'MODIFIED', before: oldReq, after: newReq, ...verdict,
        matchedBy: pair.matchedBy, requiresHumanReview: true, extra: { idChanged: true, renamed: true } }))
      continue
    }
    if (same(oldReq.text, newReq.text)) {
      // 原文逐字一致：只有位置变化时才需要提示；格式差异单独标注，不算业务变化。
      const position = positionChange(oldReq, newReq, beforeRank, afterRank)
      if (position === 'MOVED') {
        changes.push(changeOf({ type: 'MOVED', before: oldReq, after: newReq,
          businessChange: 'no', changeLevel: 'structure', confidence: 1,
          basis: [`需求从 ${oldReq.section || '未分章'} 移到 ${newReq.section || '未分章'}，正文未变`],
          requiresHumanReview: false, matchedBy: pair.matchedBy, extra: { sectionMoved: true } }))
      } else if (position === 'REORDERED') {
        changes.push(changeOf({ type: 'REORDERED', before: oldReq, after: newReq,
          businessChange: 'no', changeLevel: 'structure', confidence: 1,
          basis: [`章节 ${newReq.section || '未分章'} 内的顺序变化，正文未变`],
          requiresHumanReview: false, matchedBy: pair.matchedBy }))
      } else if (oldReq.text !== newReq.text) {
        changes.push(changeOf({ type: 'UNCHANGED', before: oldReq, after: newReq,
          businessChange: 'no', changeLevel: 'format', confidence: 1,
          basis: ['仅空白/标点/全角差异，格式归一后正文一致，不构成业务变化'],
          requiresHumanReview: false, matchedBy: pair.matchedBy, extra: { formatOnly: true } }))
      } else {
        changes.push(changeOf({ type: 'UNCHANGED', before: oldReq, after: newReq,
          businessChange: 'no', changeLevel: 'none', confidence: 1, basis: ['正文未变化'],
          requiresHumanReview: false, matchedBy: pair.matchedBy }))
      }
      continue
    }
    const verdict = classifyRewrite(oldReq.text, newReq.text)
    const span = textSpanDiff(oldReq.text, newReq.text)
    changes.push(changeOf({ type: 'MODIFIED', before: oldReq, after: newReq, ...verdict,
      matchedBy: pair.matchedBy,
      extra: { textDiff: { removed: span.removed, added: span.added } } }))
  }

  for (const oldReq of deleted) {
    if (consumedOld.has(oldReq.id)) continue
    changes.push(changeOf({ type: 'DELETED', before: oldReq,
      businessChange: 'yes', changeLevel: 'business', confidence: 1,
      basis: ['旧需求在目标版本中不存在（编号与内容均未匹配到）'], requiresHumanReview: true }))
  }
  for (const newReq of added) {
    if (consumedNew.has(newReq.id)) continue
    changes.push(changeOf({ type: 'ADDED', after: newReq,
      businessChange: 'yes', changeLevel: 'business', confidence: 1,
      basis: ['目标版本出现旧版本不存在的新需求（编号与内容均未匹配到）'], requiresHumanReview: true }))
  }

  // 证据变化：先独立成表，再挂到所属需求；没有需求承接的证据变化也必须留下记录。
  // 注意：证据编号会因新增图片整体后移，所以这里按 blockId + 绑定键匹配，编号只作为结果记录。
  const evidenceChanges = evidenceDiff(from.evidence.items, to.evidence.items)
  const oldOwner = evidenceOwnerMap(from.index), newOwner = evidenceOwnerMap(to.index)
  const evidenceByRequirement = new Map()
  for (const item of evidenceChanges) {
    item.requirementIds = [...new Set([...(oldOwner.get(item.blockId) || []), ...(newOwner.get(item.newBlockId) || [])])]
    for (const requirementId of item.requirementIds) {
      if (!evidenceByRequirement.has(requirementId)) evidenceByRequirement.set(requirementId, [])
      evidenceByRequirement.get(requirementId).push(item)
    }
    if (!item.requirementIds.length) {
      changes.push(changeOf({ type: 'EVIDENCE_CHANGED', businessChange: 'unknown', changeLevel: 'evidence',
        confidence: 0.8,
        basis: [`证据 ${item.oldEvidenceId || item.newEvidenceId} 在 ${item.blockId || item.newBlockId} 发生变化，但没有可归属的需求块`],
        extra: { evidenceChanges: [item], unowned: true } }))
    }
  }
  // 需求本身没变、但证据变了：把它从「无变化」改成「证据变化」，保证能进入报告与影响图。
  for (const [requirementId, items] of evidenceByRequirement) {
    let change = changes.find((entry) => entry.requirementId === requirementId || entry.newRequirementId === requirementId)
    if (!change) {
      change = changeOf({ type: 'EVIDENCE_CHANGED',
        before: before.find((req) => req.id === requirementId), after: after.find((req) => req.id === requirementId),
        businessChange: 'unknown', changeLevel: 'evidence', confidence: 0.8,
        basis: ['需求正文未变，但所属原文块的证据发生变化，依赖该证据的规则必须复核'],
        requiresHumanReview: true })
      changes.push(change)
    } else if (change.type === 'UNCHANGED' || change.businessChange === 'no') {
      change.type = 'EVIDENCE_CHANGED'
      change.typeLabel = typeLabel('EVIDENCE_CHANGED')
      change.businessChange = 'unknown'
      change.changeLevel = 'evidence'
      change.requiresHumanReview = true
      change.confidence = 0.8
      change.basis = ['需求正文未变，但所属原文块的证据发生变化，依赖该证据的规则必须复核',
        `证据变化 ${items.length} 项`]
    } else {
      change.requiresHumanReview = true
      if (change.businessChange === 'no') change.businessChange = 'unknown'
    }
    change.evidenceChanges.push(...items)
  }
  // 清理：没有正文变化的 UNCHANGED 记录如果已被提升为证据变化，changeId 需要跟着类型走。
  for (const change of changes) {
    if (change.type === 'EVIDENCE_CHANGED' && !change.changeId.includes('EVIDENCE_CHANGED')) {
      change.changeId = `${change.changeId}-EVIDENCE_CHANGED`
    }
  }

  // 同一条需求可能同时有正文变化与证据变化：只保留一条记录，证据变化挂在它下面。
  const deduped = []
  const seen = new Map()
  for (const change of changes) {
    const key = `${change.requirementId}|${change.newRequirementId}|${change.type === 'EVIDENCE_CHANGED' ? 'EVIDENCE' : change.type}`
    if (!seen.has(key) || change.type === 'EVIDENCE_CHANGED') { seen.set(key, change); deduped.push(change) }
  }
  const absoluteAfterOrder = REQUIREMENT_ORDER(after)
  const ordered = deduped.sort((a, b) => {
    const ai = absoluteAfterOrder.get(a.newRequirementId || a.requirementId)
    const bi = absoluteAfterOrder.get(b.newRequirementId || b.requirementId)
    return (ai ?? Number.MAX_SAFE_INTEGER) - (bi ?? Number.MAX_SAFE_INTEGER)
      || String(a.requirementId).localeCompare(String(b.requirementId))
      || CHANGE_TYPES.indexOf(a.type) - CHANGE_TYPES.indexOf(b.type)
  })

  // 语义辅助只能抬风险，不能降风险；并且必须留下「待人工确认」。
  const assisted = []
  for (const change of ordered) {
    if (!assist || change.type !== 'MODIFIED' || change.businessChange === 'yes') continue
    let suggestion = null
    try { suggestion = assist({ change, oldText: change.oldText, newText: change.newText }) } catch { suggestion = null }
    if (!suggestion || !suggestion.businessChange) continue
    const rationale = String(suggestion.rationale || '').slice(0, 300)
    if (suggestion.businessChange === 'yes') {
      change.businessChange = 'yes'
      change.changeLevel = 'business'
      change.confidence = Math.max(change.confidence, Math.min(0.8, Number(suggestion.confidence) || 0.7))
      change.basis = [...change.basis, `语义辅助建议：可能构成业务变化${rationale ? `（${rationale}）` : ''}；仍需人工确认`]
    } else {
      change.basis = [...change.basis, `语义辅助认为可能是表达变化${rationale ? `（${rationale}）` : ''}；按规则不自动采纳，需人工确认`]
    }
    change.requiresHumanReview = true
    change.semanticAssist = { businessChange: suggestion.businessChange,
      confidence: Number(suggestion.confidence) || null, rationale }
    assisted.push(change.changeId)
  }

  const summary = summarizeChanges(ordered)
  return {
    schemaVersion: 1,
    changeId: changeIdOf(from.manifest.versionId, to.manifest.versionId),
    detectorVersion: 1,
    generatedAt,
    from: { versionId: from.manifest.versionId, version: from.manifest.version, contentHash: from.manifest.contentHash },
    to: { versionId: to.manifest.versionId, version: to.manifest.version, contentHash: to.manifest.contentHash },
    summary,
    changes: ordered,
    evidenceChanges,
    assistedChangeIds: assisted,
    // 明确写出「本次判定没有用到哪些能力」，避免报告被读成「AI 已确认」。
    policy: {
      substantiveRequiresEvidence: true,
      modelCanDowngrade: false,
      unknownTreatedAsNoImpact: false,
      formatOnlyIsBusinessChange: false
    }
  }
}

export function changeIdOf(fromVersionId, toVersionId) {
  const clean = (value) => String(value).replace(/[^A-Za-z0-9._-]+/g, '_')
  return `CHG-${clean(fromVersionId)}-${clean(toVersionId)}`
}

export function summarizeChanges(changes = []) {
  const byType = Object.fromEntries(CHANGE_TYPES.map((type) => [type, 0]))
  for (const change of changes) byType[change.type] = (byType[change.type] || 0) + 1
  const substantive = changes.filter((change) => change.businessChange === 'yes').length
  const pending = changes.filter((change) => change.requiresHumanReview).length
  return {
    total: changes.length,
    byType,
    reportable: changes.filter((change) => REPORTABLE_TYPES.includes(change.type)).length,
    substantive,
    formatOnly: changes.filter((change) => change.formatOnly).length,
    pendingReview: pending,
    unlinked: changes.filter((change) => change.unowned).length
  }
}

/** 审核结论回写：把「确认变化 / 不构成业务变化 / 待进一步确认」绑定到具体变化。 */
export function applyReviewDecisions(manifest, rows = []) {
  const decisions = new Map(rows.map((row) => [String(row.changeId || row['变更编号'] || '').trim(), row]))
  const problems = []
  for (const change of manifest.changes) {
    const row = decisions.get(change.changeId)
    if (!row) continue
    const decision = String(row.decision || row['人工审核结论'] || '').trim()
    if (!['确认变化', '不构成业务变化', '待进一步确认'].includes(decision)) {
      problems.push(`${change.changeId} 的审核结论「${decision || '空'}」不合法`)
      continue
    }
    change.review = { decision, opinion: String(row.opinion || row['审核意见'] || '').trim(), at: row.at || '' }
  }
  if (problems.length) throw new Error(problems.join('\n'))
  return manifest
}

/** 影响分析指标（PR 5A / A5）。缺测一律返回 null 并写明原因，不用 0 冒充。 */
export function changeMetrics({ manifest, graph = null, groundTruth = null, traceCompleteness = null } = {}) {
  if (!manifest) throw new Error('changeMetrics 需要 change-manifest.json')
  const changes = manifest.changes || []
  const reviewed = changes.filter((change) => change.review?.decision)
  const metric = (id, label, formula, numerator, denominator, missing = '') => ({
    id, label, formula, numerator, denominator,
    value: denominator ? Number((numerator / denominator).toFixed(4)) : null,
    missing: denominator ? '' : (missing || '分母为 0 或缺测')
  })
  const truth = Array.isArray(groundTruth) ? groundTruth : null
  const truthBusiness = truth ? truth.filter((item) => item.businessChange === 'yes') : null
  const detectedBusiness = changes.filter((change) => change.businessChange === 'yes')
  const truthKeys = truth ? new Set(truth.map((item) => `${item.requirementId}|${item.type || 'any'}`)) : null
  const detectedKeys = new Set(changes.filter((change) => change.type !== 'UNCHANGED')
    .map((change) => `${change.requirementId || change.newRequirementId}|${change.type}`))
  const missed = truthKeys ? [...truthKeys].filter((key) => !detectedKeys.has(key)) : []
  const confirmedAffected = new Set(reviewed.filter((change) => change.review.decision === '确认变化')
    .flatMap((change) => change.affectedRuleIds || []))
  const allAffected = new Set(changes.flatMap((change) => change.affectedRuleIds || []))
  const affectedCases = changes.flatMap((change) => change.affectedCaseIds || [])
  const reviewedAffectedCases = new Set(changes.filter((change) => change.review?.decision === '确认变化')
    .flatMap((change) => change.affectedCaseIds || []))
  return [
    metric('requirementChangeDetectionRate', '需求变化检出率',
      '被检出的变化数 / 人工标注的真实变化数',
      truth ? truth.filter((item) => detectedKeys.has(`${item.requirementId}|${item.type || 'any'}`)).length : 0,
      truth ? truth.length : 0, '缺少人工标注的真实变化集（groundTruth）'),
    metric('falseChangeRate', '误报变化率',
      '被人工判为「不构成业务变化」的实质变化数 / 已审核变化数',
      reviewed.filter((change) => change.review.decision === '不构成业务变化'
        && change.businessChange !== 'no').length,
      reviewed.length, '尚无人工审核结论'),
    metric('missedChangeRate', '漏报变化率',
      '人工标注中未被检出的变化数 / 人工标注变化数',
      truth ? missed.length : 0, truth ? truth.length : 0, '缺少人工标注的真实变化集（groundTruth）'),
    metric('impactTraceCompleteness', '影响追溯完整率',
      '能连到「规则→场景→用例→断言」的实质变化数 / 实质变化数',
      traceCompleteness?.complete ?? 0, traceCompleteness?.total ?? 0,
      '缺少 impact-graph.json 或没有实质变化'),
    metric('affectedRulePrecision', '受影响规则准确率',
      '人工确认的受影响规则数 / 系统给出的受影响规则数',
      confirmedAffected.size, reviewed.length ? allAffected.size : 0, '缺少人工审核结论或影响图'),
    metric('affectedCaseRecall', '受影响用例召回率',
      '系统选中且人工确认受影响的用例数 / 人工确认受影响用例数',
      affectedCases.filter((id) => reviewedAffectedCases.has(id)).length, reviewedAffectedCases.size,
      '缺少人工确认的受影响用例集'),
    { id: 'unlinkedChangeCount', label: '未建立追溯的变化数', formula: '无来源/无影响对象的变化条数（越低越好）',
      numerator: changes.filter((change) => !change.affectedRuleIds?.length && change.type !== 'UNCHANGED').length,
      denominator: changes.length || 0,
      value: changes.filter((change) => !change.affectedRuleIds?.length && change.type !== 'UNCHANGED').length,
      missing: '' }
  ]
}

export { diffSet, similarity, coverage }
