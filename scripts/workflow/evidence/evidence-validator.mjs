/**
 * 多模态证据的字段校验。
 *
 * 这一层只做一件事：**证明证据里写的内容真的来自那张图**。
 * 上一版把 `imageAnalyzed=true` 当成「视觉理解已完成」，于是一条规则可以
 * 依赖一张从未被读过的图片，还被标成 confirmed。现在：
 *
 *   1. 只有 `status=analyzed` 才允许带内容，且必须带 provider / model / promptVersion / confidence；
 *   2. 每个元素（字段、按钮、提示）都必须能在 OCR 文本或视觉描述里找到出处，
 *      找不到就是「模型凭空补全」，直接拒绝；
 *   3. `status=unresolved` 必须**没有**内容：不允许一边说无法解析、一边编出字段；
 *   4. 关系（流程图分支、多图关联）必须引用真实存在的元素。
 *
 * 全部为纯函数：入参是磁盘 JSON，不读文件、不调模型，便于 CI 用夹具跑。
 */
import { createHash } from 'node:crypto'

export const EVIDENCE_TYPES = Object.freeze(['image', 'table', 'pdf-page', 'flowchart', 'prototype'])
export const EVIDENCE_STATUS = Object.freeze(['analyzed', 'unresolved'])
export const ELEMENT_KINDS = Object.freeze(['field', 'button', 'text', 'option', 'column', 'row', 'node', 'branch', 'anchor'])

const text = (value) => String(value ?? '').trim()
const squeeze = (value) => text(value).replace(/[\s\u3000]+/g, '')

/** 证据内容的指纹：证据被重新解析后必须产生新版本，不能悄悄覆盖已批准的旧依据。 */
export function evidenceContentHash(item) {
  return createHash('sha256').update(JSON.stringify({
    blockId: text(item?.blockId), type: text(item?.type), ocrText: item?.ocrText || [],
    visualDescription: text(item?.visualDescription), elements: item?.elements || [],
    relationships: item?.relationships || [], status: text(item?.status)
  })).digest('hex')
}

/** 一条证据是否「真的解析过」：状态是 analyzed，且有可核对的内容。 */
export function hasExtractedContent(item) {
  if (text(item?.status) !== 'analyzed') return false
  const ocr = (Array.isArray(item.ocrText) ? item.ocrText : []).map(squeeze).filter(Boolean)
  const elements = Array.isArray(item.elements) ? item.elements : []
  return ocr.length > 0 || Boolean(squeeze(item.visualDescription)) || elements.length > 0
}

/**
 * 校验一份 evidence.json。返回问题列表；空数组表示可以入库。
 * 任何一条问题都意味着这份证据不能作为「规则已确认」的依据。
 */
export function validateEvidenceDocument(doc, { document = {}, imageHashes = {} } = {}) {
  const problems = []
  const items = Array.isArray(doc?.items) ? doc.items : []
  if (doc?.schemaVersion !== 1) problems.push(`evidence.json schemaVersion 必须为 1（收到 ${JSON.stringify(doc?.schemaVersion ?? null)}）`)
  if (!items.length) problems.push('evidence.json 没有任何证据条目')
  const blockIds = new Set((document.blocks || []).map((block) => text(block.id)))
  const seen = new Set()
  for (const item of items) {
    const id = text(item?.evidenceId)
    const at = id || '(空证据编号)'
    if (!/^EVIDENCE-\d{3,}$/.test(id)) problems.push(`${at}：证据编号不合法`)
    if (seen.has(id)) problems.push(`${at}：证据编号重复`)
    seen.add(id)
    if (!text(item?.blockId)) problems.push(`${at}：缺少 blockId，无法回到原文块`)
    else if (blockIds.size && !blockIds.has(text(item.blockId))) problems.push(`${at}：引用了不存在的原文块 ${item.blockId}`)
    if (!EVIDENCE_TYPES.includes(text(item?.type))) problems.push(`${at}：类型 ${item?.type} 不在允许范围（${EVIDENCE_TYPES.join('、')}）`)
    if (!EVIDENCE_STATUS.includes(text(item?.status))) problems.push(`${at}：状态 ${item?.status} 不合法（analyzed / unresolved）`)
    const status = text(item?.status)
    if (status === 'analyzed') {
      // 这四个字段合起来才构成「可复核」：谁解析的、用什么模型、哪版提示词、多确定。
      for (const field of ['provider', 'model', 'promptVersion']) {
        if (!text(item?.[field])) problems.push(`${at}：已解析证据缺少 ${field}`)
      }
      if (typeof item?.confidence !== 'number' || item.confidence < 0 || item.confidence > 1) {
        problems.push(`${at}：confidence 必须是 0~1 的数字（收到 ${JSON.stringify(item?.confidence ?? null)}）`)
      }
      if (!hasExtractedContent(item)) problems.push(`${at}：标记已解析，但没有任何 OCR 文本 / 视觉描述 / 元素（不能只标 analyzed）`)
      const corpus = `${squeeze((item.ocrText || []).join(''))}${squeeze(item.visualDescription)}`
      const elementIds = new Set()
      for (const element of Array.isArray(item.elements) ? item.elements : []) {
        const elementId = text(element?.id)
        if (!elementId) { problems.push(`${at}：存在没有编号的元素`); continue }
        if (elementIds.has(elementId)) problems.push(`${at}：元素编号 ${elementId} 重复`)
        elementIds.add(elementId)
        if (!ELEMENT_KINDS.includes(text(element?.kind))) problems.push(`${at}/${elementId}：元素类型 ${element?.kind} 不合法`)
        const label = squeeze(element?.text)
        if (!label) { problems.push(`${at}/${elementId}：元素没有文字内容`); continue }
        // 防凭空补全：元素文字必须能在证据内容里找到（OCR 或视觉描述）。
        if (corpus && !corpus.includes(label)) problems.push(`${at}/${elementId}：元素「${text(element.text)}」在 OCR / 视觉描述中找不到出处，疑似模型补全`)
      }
      for (const relation of Array.isArray(item.relationships) ? item.relationships : []) {
        const from = text(relation?.from)
        const to = text(relation?.to)
        if (!elementIds.has(from) || !elementIds.has(to)) problems.push(`${at}：关系 ${from || '(空)'} → ${to || '(空)'} 引用了不存在的元素`)
        if (!text(relation?.kind)) problems.push(`${at}：关系 ${from} → ${to} 缺少类型`)
      }
    } else if (status === 'unresolved') {
      // 无法解析就必须「空手而归」：带内容说明模型在猜。
      if ((item.ocrText || []).length || squeeze(item.visualDescription) || (item.elements || []).length) {
        problems.push(`${at}：标记 unresolved 却带有解析内容，无法判断哪些是真实识别结果`)
      }
      if (!text(item?.reason)) problems.push(`${at}：unresolved 必须写明原因（缺图 / 低清晰度 / 模型无法确认）`)
    }
    const sourceHash = text(item?.sourceHash)
    if (sourceHash && !/^[a-f0-9]{64}$/.test(sourceHash)) problems.push(`${at}：sourceHash 必须是 sha256（64 位十六进制）`)
    if (item?.relationId && imageHashes[text(item.relationId)] && sourceHash && imageHashes[text(item.relationId)] !== sourceHash) {
      problems.push(`${at}：sourceHash 与原始图片哈希不一致，证据可能对应到了另一张图`)
    }
  }
  return problems
}

/** 规则引用的证据必须真实存在，且证据所属原文块要与规则出处一致。 */
export function validateEvidenceRefs(rules = [], evidence = null) {
  const items = new Map(((evidence?.items) || []).map((item) => [text(item.evidenceId), item]))
  const problems = []
  for (const rule of rules) {
    const refs = Array.isArray(rule?.evidenceRefs) ? rule.evidenceRefs : []
    for (const ref of refs) {
      const id = text(ref?.evidenceId)
      const at = `规则 ${text(rule.id) || '(空编号)'}`
      if (!id) { problems.push(`${at}：evidenceRefs 有条目缺少 evidenceId`); continue }
      const item = items.get(id)
      if (!item) { problems.push(`${at}：引用了不存在的证据 ${id}`); continue }
      if (!text(ref?.claim)) problems.push(`${at}：证据 ${id} 没有写 claim（图片中哪一点支持这条规则）`)
      if (text(item.blockId) && text(rule.sourceBlock) && text(item.blockId) !== text(rule.sourceBlock)) {
        problems.push(`${at}：证据 ${id} 属于原文块 ${item.blockId}，与规则出处 ${rule.sourceBlock} 不一致`)
      }
      // 证据没解析却拿来支撑「已确认」：这里只记问题，状态由规则校验统一拒绝。
      if (text(item.status) !== 'analyzed' && text(rule.status) === 'confirmed') {
        problems.push(`${at}：依赖未解析证据 ${id} 却标 confirmed`)
      }
    }
  }
  return problems
}
