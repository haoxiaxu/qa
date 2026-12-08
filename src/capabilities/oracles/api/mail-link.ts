import { expect } from '@playwright/test'
import { shouldMatch, shouldNotMatch } from '../../assert-strength'
import type { ApiOracleClient } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * api.mailLink —— 商机确认邮件里的链接路由与 recordId 一致性。
 *
 * 对应用例：MARKET-010 / 011（P1）
 * 用例预期：「链接指向 X 模块对应详情」/「recordId 与商机一致」/「不串到 Y 模块」。
 *
 * 旧实现（评审发现的核心问题之一）：
 *   - 用例表写的是邮件链路，spec 里却用 `ui.detail.goto()` 打开详情页，再用 bigram 覆盖率判页面文案
 *     —— 邮件链接这条链路一次都没被验证；
 *   - MARKET-010/011 走同一个 `runMarketCase` 分支，行为完全相同，只是靠 expected 文本的
 *     覆盖率差异「碰巧」区分。
 * 现在：邮件正文由 `opportunityMail` 提供（src/fixtures/mail.ts），断言只做「路由 + recordId」两件事。
 */
const MAIL_LINK = /https?:\/\/[^\s"'<>)]+/g

export async function mailLink(
  api: ApiOracleClient,
  spec: { route: string; expectRecordIdMatch?: boolean; forbidRoute?: string; timeoutMs?: number; recordId?: string },
  meta: OracleMeta
): Promise<void> {
  if (!api.opportunityMail) {
    throw new Error(
      `${meta.id} 缺少邮件通道实现（fixtures 未注入 opportunityMail）。修法：在 src/fixtures/api.ts 里挂上 opportunityMail。`
    )
  }

  const body = await api.opportunityMail({ route: spec.route, recordId: spec.recordId })
  if (!body) {
    // 环境未开通邮箱通道：明确失败并给出修法，而不是静默跳过（否则 MARKET-010/011 永远「绿」）
    throw new Error(
      `${meta.id} 未取到商机确认邮件正文。修法：配置 MAIL_* 环境变量，或提供已归档的邮件样本` +
        '（docs/datasets/mails/）；**不要**用页面断言替代邮件链路断言。'
    )
  }

  const links = [...body.matchAll(MAIL_LINK)].map((m) => m[0])
  expect(links.length, `${meta.id} 邮件正文未包含【点击查看商机详情】链接`).toBeGreaterThan(0)

  const routeLinks = links.filter((url) => new RegExp(spec.route, 'i').test(url))
  shouldMatch(routeLinks[0] ?? links[0], new RegExp(spec.route, 'i'), `${meta.id} 邮件链接未指向「${spec.route}」路由（实际：${links.join(' , ')}）`)

  if (spec.forbidRoute) {
    for (const url of links) {
      shouldNotMatch(url, new RegExp(spec.forbidRoute, 'i'), `${meta.id} 邮件链接串到「${spec.forbidRoute}」路由`)
    }
  }

  if (spec.expectRecordIdMatch && spec.recordId) {
    const target = routeLinks[0] ?? links[0]
    expect(target, `${meta.id} 链接中 recordId 与商机 ${spec.recordId} 不一致（实际：${target}）`).toContain(
      String(spec.recordId)
    )
  }
}
