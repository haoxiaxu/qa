import { APIRequestContext, expect } from '@playwright/test'
import { sectionValue as readSectionValue } from '../capabilities/block'

/**
 * 全工程唯一的 HTTP 客户端。
 *
 * 约定：
 * - spec 不直接使用 Playwright 的 request fixture，也不自己 newContext；
 * - 角色由构造参数决定，角色 fixture 负责取 token 与创建/释放 context；
 * - AI run 的缓存键必须包含 role + taskKind + message + parameters，
 *   否则同一进程内不同角色、不同参数会命中同一条旧结果。
 */

export type ApiRole = 'admin' | 'provider' | 'viewer'

export interface MessageBlock {
  blockId: string
  kind: string
  data: Record<string, any>
}

export interface RunResult {
  runId: string
  conversationId: string
  status: string
  answer: string
  blocks: MessageBlock[]
  errorCode?: string
  raw: any
}

export interface ApiResponse<T = any> {
  status: number
  body: { code?: number; data?: T; [key: string]: any }
}

export interface DownloadResponse {
  status: number
  headers: Record<string, string>
  contentType: string
  bytes: number
}

/**
 * 接口调用记录：失败时写进证据的 99-network.json。
 *
 * 为什么不在客户端之外抓：接口用例已经不再创建浏览器，拿不到 page.on('request')；
 * 而 KecApiClient 是唯一 HTTP 出口，在这里记一笔既完整又便宜（只存方法/路径/状态/耗时）。
 * 不记录请求体与响应体，避免把样本数据、token 写进报告。
 */
export interface ApiTraceEntry {
  method: string
  path: string
  status: number
  ms: number
}

/** 素材类型：与前端 resolveMaterialKind 的可选值一致 */
export type MaterialKind = 'image' | 'video' | 'document'

export interface UploadResponse {
  inputArtifactId: string
  conversationId: string
  [key: string]: any
}

const TERMINAL = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'UNKNOWN']

/**
 * 模型侧偶发错误码白名单。
 *
 * 依据：RG-25「推荐型提问」同一输入连续 3 次全部通过，但整套跑时偶发 `invalid_model_response`，
 * 说明是上游模型输出抖动，不是产品能力缺失。20 轮回归如果把它当红，会把噪声误报成回归；
 * 但也不能无限重试掩盖真实问题，所以：只对这几个码重跑、最多 2 次，且不写缓存。
 *
 * 注意是**白名单**：参数非法、能力未命中、明确的业务 FAILED 码都不在这里，一律不重跑。
 */
const TRANSIENT_MODEL_CODES = new Set([
  'INVALID_MODEL_RESPONSE',
  'MODEL_RESPONSE_INVALID',
  'EXECUTION_INTERRUPTED',
  'MODEL_TIMEOUT',
  'UPSTREAM_TIMEOUT',
  'AI_CONTENT_ERROR'
])

/** 是否为模型侧偶发错误（大小写不敏感） */
export function isTransientModelError(run: RunResult): boolean {
  const code = String(run.errorCode || '').toUpperCase()
  if (code && TRANSIENT_MODEL_CODES.has(code)) return true
  // 兼容后端直接以 answer 文本返回上游抖动、而 errorCode 为空的情况
  if (run.status === 'FAILED' && !code) {
    return /invalid_model_response|model.*response|timeout/i.test(String(run.answer || ''))
  }
  return false
}

/** 同一 (role, taskKind, message, parameters) 在一次测试进程内只真正发一次 */
const RUN_CACHE = new Map<string, RunResult>()

/**
 * JSON.stringify 会保留对象键的插入顺序；parameters 只要换一个键序就会得到不同字符串，
 * 因此缓存键使用递归排序后的稳定序列化。
 */
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize)
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = normalize((value as Record<string, unknown>)[key])
        return acc
      }, {})
  }
  return value
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(normalize(value))
}

export function buildRunCacheKey(input: {
  role: ApiRole
  taskKind: string
  message: string
  parameters: Record<string, any>
}): string {
  return stableStringify({
    role: input.role,
    taskKind: input.taskKind,
    message: input.message,
    parameters: input.parameters ?? {}
  })
}

export class KecApiClient {
  constructor(
    private readonly ctx: APIRequestContext,
    readonly role: ApiRole = 'admin',
    private readonly trace?: ApiTraceEntry[]
  ) {}

  /** 记录一次调用；超过 200 条丢最早的，避免失败用例的证据文件失控 */
  private track(method: string, apiPath: string, status: number, startedAt: number) {
    if (!this.trace) return
    if (this.trace.length >= 200) this.trace.shift()
    this.trace.push({ method, path: apiPath, status, ms: Date.now() - startedAt })
  }

  async get<T = any>(path: string, params?: Record<string, any>): Promise<ApiResponse<T>> {
    const startedAt = Date.now()
    const resp = await this.ctx.get(path, { params, timeout: 40_000 })
    this.track('GET', path, resp.status(), startedAt)
    return { status: resp.status(), body: await resp.json() }
  }

  async post<T = any>(path: string, data: any): Promise<ApiResponse<T>> {
    const startedAt = Date.now()
    const resp = await this.ctx.post(path, { data, timeout: 60_000 })
    this.track('POST', path, resp.status(), startedAt)
    return { status: resp.status(), body: await resp.json() }
  }

  /**
   * 下载类接口（导出 Excel/PDF/Word）。
   * 返回头里带 content-disposition，用它断言文件名与格式；响应体不解析。
   */
  async download(path: string, params?: Record<string, any>): Promise<DownloadResponse> {
    const startedAt = Date.now()
    const resp = await this.ctx.get(path, { params, timeout: 60_000 })
    this.track('GET', path, resp.status(), startedAt)
    return {
      status: resp.status(),
      headers: resp.headers(),
      contentType: resp.headers()['content-type'] || '',
      bytes: (await resp.body()).length
    }
  }

  /**
   * 上传会话素材（文档/图片/视频），返回 inputArtifactId 供 run 的 inputArtifactIds 使用。
   *
   * 依据 fronted 的 uploadAgentMaterial：POST /api/sys/aichat/materials，
   * multipart 字段为 file + kind（image/video/document 之一），返回体含 inputArtifactId 与 conversationId。
   * 不传素材直接要求「上传素材生成草稿」，产品只会回「未收到素材」——那是用例没准备前置条件，不是产品缺陷。
   */
  async uploadMaterial(
    file: { name: string; mimeType: string; buffer: Buffer },
    kind: MaterialKind,
    conversationId?: string
  ): Promise<UploadResponse> {
    const startedAt = Date.now()
    const resp = await this.ctx.post('/api/sys/aichat/materials', {
      multipart: {
        file: { name: file.name, mimeType: file.mimeType, buffer: file.buffer },
        kind,
        ...(conversationId ? { conversationId } : {})
      },
      timeout: 120_000
    })
    this.track('POST', '/api/sys/aichat/materials', resp.status(), startedAt)
    const body = await resp.json()
    expect(resp.status(), `上传素材 HTTP ${resp.status()}`).toBeLessThan(400)
    expect(body?.code, `上传素材失败：${JSON.stringify(body).slice(0, 200)}`).toBe(0)
    return body.data as UploadResponse
  }

  /** 登录态 / 当前用户 */
  get auth() {
    return {
      getUserInfo: () => this.get<{ account?: string; [key: string]: any }>('/api/auth/getUserInfo')
    }
  }

  /** AI 助手页面能力列表 */
  get capabilities() {
    return {
      list: () => this.get('/api/sys/aichat/capabilities')
    }
  }

  /** 首页/集市统计数字 */
  get homepage() {
    return {
      queryNumber: () => this.get<{ outcomePublishNumber?: number; [key: string]: any }>('/api/sys/homepage/queryNumber')
    }
  }

  /**
   * 会话与资讯（移植自 kec-e2e 的独有覆盖）。
   * 这些接口此前在 qa-automation 中完全没有触达，属覆盖缺口而非重复建设。
   */
  get conversation() {
    return {
      /** 会话分组列表 */
      list: () => this.get<any[]>('/api/sys/aichat/conversations')
    }
  }

  get news() {
    return {
      /** AI 助手首页「最新资讯」 */
      aiAssistantLatest: () => this.get<any[]>('/api/newsportal/aiAssistantLatestNews')
    }
  }

  /** 成果集市 */
  get market() {
    return {
      /** 热门成果；历史返回 code=-1，需按实际判定而非直接当放行 */
      top: () => this.get<any>('/api/sys/market/top'),
      /**
       * 成果集市检索。
       *
       * 依据 1.8.1 前端 achievementFair/index.ts 的 pagesearch：
       * POST /api/sys/market/outcome/search，参数为
       * { keywords, tagIds, sortRule, sortType, pageNumber, pageSize }。
       * 这条接口只做检索，不触发大模型生成；检索类用例应走这里而不是 api.run()。
       */
      search: (params: {
        keywords?: string[]
        tagIds?: string[]
        sortRule?: number
        sortType?: 'asc' | 'desc'
        pageNumber?: number
        pageSize?: number
        [key: string]: any
      }) => this.post<any>('/api/sys/market/outcome/search', params)
    }
  }

  /** 成果推广 */
  get promotion() {
    return {
      /** 顶部轮播 banner 列表 */
      banners: () => this.get<any[]>('/api/sys/achievementpromotion/queryTopAchievementBannerList'),
      /** 活动导航树（主题 → 活动） */
      navigationTree: () => this.get<any[]>('/api/sys/achievementpromotion/queryActivityNavigationTree')
    }
  }

  /** 发起一次 AI 会话并轮询到终态 */
  async run(
    message: string,
    options: {
      taskKind?: string
      parameters?: Record<string, any>
      conversationId?: string | null
      /** 已上传素材的 inputArtifactId 列表（素材类能力的前置条件） */
      inputArtifactIds?: string[]
      timeoutMs?: number
      pollMs?: number
      /** 模型侧偶发错误的额外重跑次数，默认 2（合计最多 3 次） */
      retries?: number
    } = {}
  ): Promise<RunResult> {
    const {
      taskKind = 'chat',
      parameters = {},
      conversationId = null,
      inputArtifactIds = [],
      timeoutMs = 120_000,
      pollMs = 1500,
      retries = 2
    } = options
    // 素材不同 => 结果不同，缓存键必须带上，否则同一进程里会命中没带素材的旧结果
    const cacheKey = conversationId
      ? ''
      : buildRunCacheKey({ role: this.role, taskKind, message, parameters }) + (inputArtifactIds.length ? `|${inputArtifactIds.join(',')}` : '')
    if (cacheKey) {
      const hit = RUN_CACHE.get(cacheKey)
      if (hit) return hit
    }

    let last: RunResult | undefined
    for (let attempt = 0; attempt <= retries; attempt++) {
      last = await this.runOnce({ taskKind, message, parameters, conversationId, inputArtifactIds, timeoutMs, pollMs })
      // 只对模型侧偶发错误重跑：同一输入实测可通过，说明是上游抖动而非产品缺陷。
      // 业务性错误（参数非法、能力未命中、明确的 FAILED 业务码）一律不重跑，避免掩盖真实缺口。
      if (!isTransientModelError(last) || attempt === retries) break
    }
    const value = last!
    if (cacheKey && !isTransientModelError(value)) RUN_CACHE.set(cacheKey, value)
    return value
  }

  /**
   * 偶发口径：同一问句连跑多次，按「多数」判定（默认 3 取 2）。
   *
   * 为什么不能直接连调 run()：run() 按 (role, taskKind, message, parameters) 缓存，
   * 第二次起会拿回第一次的结果，连跑 3 次在代码层面等于跑 1 次，抖动根本测不出来。
   * 所以这里走 runOnce，绕开缓存，每次都真实提交。
   *
   * 「健康」的定义只包含链路正常：run 进入 COMPLETED 且没有被 error 块替换结果位。
   * 内容层面的断言仍由 spec 用 should* 写在健康那次的结果上，这里不替断言下结论。
   */
  async runMajority(
    message: string,
    options: { times?: number; need?: number; timeoutMs?: number; pollMs?: number } = {}
  ): Promise<{ healthy: number; total: number; need: number; ok: boolean; last?: RunResult; runs: RunResult[] }> {
    const { times = 3, need = 2, timeoutMs = 120_000, pollMs = 1500 } = options
    const runs: RunResult[] = []
    for (let i = 0; i < times; i++) {
      runs.push(
        await this.runOnce({
          taskKind: 'chat',
          message,
          parameters: {},
          conversationId: null,
          inputArtifactIds: [],
          timeoutMs,
          pollMs
        })
      )
    }
    const healthyRuns = runs.filter((r) => r.status === 'COMPLETED' && !r.blocks.some((b) => b.kind === 'error'))
    return {
      healthy: healthyRuns.length,
      total: runs.length,
      need,
      ok: healthyRuns.length >= need,
      last: healthyRuns[0] || runs[runs.length - 1],
      runs
    }
  }

  /** 单次提交 + 轮询到终态，不做任何重试 */
  private async runOnce(input: {
    taskKind: string
    message: string
    parameters: Record<string, any>
    conversationId: string | null
    inputArtifactIds: string[]
    timeoutMs: number
    pollMs: number
  }): Promise<RunResult> {
    const { taskKind, message, parameters, conversationId, inputArtifactIds, timeoutMs, pollMs } = input
    const payload: Record<string, any> = {
      clientRequestId: crypto.randomUUID(),
      conversationType: 'base_chat',
      taskKind,
      message,
      parameters,
      inputArtifactIds
    }
    if (conversationId) payload.conversationId = conversationId

    const created = await this.post('/api/sys/aichat/runs', payload)
    if (created.body?.code !== 0) {
      throw new Error(`创建 run 失败: ${JSON.stringify(created.body).slice(0, 300)}`)
    }
    const runId: string = created.body.data.runId
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, pollMs))
      const snap = await this.get(`/api/sys/aichat/runs/${encodeURIComponent(runId)}`)
      const d = snap.body?.data
      if (!d) continue
      if (TERMINAL.includes(d.status)) {
        const result = d.result || {}
        return {
          runId,
          conversationId: d.conversationId,
          status: d.status,
          answer: result.answer || '',
          blocks: result.blocks || [],
          errorCode: d.errorCode,
          raw: d
        }
      }
    }
    throw new Error(`run ${runId} 在 ${timeoutMs}ms 内未进入终态`)
  }

  /** 取附加能力 block；不存在时返回 undefined */
  feature(run: RunResult) {
    return run.blocks.find((b) => b.kind === 'additional_feature')
  }

  /** 断言命中了指定能力码，并返回该 block */
  expectCapability(run: RunResult, code: string) {
    expect(['COMPLETED', 'PARTIAL'], `run 状态(错误码: ${run.errorCode || '-'})`).toContain(run.status)
    const block = this.feature(run)
    expect(block, `未命中附加能力，实际 blocks: ${run.blocks.map((b) => b.kind).join(',')}`).toBeTruthy()
    expect(block!.data.capability).toBe(code)
    return block!
  }

  /** 断言没有命中任何附加能力（用于"同义改写不触发"） */
  expectNoCapability(run: RunResult) {
    const block = this.feature(run)
    expect(block, `不应命中附加能力，实际命中 ${block?.data?.capability}`).toBeFalsy()
  }

  /**
   * sections 里按 label 取 value。
   * 实现只有一份（src/capabilities/block.ts）：string 精确相等、RegExp 正则匹配。
   * 这里保留方法只是为了让老 spec 的 `api.sectionValue(...)` 调用不改也能跑。
   */
  sectionValue(block: MessageBlock, label: string | RegExp): string | undefined {
    return readSectionValue(block, label)
  }

  /**
   * 结构化断言：同一能力在不同查询下 renderType 可能不同（kv / table / text），
   * 因此只校验类型存在，并按类型校验对应数据体。
   */
  expectStructured(block: MessageBlock) {
    const renderType = block.data?.renderType
    expect(typeof renderType, '缺少 renderType').toBe('string')
    if (renderType === 'kv') {
      expect(Array.isArray(block.data.sections), 'kv 类型缺少 sections').toBe(true)
      expect(block.data.sections.length, 'kv 类型 sections 为空').toBeGreaterThan(0)
    }
    if (renderType === 'table') {
      expect(Array.isArray(block.data.table?.rows), 'table 类型缺少 rows').toBe(true)
      expect(block.data.table.rows.length, 'table 类型 rows 为空').toBeGreaterThan(0)
    }
    if (renderType === 'list') {
      expect(Array.isArray(block.data.items) || Array.isArray(block.data.list), 'list 类型缺少 items').toBe(true)
    }
    if (renderType === 'text') {
      expect(String(block.data.summary || '').length, 'text 类型 summary 为空').toBeGreaterThan(0)
    }
  }
}

/** 旧名字保留一个版本，避免外部脚本立即断链；新代码统一用 KecApiClient。 */
export { KecApiClient as AgentApi }
