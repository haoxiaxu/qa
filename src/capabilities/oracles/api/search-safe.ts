import { expect } from '@playwright/test'
import type { OracleMeta } from '../index'
import type { ApiOracleClient } from '../../oracle-context'
import { SEARCH_PAGE } from './shared'

/**
 * api.searchSafe —— 特殊字符 / 注入串按普通文本处理。
 *
 * 对应用例：AI-017（P1）
 * 用例预期：「返回结果为空或提示无匹配，不报错」/「不返回全量数据」/「不出现数据库错误堆栈」。
 *
 * 旧实现把两条 payload 写死在断言里，清单里的 assert.payloads 反倒成了摆设，
 * 阈值 1000 也是硬编码。现在 payload 与阈值都来自清单。
 */
export async function searchSafe(
  api: ApiOracleClient,
  spec: { payloads: string[]; maxLeaked?: number },
  meta: OracleMeta
): Promise<void> {
  const max = spec.maxLeaked ?? 1000

  for (const payload of spec.payloads) {
    const res = await api.market.search({ keywords: [payload], tagIds: [], sortRule: 0, sortType: 'desc', ...SEARCH_PAGE })

    expect(res.status, `${meta.id} 注入串导致 HTTP ${res.status}：${payload}`).toBeLessThan(500)
    expect(res.body?.code, `${meta.id} 注入串检索业务码（payload=${payload}）`).toBe(0)

    const total = Number(res.body?.totalRecords ?? (Array.isArray(res.body?.data) ? res.body.data.length : 0))
    expect(total, `${meta.id} 注入串泄露全量数据（total=${total} ≥ ${max}）：${payload}`).toBeLessThan(max)

    expect(
      JSON.stringify(res.body ?? {}),
      `${meta.id} 注入串响应出现数据库错误信息：${payload}`
    ).not.toMatch(/SQLException|SQL syntax|ORA-\d+|stack ?trace/i)
  }
}
