/**
 * 证据提取编排：把「文档里有哪些非纯文本内容」变成一份可复核的 evidence.json。
 *
 * 三类来源分开处理，互不冒充：
 *   - 图片 / PDF 页面：必须真的被视觉模型读过（或明确 unresolved）；
 *   - 表格：直接读结构化单元格，不交给 OCR 猜列；
 *   - 正文提到图示却没有图：记 unresolved，指向「需要补截图」。
 *
 * 证据编号在提取阶段统一分配（EVIDENCE-001…），规则只引用编号，不再自己描述图片内容。
 * CI 用记录态解析结果（analyses 夹具）跑同一段代码，不调用真实模型。
 */
import { analyzeImage, imageHash, normalizeImageAnalysis } from './image-extractor.mjs'
import { extractTableEvidences } from './table-extractor.mjs'
import { extractPdfPageEvidence } from './pdf-extractor.mjs'

const text = (value) => String(value ?? '').trim()

/** 证据编号按 blockId + relationId 稳定排序，重跑同一份文档不会换号。 */
function orderedRefs(blocks = []) {
  const refs = []
  for (const block of blocks) {
    for (const ref of block.imageRefs || []) {
      refs.push({ block, ref, relationId: text(ref.relationId) || text(ref.name) })
    }
  }
  return refs.sort((a, b) => `${text(a.block.id)}|${a.relationId}`.localeCompare(`${text(b.block.id)}|${b.relationId}`))
}

/**
 * @param {object} options
 * @param {object} options.document     document.json（blocks / pdfPages）
 * @param {object} options.analyses     记录态解析结果：{ [relationId]: { json, confidence } }
 * @param {Function} [options.analyze]  真实视觉适配器（人工触发时注入）
 * @param {object} options.capability   detectImageCapability() 的结果
 * @param {object} options.imageFiles   { [relationId]: { buffer, path, name } }
 */
export async function buildEvidence({ document = {}, analyses = {}, analyze = null, capability = { supported: false, reason: '未配置视觉能力' },
  provider = '', model = '', promptVersion = '', documentHash = '', imageFiles = {}, pdfAnalyses = {} } = {}) {
  const blocks = document.blocks || []
  const items = []
  let seq = 0
  const nextId = () => `EVIDENCE-${String(++seq).padStart(3, '0')}`

  const refs = orderedRefs(blocks)
  const byBlock = new Map()
  // 同一张图常被多个原文块引用（1.8.1 文档 8 张图对应 61 条证据，最多的 rId11 被引用 10 次）。
  // 逐条调用等于把同一张图重复解析 7 倍以上：既烧网关额度，又让「额度耗尽」这类失败
  // 在日志里刷屏。按 relationId 缓存一次真实调用结果，再按块覆写 blockId / sourceFile。
  // 失败结果同样缓存——同一张图重试两次仍失败，换个块也不会突然成功。
  const liveCache = new Map()
  for (const { block, ref, relationId } of refs) {
    if (!byBlock.has(text(block.id))) byBlock.set(text(block.id), [])
    byBlock.get(text(block.id)).push(relationId)
    const file = imageFiles[relationId] || null
    const recorded = analyses[relationId] || null
    // 记录态解析结果优先，且不受当前供应商能力影响：它本来就产生于一次有视觉能力的运行。
    // 这样 CI 用夹具就能跑完整条证据链路，也不需要仓库里放密钥。
    let parsed = null
    const recordedContent = recorded ? normalizeImageAnalysis(recorded.json ?? recorded) : null
    if (recordedContent) {
      parsed = {
        type: 'image', relationId, sourceFile: text(ref.name), page: null, blockId: text(block.id),
        status: 'analyzed', ...recordedContent,
        confidence: typeof recorded.confidence === 'number' ? recorded.confidence : 0.9,
        provider: text(recorded.provider) || provider, model: text(recorded.model) || model,
        promptVersion: text(recorded.promptVersion) || promptVersion,
        ...((typeof recorded.confidence === 'number' && recorded.confidence < 0.6) ? { lowConfidence: true } : {})
      }
    } else {
      const cached = liveCache.get(relationId)
      if (cached) {
        parsed = { ...cached, blockId: text(block.id), sourceFile: text(ref.name) }
      } else {
        parsed = await analyzeImage({
          image: { relationId, name: ref.name, binding: ref.target, path: file?.path, data: file?.buffer, blockId: block.id },
          analyze: analyze ? async ({ image, attempt }) => analyze({ image, attempt, blockId: block.id }) : async () => null,
          capability, provider, model, promptVersion
        })
        liveCache.set(relationId, parsed)
      }
    }
    const sourceHash = file?.buffer ? imageHash(file.buffer) : ''
    items.push({
      evidenceId: nextId(), blockId: text(block.id), ...parsed,
      ...(sourceHash ? { sourceHash } : {}),
      origin: 'docx-image',
      // 记录每张图在 Word 里的关系 id：审批哈希失效时能定位到具体哪张图变了。
      binding: text(ref.target)
    })
  }

  for (const table of extractTableEvidences(blocks)) {
    items.push({ evidenceId: nextId(), blockId: table.blockId, ...table, origin: 'table' })
  }

  for (const block of blocks.filter((item) => item.unresolvedImageRef)) {
    items.push({
      evidenceId: nextId(), blockId: text(block.id), type: 'image', relationId: '', sourceFile: '', page: null,
      status: 'unresolved', reason: '正文提到图示但该块没有内嵌图片，需补充截图或明确规则',
      ocrText: [], visualDescription: '', elements: [], relationships: [], origin: 'missing-image'
    })
  }

  for (const page of document.pdfPages || []) {
    const key = `page-${page.page}`
    const parsed = extractPdfPageEvidence({ page: page.page, image: page, analysis: pdfAnalyses[key] || page.analysis || null,
      provider, model, promptVersion })
    items.push({ evidenceId: nextId(), blockId: text(page.blockId), ...parsed, origin: 'pdf' })
  }

  // 同一原文块的多张图：记录彼此关联，供「多图组合需求」这类规则引用。
  for (const item of items) {
    const siblings = byBlock.get(text(item.blockId)) || []
    if (siblings.length > 1) item.relatedEvidenceIds = []
  }
  const idByRelation = new Map(items.filter((item) => item.relationId).map((item) => [text(item.relationId), item.evidenceId]))
  for (const item of items) {
    const siblings = (byBlock.get(text(item.blockId)) || []).filter((relationId) => relationId !== item.relationId)
    const related = siblings.map((relationId) => idByRelation.get(relationId)).filter(Boolean)
    if (related.length) item.relatedEvidenceIds = related
  }

  return {
    schemaVersion: 1,
    documentHash,
    provider, model, promptVersion,
    capability: { supported: Boolean(capability.supported), reason: text(capability.reason) },
    items
  }
}

/** 证据索引：规则校验、审核表、指标都从这里取，避免各自扫一遍数组。 */
export function evidenceIndex(evidence) {
  return new Map(((evidence?.items) || []).map((item) => [text(item.evidenceId), item]))
}

/** 按原文块取证据：规则只知道自己来自哪个块，用这个函数把块 → 证据 → 内容接起来。 */
export function evidenceOfBlock(evidence, blockId) {
  return ((evidence?.items) || []).filter((item) => text(item.blockId) === text(blockId))
}
