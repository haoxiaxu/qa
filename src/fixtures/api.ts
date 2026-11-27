import { test as base, expect, request, APIRequestContext } from '@playwright/test'

const BASE_URL = process.env.BASE_URL || 'http://192.168.100.153:8861'
const TOKEN = process.env.TOKEN || ''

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

const TERMINAL = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'UNKNOWN']

/** 同一 prompt 在一次测试进程内只真正发一次，避免多条用例重复调 AI 把时长拉长 */
const RUN_CACHE = new Map<string, RunResult>()

export class AgentApi {
  constructor(private ctx: APIRequestContext) {}

  async get(path: string, params?: Record<string, any>) {
    const resp = await this.ctx.get(path, { params, timeout: 40_000 })
    const body = await resp.json()
    return { status: resp.status(), body }
  }

  async post(path: string, data: any) {
    const resp = await this.ctx.post(path, { data, timeout: 60_000 })
    const body = await resp.json()
    return { status: resp.status(), body }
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
    const cacheKey = conversationId ? '' : `${taskKind}::${message}`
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

export interface DbClient {
  query<T = any>(sql: string, params?: any[]): Promise<T[]>
  scalar<T = any>(sql: string, params?: any[]): Promise<T>
}

const test = base.extend<{ api: AgentApi; db: DbClient }>({
  api: async ({}, use) => {
    const ctx = await request.newContext({
      baseURL: BASE_URL,
      extraHTTPHeaders: TOKEN ? { token: TOKEN } : {},
      ignoreHTTPSErrors: true
    })
    const api = new AgentApi(ctx)
    await use(api)
    await ctx.dispose()
  },

  db: async ({}, use) => {
    /**
     * 说明：当前机器经代理/TUN 出网，Node 直连 MySQL 会被服务端识别为 10.233.106.0 而拒绝；
     * mysql.exe 走直连可正常访问。为保证只读且可用，这里用 mysql CLI 的 batch 模式执行 SELECT。
     */
    const { execFileSync } = await import('child_process')
    const MYSQL_BIN = process.env.MYSQL_BIN || 'D:\\MySQL\\mysql-8.0.46-winx64\\bin\\mysql.exe'
    const args = [
      '-h', String(process.env.DB_HOST),
      '-P', String(process.env.DB_PORT || 3306),
      '-u', String(process.env.DB_USER),
      `-p${process.env.DB_PASS}`,
      '-D', String(process.env.DB_NAME),
      '--batch',
      '--default-character-set=utf8mb4'
    ]

    const escapeValue = (v: any): string => {
      if (v === null || v === undefined) return 'NULL'
      if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL'
      return `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
    }

    const bindParams = (sql: string, params: any[]): string => {
      if (!params.length) return sql
      let i = 0
      return sql.replace(/\?/g, () => escapeValue(params[i++]))
    }

    const guard = (sql: string) => {
      const head = sql.trim().slice(0, 12).toLowerCase()
      if (!head.startsWith('select') && !head.startsWith('show')) {
        throw new Error(`只允许只读查询，实际语句: ${sql.slice(0, 60)}`)
      }
    }

    const run = (sql: string): Record<string, string>[] => {
      guard(sql)
      const out = execFileSync(MYSQL_BIN, [...args, '-e', sql], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 30_000,
        windowsHide: true
      })
      const lines = out.split(/\r?\n/).filter((l) => l.length > 0)
      if (!lines.length) return []
      const header = lines[0].split('\t')
      return lines.slice(1).map((line) => {
        const cells = line.split('\t')
        const row: Record<string, string> = {}
        header.forEach((h, idx) => (row[h] = cells[idx]))
        return row
      })
    }

    const client: DbClient = {
      async query<T = any>(sql: string, params: any[] = []) {
        return run(bindParams(sql, params)) as unknown as T[]
      },
      async scalar<T = any>(sql: string, params: any[] = []) {
        const rows = run(bindParams(sql, params))
        return Object.values(rows[0] || {})[0] as unknown as T
      }
    }

    await use(client)
  }
})

export { test, expect }
