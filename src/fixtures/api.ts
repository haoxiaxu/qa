import { test as base, expect, request, APIRequestContext } from '@playwright/test'
import { KecApiClient } from '../clients/api-client'
import type { ApiRole, ApiTraceEntry } from '../clients/api-client'
import { roleToken, resolveRoleToken, hasRole } from './roles'
import { test as evidenceTest } from './evidence-auto'
import { fetchOpportunityMail } from './mail'
import { baseURL } from '../config/env'

export type { MessageBlock, RunResult } from '../clients/api-client'
export { KecApiClient, KecApiClient as AgentApi } from '../clients/api-client'

/**
 * 基址的唯一来源是 src/config/env.ts 的 baseURL()。
 * 原来这里自带一份 `process.env.BASE_URL || 'http://192.168.100.153:8861'`，
 * 与 playwright.config.ts、auto-login.ts 各写一份，换环境时三处都要改且漏改不报错。
 * 现在缺 BASE_URL 会抛 EnvError，错误信息给出 .env 的修法。
 */
async function createApi(role: ApiRole, trace?: ApiTraceEntry[]): Promise<{ ctx: APIRequestContext; api: KecApiClient }> {
  const token = await resolveRoleToken(role)
  const ctx = await request.newContext({
    baseURL: baseURL(),
    extraHTTPHeaders: token ? { token } : {},
    ignoreHTTPSErrors: true
  })
  return { ctx, api: new KecApiClient(ctx, role, trace) }
}

export interface DbClient {
  query<T = any>(sql: string, params?: any[]): Promise<T[]>
  scalar<T = any>(sql: string, params?: any[]): Promise<T>
}

/**
 * 接口夹具的对外形态：KecApiClient + 邮件通道。
 *
 * 为什么在 fixtures 层拼装而不是塞进 KecApiClient：邮件通道依赖的是「邮箱样本/归档服务」，
 * 与 HTTP 传输无关；客户端保持纯粹，`api.mailLink` 这类解释器只声明需要哪两件事。
 */
export type OracleApi = KecApiClient & {
  opportunityMail: (expect: { route: string; recordId?: string }) => Promise<string | null>
}

type Fixtures = {
  /** 默认 admin，保持既有 spec 的 api 用法不变 */
  api: OracleApi
  adminApi: KecApiClient
  providerApi: KecApiClient
  viewerApi: KecApiClient
  roles: { has: typeof hasRole; token: typeof roleToken }
  db: DbClient
}

/**
 * test 的基座是 evidenceTest（= @playwright/test 的 test + 失败自动取证 auto fixture），
 * 这样所有 spec 都经由本文件的 test 导出，天然带有失败自动取证，spec 无需改动一行。
 *
 * 为什么不能直接 import @playwright/test 的 test：
 *   绕过本导出会静默丢失 evidence-auto 产出的 99-failure.png / 99-failure-body.txt /
 *   99-failure.json（含 URL、项目、错误摘要），失败时拿不到可贴缺陷单的现场。
 *
 * 这条规则**不只是注释**：scripts/check-spec-entry.mjs 会扫描 specs 的 import 行，
 * 发现直连 @playwright/test 运行时导入 test/expect 即让 qa:check 失败（CI 同跑）。
 * 历史：曾有 7 个 spec（占 58/174 条用例）长期绕过本入口，而当时没有任何检查能发现。
 */
const test = evidenceTest.extend<Fixtures>({
  adminApi: async ({ apiTrace }, use) => {
    const { ctx, api } = await createApi('admin', apiTrace)
    await use(api)
    await ctx.dispose()
  },

  // 默认角色别名：不重复创建 context；顺带挂上邮件通道（api.mailLink 用）
  api: async ({ adminApi }, use) => {
    const withMail = Object.assign(adminApi, { opportunityMail: fetchOpportunityMail })
    await use(withMail as OracleApi)
  },

  providerApi: async ({ apiTrace }, use, testInfo) => {
    testInfo.skip(!hasRole('provider'), '缺少成果提供方账号 token（PROVIDER_TOKEN），本条不判通过')
    const { ctx, api } = await createApi('provider', apiTrace)
    await use(api)
    await ctx.dispose()
  },

  viewerApi: async ({ apiTrace }, use, testInfo) => {
    testInfo.skip(!hasRole('viewer'), '缺少非成果提供方账号 token（VIEWER_TOKEN），本条不判通过')
    const { ctx, api } = await createApi('viewer', apiTrace)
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
    const { existsSync } = await import('fs')
    const { join, delimiter, sep } = await import('path')

    /**
     * mysql CLI 定位顺序（原来是 4 处硬编码 D:\MySQL\... 的其中一处，换机器即炸）：
     *   1. MYSQL_BIN 显式指定（CI 上用这个，最可控）
     *   2. PATH 探测 mysql / mysql.exe（本机已装并加进 PATH 的常规情况）
     *   3. 仓库内 script/mysql 目录（随仓库分发的便携版）
     *   4. 直接报错，错误信息里给齐 4 种修法，而不是抛一个含糊的 ENOENT
     */
    function resolveMysqlBin(): string {
      const explicit = process.env.MYSQL_BIN
      if (explicit) {
        if (!existsSync(explicit)) {
          throw new Error(`[数据库客户端缺失] MYSQL_BIN=${explicit} 指向的文件不存在`)
        }
        return explicit
      }
      const exeNames = process.platform === 'win32' ? ['mysql.exe', 'mysql'] : ['mysql']
      for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
        for (const name of exeNames) {
          const candidate = join(dir, name)
          if (existsSync(candidate)) return candidate
        }
      }
      for (const name of exeNames) {
        const candidate = join(process.cwd(), 'script', 'mysql', name)
        if (existsSync(candidate)) return candidate
      }
      throw new Error(
        '[数据库客户端缺失] 未找到 mysql CLI，db fixture 不可用。修法任选其一：\n' +
          '  1) 在 .env 设 MYSQL_BIN=<mysql.exe 绝对路径>（参考 .env.example）\n' +
          '  2) 把 mysql 的 bin 目录加入 PATH\n' +
          '  3) 把便携版放到 <仓库>/script/mysql/mysql.exe\n' +
          '  4) 只用接口层用例：npm run test:api（db 相关用例会因缺前置而跳过）\n' +
          `平台分隔符=${sep}`
      )
    }

    const MYSQL_BIN = resolveMysqlBin()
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
