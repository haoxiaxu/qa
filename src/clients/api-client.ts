import { APIRequestContext, expect } from '@playwright/test'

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

const TERMINAL = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'UNKNOWN']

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
    readonly role: ApiRole = 'admin'
  ) {}

  async get<T = any>(path: string, params?: Record<string, any>): Promise<ApiResponse<T>> {
    const resp = await this.ctx.get(path, { params, timeout: 40_000 })
    return { status: resp.status(), body: await resp.json() }
  }

  async post<T = any>(path: string, data: any): Promise<ApiResponse<T>> {
    const resp = await this.ctx.post(path, { data, timeout: 60_000 })
    return { status: resp.status(), body: await resp.json() }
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

  /** 发起一次 AI 会话并轮询到终态 */
  async run(
    message: string,
    options: {
      taskKind?: string
      parameters?: Record<string, any>
      conversationId?: string | null
      timeoutMs?: number
      pollMs?: number
    } = {}
  ): Promise<RunResult> {
    const { taskKind = 'chat', parameters = {}, conversationId = null, timeoutMs = 120_000, pollMs = 1500 } = options
    const cacheKey = conversationId
      ? ''
      : buildRunCacheKey({ role: this.role, taskKind, message, parameters })
    if (cacheKey) {
      const hit = RUN_CACHE.get(cacheKey)
      if (hit) return hit
    }
    const payload: Record<string, any> = {
      clientRequestId: crypto.randomUUID(),
      conversationType: 'base_chat',
      taskKind,
      message,
      parameters,
      inputArtifactIds: []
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
        const value: RunResult = {
          runId,
          conversationId: d.conversationId,
          status: d.status,
          answer: result.answer || '',
          blocks: result.blocks || [],
          errorCode: d.errorCode,
          raw: d
        }
        if (cacheKey) RUN_CACHE.set(cacheKey, value)
        return value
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

  /** sections 里按 label 取 value */
  sectionValue(block: MessageBlock, label: string): string | undefined {
    const sections = block.data?.sections
    if (!Array.isArray(sections)) return undefined
    const hit = sections.find((s: any) => s?.label === label)
    return hit?.value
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
