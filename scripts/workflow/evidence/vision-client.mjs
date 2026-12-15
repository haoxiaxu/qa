/**
 * 实时 Vision 适配器（第四阶段遗留问题闭环）。
 *
 * PR 4B 建好了证据层与 `analyzeImage` 的注入接口，但 `directEvidenceExtraction` 从未传入
 * `analyze`：证据阶段只读 `image-analyses.json` 录制结果，没有录制结果时图片一律 unresolved，
 * 依赖图片的规则只能停在 toConfirm。本文件补上「真实视觉模型调用」这一条路径。
 *
 * 约束：
 *   - 默认**关闭**（QA_VISION_LIVE=1 才开启）；CI 与离线复现继续走录制态，不碰网络；
 *   - 供应商不支持图片输入时不发起调用，能力探测口径与 image-extractor 一致；
 *   - 失败/空返回/超时一律退化成 unresolved 并记录原因，不允许「看起来合理」的编造；
 *   - 审计文件只记调用元数据（callId / 模型 / 图片哈希 / 耗时 / 失败原因），
 *     绝不写入 API Key、Token、Cookie 或图片二进制。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { detectImageCapability, imageHash } from './image-extractor.mjs'
import { ELEMENT_KINDS } from './evidence-validator.mjs'

const text = (value) => String(value ?? '').trim()
// 提示词改了就要升版本：evidence.json 里每条解析结果都记 promptVersion，
// 录制态结果与当前提示词对不上时必须能看出来，不能混着用。
export const VISION_PROMPT_VERSION = 'vision@2'

/**
 * 元素类型清单直接取自校验器，不在提示词里另写一份。
 *
 * 之前提示词写的是 `button|text|field|table|image`，而 evidence-validator 的 ELEMENT_KINDS
 * 是 `field/button/text/option/column/row/node/branch/anchor`：模型照提示词输出 table、image，
 * 校验器一律判「元素类型不合法」。1.8.1 全量跑一次就攒出上百条这种伪问题，
 * 真实缺口反而被淹没。单一来源之后两边不可能再漂。
 */
const KIND_ENUM = ELEMENT_KINDS.join('|')

const VISION_PROMPT = `你是需求文档图片解析器。只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。
输出 {"ocrText":["图中逐行出现的文字"],"visualDescription":"图中控件与布局的客观描述","elements":[{"id":"EL-01","kind":"${KIND_ENUM}","text":"控件上的文字"}],"relationships":[{"from":"EL-01","to":"EL-02","kind":"触发|包含|顺序"}]}
硬约束：
1. 只描述图片中确实可见的内容；看不清就不要写，禁止补全、猜测或根据文件名推断。
2. 图中没有任何文字与控件时输出 {"ocrText":[],"visualDescription":"","elements":[],"relationships":[]}。
3. 文字必须逐字抄录，不要改写、纠错或翻译。
4. kind 只能取以下值之一：${KIND_ENUM}。图里的表格请按 column / row 拆，不要输出 table；图片本身不是元素，不要输出 image。
5. relationships 的 from 和 to 必须是 elements 里已经出现过的 id；没有把握就不要写这条关系，禁止引用不存在的元素。
6. elements 里每个 id 只能出现一次；每个元素必须有非空 text。`

/** 实时视觉配置：与纯文本阶段的模型目录解耦，视觉模型不一定登记在 deepseek-models.json 里。 */
export function visionSettings(env = process.env) {
  const rawBase = text(env.QA_VISION_BASE_URL || env.QA_AI_BASE_URL || env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com')
  const baseUrl = new URL(rawBase)
  if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error('QA_VISION_BASE_URL / DEEPSEEK_BASE_URL 不能包含凭据或查询参数')
  }
  baseUrl.pathname = baseUrl.pathname.replace(/\/(?:chat\/completions|responses)\/?$/, '').replace(/\/$/, '')
  const model = text(env.QA_VISION_MODEL || '')
  const apiKey = text(env.QA_VISION_API_KEY || env.QA_AI_API_KEY || env.DEEPSEEK_API_KEY || '')
  const timeoutMs = Number(env.QA_VISION_TIMEOUT_MS || 90000)
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000) throw new Error('QA_VISION_TIMEOUT_MS 必须为至少 1000 的整数')
  const declared = text(env.QA_VISION_IMAGE_INPUT)
  const capabilities = declared ? { imageInput: ['1', 'true', 'yes'].includes(declared.toLowerCase()) } : null
  return {
    enabled: ['1', 'true'].includes(text(env.QA_VISION_LIVE).toLowerCase()),
    endpoint: `${baseUrl.href.replace(/\/$/, '')}/chat/completions`,
    provider: text(env.QA_VISION_PROVIDER || 'deepseek'),
    model, apiKey, timeoutMs, capabilities,
    capability: detectImageCapability({ provider: text(env.QA_VISION_PROVIDER || 'deepseek'),
      model, baseUrl: baseUrl.href, capabilities })
  }
}

/** 是否真的允许发起实时调用：开关 + 模型 + 能力 + 密钥，四项缺一不可。 */
export function liveVisionDecision(settings, env = process.env) {
  if (!settings?.enabled) return { live: false, reason: '实时 Vision 未开启（QA_VISION_LIVE=1 才启用，默认录制态）' }
  if (!settings.model) return { live: false, reason: '缺少 QA_VISION_MODEL，无法发起实时视觉调用' }
  if (!settings.apiKey) return { live: false, reason: '缺少 QA_VISION_API_KEY / DEEPSEEK_API_KEY，无法发起实时视觉调用' }
  if (!settings.capability?.supported) return { live: false, reason: settings.capability?.reason || '视觉能力探测未通过' }
  if (text(env.QA_VISION_LIVE) && !['1', 'true'].includes(text(env.QA_VISION_LIVE).toLowerCase())) {
    return { live: false, reason: 'QA_VISION_LIVE 取值无效' }
  }
  return { live: true, reason: '' }
}

function mimeOf(name = '') {
  const ext = path.extname(name).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.bmp') return 'image/bmp'
  return 'image/png'
}

function parseJsonObject(content) {
  const stripped = String(content || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
  const start = stripped.indexOf('{'), end = stripped.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('视觉模型没有返回 JSON 对象')
  return JSON.parse(stripped.slice(start, end + 1))
}

/**
 * 生成 `analyze` 注入函数（签名与 buildEvidence/analyzeImage 约定一致）。
 * 每次调用返回 { json, confidence }；异常会被 analyzeImage 捕获并重试，最终 unresolved。
 *
 * @param {object} options
 * @param {object} options.settings  visionSettings() 结果
 * @param {string} [options.auditFile] 审计输出路径（不含凭据）
 * @param {Function} [options.fetchImpl] 注入的 fetch，供单测使用，不触网
 */export function createVisionAnalyze({ settings, auditFile = '', fetchImpl = fetch } = {}) {
  const audit = []
  const flush = () => {
    if (!auditFile) return
    fs.mkdirSync(path.dirname(auditFile), { recursive: true })
    fs.writeFileSync(auditFile, `${JSON.stringify({ promptVersion: VISION_PROMPT_VERSION,
      provider: settings.provider, model: settings.model, calls: audit }, null, 2)}\n`, 'utf8')
  }
  return {
    audit,
    analyze: async ({ image, attempt = 1, blockId = '' } = {}) => {
      const buffer = image?.data || null
      if (!buffer || !buffer.length) throw new Error('缺少图片二进制，无法实时解析')
      const sha = imageHash(buffer)
      const callId = `vision-${randomUUID().slice(0, 8)}`
      const began = Date.now()
      const entry = { callId, relationId: text(image?.relationId), blockId: text(blockId),
        imageHash: sha, attempt, startedAt: new Date(began).toISOString(), status: 'RUNNING' }
      audit.push(entry)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), settings.timeoutMs)
      try {
        const response = await fetchImpl(settings.endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.apiKey}` },
          body: JSON.stringify({
            model: settings.model, temperature: 0, stream: false,
            messages: [
              { role: 'system', content: VISION_PROMPT },
              { role: 'user', content: [
                { type: 'text', text: `解析需求文档中的图片 ${text(image?.name) || text(image?.relationId)}；只输出 JSON。` },
                { type: 'image_url', image_url: { url: `data:${mimeOf(image?.name)};base64,${buffer.toString('base64')}` } }
              ] }
            ]
          }),
          signal: controller.signal
        })
        const raw = await response.text()
        if (!response.ok) throw new Error(`视觉网关返回 ${response.status}：${raw.replace(/\s+/g, ' ').slice(0, 200)}`)
        const content = JSON.parse(raw)?.choices?.[0]?.message?.content
        if (typeof content !== 'string' || !content.trim()) throw new Error('视觉网关返回空内容')
        const json = parseJsonObject(content)
        entry.status = 'COMPLETED'
        entry.confidence = 0.9
        entry.durationMs = Date.now() - began
        entry.responseHash = createHash('sha256').update(content).digest('hex')
        flush()
        return { json, confidence: 0.9 }
      } catch (error) {
        entry.status = 'FAILED'
        entry.durationMs = Date.now() - began
        entry.reason = error?.name === 'AbortError'
          ? `实时视觉调用超时（${Math.round(settings.timeoutMs / 1000)}s）`
          : String(error?.message || error)
        flush()
        throw new Error(entry.reason)
      } finally { clearTimeout(timer) }
    }
  }
}

/**
 * 执行期截图观察器。
 *
 * 与需求文档图片解析不同：这里要回答的是「当前页面看起来是什么样」，
 * 供 Agent 在 Canvas、图表、复杂布局等可访问性快照不足时继续定位。
 * 视觉只提供观察，不提供判定：PASS/FAIL 仍由真实浏览器检查与验证契约决定。
 */
export const SCREENSHOT_PROMPT_VERSION = 'screenshot@1'
const SCREENSHOT_PROMPT = `你是 Web 界面的只读观察器。只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。
输出 {"summary":"这一屏在展示什么","visibleTexts":["截图中可读的文字"],"elements":[{"kind":"button|field|text|status|table|image|canvas","text":"控件上的文字","state":"enabled|disabled|checked|unchecked|unknown"}],"layoutNotes":"遮挡、空态、加载态、图表内容等客观描述"}
硬约束：
1. 只描述截图中确实可见的内容；看不清就写 unknown，禁止猜测、补全或推断业务含义。
2. 不判断测试是否通过，不评价需求是否符合，不建议下一步操作。
3. 文字逐字抄录，不改写、不纠错、不翻译。`

export function createScreenshotDescriber({ settings, auditFile = '', fetchImpl = fetch } = {}) {
  const audit = []
  const flush = () => {
    if (!auditFile) return
    fs.mkdirSync(path.dirname(auditFile), { recursive: true })
    fs.writeFileSync(auditFile, `${JSON.stringify({ promptVersion: SCREENSHOT_PROMPT_VERSION,
      provider: settings.provider, model: settings.model, calls: audit }, null, 2)}\n`, 'utf8')
  }
  return {
    audit,
    /** @returns {Promise<{json:object, model:string, promptVersion:string}>} */
    describe: async (buffer, { label = '' } = {}) => {
      if (!buffer || !buffer.length) throw new Error('缺少截图二进制，无法做视觉分析')
      const callId = `shot-${randomUUID().slice(0, 8)}`
      const began = Date.now()
      const entry = { callId, label: text(label), imageHash: imageHash(buffer), startedAt: new Date(began).toISOString(), status: 'RUNNING' }
      audit.push(entry)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), settings.timeoutMs)
      try {
        const response = await fetchImpl(settings.endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.apiKey}` },
          body: JSON.stringify({ model: settings.model, temperature: 0, stream: false, messages: [
            { role: 'system', content: SCREENSHOT_PROMPT },
            { role: 'user', content: [
              { type: 'text', text: `观察这张网页截图${text(label) ? `（${text(label)}）` : ''}；只输出 JSON。` },
              { type: 'image_url', image_url: { url: `data:image/png;base64,${buffer.toString('base64')}` } }
            ] }
          ] }),
          signal: controller.signal
        })
        const raw = await response.text()
        if (!response.ok) throw new Error(`视觉网关返回 ${response.status}：${raw.replace(/\s+/g, ' ').slice(0, 200)}`)
        const content = JSON.parse(raw)?.choices?.[0]?.message?.content
        if (typeof content !== 'string' || !content.trim()) throw new Error('视觉网关返回空内容')
        const json = parseJsonObject(content)
        entry.status = 'COMPLETED'
        entry.durationMs = Date.now() - began
        entry.responseHash = createHash('sha256').update(content).digest('hex')
        flush()
        return { json, model: settings.model, promptVersion: SCREENSHOT_PROMPT_VERSION }
      } catch (error) {
        entry.status = 'FAILED'
        entry.durationMs = Date.now() - began
        entry.reason = error?.name === 'AbortError' ? `截图视觉分析超时（${Math.round(settings.timeoutMs / 1000)}s）` : String(error?.message || error)
        flush()
        throw new Error(entry.reason)
      } finally { clearTimeout(timer) }
    }
  }
}
