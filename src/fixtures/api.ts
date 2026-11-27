import { test as base, expect, request, APIRequestContext } from '@playwright/test'
import { KecApiClient } from '../clients/api-client'
import type { ApiRole } from '../clients/api-client'
import { roleToken, hasRole } from './roles'

export type { MessageBlock, RunResult } from '../clients/api-client'
export { KecApiClient, KecApiClient as AgentApi } from '../clients/api-client'

function baseURL(): string {
  return process.env.BASE_URL || 'http://192.168.100.153:8861'
}

async function createApi(role: ApiRole): Promise<{ ctx: APIRequestContext; api: KecApiClient }> {
  const token = roleToken(role)
  const ctx = await request.newContext({
    baseURL: baseURL(),
    extraHTTPHeaders: token ? { token } : {},
    ignoreHTTPSErrors: true
  })
  return { ctx, api: new KecApiClient(ctx, role) }
}

export interface DbClient {
  query<T = any>(sql: string, params?: any[]): Promise<T[]>
  scalar<T = any>(sql: string, params?: any[]): Promise<T>
}

type Fixtures = {
  /** 默认 admin，保持既有 spec 的 api 用法不变 */
  api: KecApiClient
  adminApi: KecApiClient
  providerApi: KecApiClient
  viewerApi: KecApiClient
  roles: { has: typeof hasRole; token: typeof roleToken }
  db: DbClient
}

const test = base.extend<Fixtures>({
  adminApi: async ({}, use) => {
    const { ctx, api } = await createApi('admin')
    await use(api)
    await ctx.dispose()
  },

  // 默认角色别名：不重复创建 context
  api: async ({ adminApi }, use) => {
    await use(adminApi)
  },

  providerApi: async ({}, use, testInfo) => {
    testInfo.skip(!hasRole('provider'), '缺少成果提供方账号 token（PROVIDER_TOKEN），本条不判通过')
    const { ctx, api } = await createApi('provider')
    await use(api)
    await ctx.dispose()
  },

  viewerApi: async ({}, use, testInfo) => {
    testInfo.skip(!hasRole('viewer'), '缺少非成果提供方账号 token（VIEWER_TOKEN），本条不判通过')
    const { ctx, api } = await createApi('viewer')
    await use(api)
    await ctx.dispose()
  },

  roles: async ({}, use) => {
    await use({ has: hasRole, token: roleToken })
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
