/**
 * 图片解析适配层：先问「这个供应商到底支不支持图片输入」，再决定能不能解析。
 *
 * 为什么必须先探测能力：
 *   当前正式链路默认模型是 deepseek-flash（纯文本）。把图片塞给它，最常见的结局不是
 *   报错，而是**编一段听起来合理的描述**——于是 `imageAnalyzed=true`，规则升级成
 *   confirmed，审核表上一切正常。这个坑必须从接口层堵死：不支持就明确返回
 *   `unsupported`，让规则停在 toConfirm，而不是让模型猜。
 *
 * CI 不调用真实模型：`analyzeImage` 接受注入的 `analyze` 函数（夹具/记录态），
 * 真实供应商适配器只在人工触发时使用，密钥不落仓库。
 */
import { createHash } from 'node:crypto'

const text = (value) => String(value ?? '').trim()

/**
 * 已知具备图片输入的模型家族。只登记**确认支持 vision** 的，未登记一律按不支持处理：
 * 宁可少解析，也不能让文本模型假装看过图。
 */
const VISION_MODELS = [
  /gpt-4o/i, /gpt-4\.1/i, /gpt-4-turbo/i, /gpt-5/i,
  /qwen.*vl/i, /qwen2\.5-vl/i, /glm-4v/i, /glm-4\.5v/i,
  /claude-3/i, /claude-4/i, /gemini/i, /internvl/i, /llava/i,
  /deepseek-vl/i, /step-1v/i, /ernie.*vl/i, /doubao.*vision/i
]

/** 明确只支持文本的模型：用于给出更准确的拒绝原因，避免"未知即不支持"被误解成配置问题。 */
const TEXT_ONLY_MODELS = [/deepseek-chat/i, /deepseek-flash/i, /deepseek-reasoner/i, /deepseek-coder/i]

export function detectImageCapability({ provider = '', model = '', baseUrl = '', capabilities = null } = {}) {
  if (capabilities && typeof capabilities.imageInput === 'boolean') {
    return capabilities.imageInput
      ? { supported: true, reason: '', source: 'declared' }
      : { supported: false, reason: '供应商显式声明不支持图片输入', source: 'declared' }
  }
  const name = `${model} ${baseUrl}`
  if (!text(model)) return { supported: false, reason: '未配置模型，无法判断是否支持图片输入', source: 'unknown' }
  if (VISION_MODELS.some((pattern) => pattern.test(name))) return { supported: true, reason: '', source: 'known-vision' }
  if (TEXT_ONLY_MODELS.some((pattern) => pattern.test(name))) {
    return { supported: false, reason: `${provider || '当前供应商'} 的 ${model} 是纯文本模型，不支持图片输入；请配置视觉模型或改用记录态解析结果`, source: 'known-text' }
  }
  return { supported: false, reason: `未登记的模型 ${model}，无法确认是否支持图片输入（按不支持处理）`, source: 'unknown' }
}

/** 图片文件哈希：证据的 sourceHash 用它，重新导出/替换图片会让旧证据对不上。 */
export function imageHash(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

const EMPTY = Object.freeze({ ocrText: [], visualDescription: '', elements: [], relationships: [] })

export function normalizeImageAnalysis(raw) {
  if (!raw || typeof raw !== 'object') return null
  const ocrText = (Array.isArray(raw.ocrText) ? raw.ocrText : []).map((line) => text(line)).filter(Boolean)
  const elements = (Array.isArray(raw.elements) ? raw.elements : [])
    .map((element, index) => ({
      id: text(element?.id) || `EL-${String(index + 1).padStart(2, '0')}`,
      kind: text(element?.kind) || 'text',
      text: text(element?.text),
      source: text(element?.source) || 'ocr'
    }))
    .filter((element) => element.text)
  const relationships = (Array.isArray(raw.relationships) ? raw.relationships : [])
    .map((relation) => ({ from: text(relation?.from), to: text(relation?.to), kind: text(relation?.kind) }))
    .filter((relation) => relation.from && relation.to)
  const visualDescription = text(raw.visualDescription)
  if (!ocrText.length && !visualDescription && !elements.length) return null
  return { ocrText, visualDescription, elements, relationships }
}

/**
 * 解析一张图片。
 *
 * 约束：
 *   - 供应商不支持图片输入时**不发起调用**，直接返回 unresolved + 原因；
 *   - 重试次数有上限（默认 2 次），不允许无限重试烧预算；
 *   - 模型返回空内容不算解析成功：宁可 unresolved，也不能让下一条规则「有图可依」。
 *
 * @param {object} input
 * @param {(payload: object) => Promise<any>} input.analyze 注入的调用函数（真实适配器或夹具）
 */
export async function analyzeImage({ image, analyze, capability, provider = '', model = '', promptVersion = '',
  maxAttempts = 2, lowConfidence = 0.6 } = {}) {
  const base = { type: 'image', relationId: text(image?.relationId), sourceFile: text(image?.name || image?.sourceFile),
    page: image?.page ?? null, blockId: text(image?.blockId) }
  if (!capability?.supported) {
    return { ...base, status: 'unresolved', reason: capability?.reason || '供应商不支持图片输入', ...EMPTY }
  }
  if (!text(image?.path) && !image?.data) {
    return { ...base, status: 'unresolved', reason: '缺少图片文件，无法解析', ...EMPTY }
  }
  let lastReason = ''
  for (let attempt = 1; attempt <= Math.max(1, maxAttempts); attempt++) {
    try {
      const raw = await analyze({ image, attempt, provider, model, promptVersion })
      const normalized = normalizeImageAnalysis(raw?.json ?? raw)
      if (!normalized) { lastReason = '模型返回空内容（没有 OCR 文本、视觉描述或元素）'; continue }
      const confidence = typeof raw?.confidence === 'number' ? raw.confidence : 0.9
      return {
        ...base, status: 'analyzed', ...normalized,
        confidence, provider, model, promptVersion,
        ...(confidence < lowConfidence ? { lowConfidence: true } : {})
      }
    } catch (error) {
      lastReason = `解析失败：${error?.message || error}`
    }
  }
  // 重试用尽：明确退回 unresolved，并保留失败原因，供人工确认入口使用。
  return { ...base, status: 'unresolved', reason: lastReason || '解析失败（重试用尽）', ...EMPTY }
}

export const __testing = Object.freeze({ VISION_MODELS, TEXT_ONLY_MODELS })
