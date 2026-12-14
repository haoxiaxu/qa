/**
 * 断言解释器注册表 + 唯一执行入口。
 *
 * 设计约束（评审整改的核心）：
 *   1) **只按 `assert.type` 分发**，绝不按用例编号或标题猜行为。
 *      旧实现 `case-oracle.ts` 用 `switch (c.action)` 分发，而 action 是按标题正则猜出来的，
 *      于是"标题改一个字就 throw"、"清单里有 action、switch 里没分支"两类事故反复出现。
 *   2) 取值域来自 `config/oracles.mjs`（唯一事实源），实现在 `oracles/<tier>/<name>.ts`，
 *      两者由 `npm run check:oracle` 机检对齐。
 *   3) 端层由 `assert.type` 前缀决定：`ui.*` 只接受界面夹具，`api.*` 只接受接口客户端，
 *      在类型与机检两层阻止「用例表说接口、脚本走浏览器」。
 *
 * 用法（spec 里只有一行，没有编号、没有分支）：
 *   await runAssertion(ui, caseById('AI-012'))
 */
import type { ApiOracleClient, UiOraclePages } from '../oracle-context'
import { SEARCH_RANGE } from '../../../config/params.mjs'
import { UI_ORACLES } from './ui'
import { API_ORACLES } from './api'
import { validateAssertion, assertionRequiresWrite } from '../../../config/assert-contract.mjs'
import { resolveCaseData } from '../../data/references.mjs'

export type OracleMeta = { id: string; title: string; /** 用例预期的真实编号（U6 实际值附件按它对回 Excel），不靠 E1/E2 位置猜 */ expectedIds?: string[] }

/** Playwright 的 testInfo 子集：解释器需要 skip 写操作/缺前置的用例 */
export interface OracleTestInfo {
  skip(condition?: boolean, description?: string): void
  /** 可选：挂实际值附件（U6）。没有 attach 的实现（单测替身）时跳过，不影响断言。 */
  attach?(name: string, options: { body?: string; contentType?: string; path?: string }): Promise<void>
}

export type UiOracleHandler = (
  pages: UiOraclePages,
  spec: any,
  meta: OracleMeta,
  testInfo?: OracleTestInfo
) => Promise<void>
export type ApiOracleHandler = (
  api: ApiOracleClient,
  spec: any,
  meta: OracleMeta,
  testInfo?: OracleTestInfo
) => Promise<void>

export const ORACLES = {
  ui: UI_ORACLES,
  api: API_ORACLES
} as const

/** 取某个断言类型的解释器；未实现时抛出带修法的错误（而不是 undefined is not a function） */
export function handlerOf(type: string): UiOracleHandler | ApiOracleHandler {
  const tier = String(type).split('.')[0]
  const table = (ORACLES as any)[tier]
  const handler = table?.[type]
  if (!handler) {
    throw new Error(
      `断言类型 "${type}" 没有解释器。修法：在 src/capabilities/oracles/${tier}/ 实现并在 oracles/${tier}/index.ts 注册，` +
        '或在 config/oracles.mjs 里删掉该类型并改用已有类型（不要在用例里加 if 分支绕过）。'
    )
  }
  return handler
}

/** 用例最小的可执行形态：只要编号、标题与语义断言 */
export interface RunnableCase {
  id: string
  title: string
  tier: 'ui' | 'api'
  /** U3：业务角色。声明后必须用该角色的真实账号执行，不能用管理员顶替。 */
  businessRole?: string
  assert: { type: string; [key: string]: any }
  /** 真实预期编号（U6）：实际值附件按它对回 Excel，不能依赖数组下标。 */
  expected?: Array<{ id: string }>
}

function metaOf(c: RunnableCase): OracleMeta {
  return { id: c.id, title: c.title, expectedIds: (c.expected || []).map((item) => item.id).filter(Boolean) }
}

/**
 * 执行前补齐「数据型字段」的默认值。
 *
 * 规则：能被配置覆盖的、随时间过期的值，清单里**不写**，在这里从唯一来源补齐。
 * 目前只有范围检索的起止日期（config/params.mjs 的 SEARCH_RANGE，可 SAMPLE_SEARCH_MONTH 覆盖）。
 * 补齐放在入口而不是解释器里，是为了让解释器拿到的 spec 永远是完整的（不必各自判空）。
 */
function withDefaults(spec: { type: string; [key: string]: any }): { type: string; [key: string]: any } {
  spec = resolveCaseData(spec, '运行时断言')
  if (spec.type === 'api.searchRange') {
    return { from: SEARCH_RANGE.from, to: SEARCH_RANGE.to, ...spec }
  }
  return spec
}

/**
 * 执行一条界面用例的语义断言。
 * 传入的必须是 `ui` 夹具；api 夹具会被类型与运行期双重拦下。
 */
export async function runUiAssertion(
  pages: UiOraclePages,
  c: RunnableCase,
  testInfo?: OracleTestInfo
): Promise<void> {
  assertTier(c, 'ui')
  if (assertionRequiresWrite(c.assert) && process.env.ALLOW_WRITE !== '1') {
    if (!testInfo) throw new Error(`${c.id}: 写操作需要 ALLOW_WRITE=1`)
    testInfo.skip(true, `${c.id}: 写操作需要 ALLOW_WRITE=1`)
    return
  }
  // U3：声明了 businessRole 就必须换成该角色的真实账号；没有实现或没有账号都直接失败，
  // 不能用当前的管理员 page 继续跑——那会把权限用例变成「超管能看，所以通过」。
  let scoped = pages
  if (c.businessRole) {
    if (typeof pages.openBusinessRole !== 'function') {
      throw new Error(`${c.id}: 用例声明业务角色 ${c.businessRole}，但当前 UI 夹具不支持业务角色登录`)
    }
    scoped = await pages.openBusinessRole(c.businessRole)
    if (testInfo?.attach && scoped.businessRoleEvidence) {
      await testInfo.attach('business-role', {
        body: JSON.stringify({ caseId: c.id, requiredRole: c.businessRole, ...scoped.businessRoleEvidence }, null, 2),
        contentType: 'application/json'
      }).catch(() => { /* 证据附件失败不能改变断言结论 */ })
    }
  }
  const spec = withDefaults(c.assert)
  const errors = validateAssertion(spec)
  if (errors.length) throw new Error(`${c.id}: ${errors.join('；')}`)
  const handler = handlerOf(c.assert.type) as UiOracleHandler
  await handler(scoped, spec, metaOf(c), testInfo)
}

/** 执行一条接口用例的语义断言 */
export async function runApiAssertion(
  api: ApiOracleClient,
  c: RunnableCase,
  testInfo?: OracleTestInfo
): Promise<void> {
  assertTier(c, 'api')
  const spec = withDefaults(c.assert)
  const errors = validateAssertion(spec)
  if (errors.length) throw new Error(`${c.id}: ${errors.join('；')}`)
  const handler = handlerOf(c.assert.type) as ApiOracleHandler
  await handler(api, spec, metaOf(c), testInfo)
}

/**
 * 端层一致性：清单 tier 与 assert.type 前缀必须相同。
 * check:oracle 已静态校验；这里再校验一次，是为了防止有人在运行时手工构造用例对象绕过检查。
 */
function assertTier(c: RunnableCase, expected: 'ui' | 'api') {
  if (c.tier !== expected) {
    throw new Error(`用例 ${c.id} 的 tier=${c.tier}，却用 ${expected} 夹具执行（用例表与脚本端层不一致）`)
  }
  const prefix = String(c.assert.type).split('.')[0]
  if (prefix !== expected) {
    throw new Error(`用例 ${c.id} 的 assert.type=${c.assert.type} 属于 ${prefix} 端层，与 tier=${c.tier} 不一致`)
  }
}

export { UI_ORACLES, API_ORACLES }
