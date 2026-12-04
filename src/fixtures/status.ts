import { test } from '@playwright/test'
import { allowWrite } from '../config/env'

/**
 * 挂起/跳过必须有明确语义，避免把「产品未实现」「样本缺失」「定位器失效」混成一个 fixme。
 *
 * 语义 → Playwright 结果 → 门禁口径 的对应关系（改这里必须同步 docs/known-skips-<version>.json
 * 的 category，scripts/validate-ledger.mjs 会校验一致性）：
 *
 * | 方法             | Playwright | 门禁里的 category      | 含义                                   |
 * |------------------|------------|------------------------|----------------------------------------|
 * | outOfScope       | skip       | out-of-scope           | 需求/版本范围明确不做                  |
 * | missingSample    | skip       | sample                 | 数据前置不满足，换样本后应自动转执行   |
 * | envBlocked       | skip       | env                    | 环境/账号/权限阻塞                     |
 * | notImplemented   | fixme      | requirement-gap        | 需求要做、当前未实现（属产品缺口）     |
 * | locatorBroken    | fixme      | locator-drift          | 入口存在但定位器待修（属测试资产问题） |
 * | knownDefect      | fail       | knownDefects / failures| 已复现缺陷，断言写满不弱化             |
 *
 * 为什么 notImplemented / locatorBroken 必须是 fixme 而不是 skip：
 *   skip 表示「本轮没测」，fixme 表示「该测但测不了」。若把产品未实现写成 skip，
 *   台账上它和「写操作未授权」长得一样，看板无法区分「缺口」与「本轮不跑」，
 *   缺口也就永远不会被顶到发布决策面前。
 *
 * 本期承诺存在、且不属于以上任一类的入口，找不到时应当直接断言失败，不得调用本文件。
 */
export const blocked = {
  outOfScope(reason: string, requirement?: string) {
    test.skip(true, `[版本范围外] ${reason}${requirement ? `（${requirement}）` : ''}`)
  },
  notImplemented(reason: string, requirement?: string) {
    test.fixme(true, `[未实现·需求缺口] ${reason}${requirement ? `（${requirement}）` : ''}`)
  },
  missingSample(reason: string) {
    test.skip(true, `[样本缺失] ${reason}`)
  },
  envBlocked(reason: string) {
    test.skip(true, `[环境阻塞] ${reason}`)
  },
  locatorBroken(reason: string) {
    test.fixme(true, `[定位器失效] ${reason}`)
  },
  knownDefect(id: string, reason: string, reviewBy = '下个版本评审') {
    test.fail(true, `[已知缺陷 ${id}] ${reason}；复查：${reviewBy}`)
  }
}

/**
 * 写操作守卫的唯一实现。
 *
 * 原来 AIQ-01 / AC-05 / MKT-03 / MKT-04 各自手写一遍
 * `test.skip(process.env.ALLOW_WRITE !== '1', '...')`，提示语与判断散在四处。
 * 现在统一到这里，并保证 reason 前缀固定，便于台账 category=write-guard 的自动核对。
 */
export function requireWritePermission(note: string) {
  test.skip(!allowWrite(), `[写操作未授权] ${note}；置 ALLOW_WRITE=1 才执行`)
}
