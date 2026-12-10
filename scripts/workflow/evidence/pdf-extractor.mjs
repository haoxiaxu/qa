/**
 * PDF 页面证据：PDF 没有 Word 的「原文块」，页码就是唯一稳定的出处。
 *
 * 一页截图 = 一条证据，必须带 page；同一页可能既要有 OCR 又要保留整页截图哈希，
 * 所以 page 与 sourceHash 都参与证据内容指纹。没有页码的 PDF 证据无法回到原文，
 * 直接判为 unresolved（需要人工补页码），不能拿去支撑规则。
 */

const text = (value) => String(value ?? '').trim()

export function extractPdfPageEvidence({ page, image, analysis = null, provider = '', model = '', promptVersion = '' } = {}) {
  const pageNumber = Number(page)
  if (!Number.isInteger(pageNumber) || pageNumber <= 0) {
    return { type: 'pdf-page', page: null, status: 'unresolved', reason: '缺少有效页码，无法定位 PDF 页面',
      blockId: '', ocrText: [], visualDescription: '', elements: [], relationships: [] }
  }
  if (!analysis) {
    return { type: 'pdf-page', page: pageNumber, status: 'unresolved', reason: 'PDF 页面未解析（缺少视觉解析结果）',
      relationId: text(image?.relationId), sourceFile: text(image?.name), blockId: '',
      ocrText: [], visualDescription: '', elements: [], relationships: [] }
  }
  const ocrText = (Array.isArray(analysis.ocrText) ? analysis.ocrText : []).map(text).filter(Boolean)
  const visualDescription = text(analysis.visualDescription)
  if (!ocrText.length && !visualDescription) {
    return { type: 'pdf-page', page: pageNumber, status: 'unresolved', reason: 'PDF 页面解析结果为空',
      relationId: text(image?.relationId), sourceFile: text(image?.name), blockId: '',
      ocrText: [], visualDescription: '', elements: [], relationships: [] }
  }
  return {
    type: 'pdf-page', page: pageNumber, relationId: text(image?.relationId), sourceFile: text(image?.name),
    blockId: '', ocrText, visualDescription,
    elements: (analysis.elements || []).map((element, index) => ({
      id: text(element?.id) || `P${pageNumber}-${index + 1}`,
      kind: text(element?.kind) || 'text',
      text: text(element?.text), source: 'ocr'
    })).filter((element) => element.text),
    relationships: analysis.relationships || [],
    status: 'analyzed', confidence: typeof analysis.confidence === 'number' ? analysis.confidence : 0.9,
    provider, model, promptVersion
  }
}
