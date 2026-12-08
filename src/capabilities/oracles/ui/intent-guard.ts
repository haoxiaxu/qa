import { expect } from '@playwright/test'
import { shouldContainText } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const messageOf = (text: string) => String(text || '').replace(/\s+/g, '')

/**
 * ui.intentGuard —— 跨地市未选择去向必须被拦截。
 *
 * 对应用例：MARKET-004（P1）
 * 用例预期：「提示“请选择是否跨地市转化”」/「弹窗不关闭、不跳转」/「不创建商机」。
 *
 * 旧实现把「选择=空」这种情况交给 `runMarketCase` 的同一套流程，而它只在
 * `expected` 命中「未选择.*确定」时才点确定 —— 用例文案换一种写法就变成「什么都不做也算过」。
 * 现在「先点确定 → 校验提示 → 弹窗仍在 → 未跳转 → 未发创建请求」四步都由解释器显式执行。
 */
export async function intentGuard(
  pages: UiOraclePages,
  spec: { outcome: 'normal' | 'crossCity'; action: 'apply' | 'quote'; expectPrompt?: string; expectStayOpen?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { detail } = pages
  await detail.openIntentDialog(spec.outcome, spec.action)

  const urlBefore = detail.url()
  let createdRequest = false
  // 「不创建商机」的唯一可信证据是接口没被调用；只判弹窗可见的话，后端已经落库也看不出来
  const onRequest = (req: { method(): string; url(): string }) => {
    if (req.method() === 'POST' && /opportunit/i.test(req.url())) createdRequest = true
  }
  await detail.watchRequests(onRequest)

  try {
    await detail.confirmWithoutChoice()

    if (spec.expectPrompt) {
      const validation = await detail.dialogValidationText()
      shouldContainText(messageOf(validation), messageOf(spec.expectPrompt), `${meta.id} 未出现必填校验提示「${spec.expectPrompt}」（实际：${validation || '无'}）`)
    }

    if (spec.expectStayOpen !== false) {
      expect(await detail.dialogOpen(), `${meta.id} 未选择去向时弹窗被关闭`).toBe(true)
    }

    expect(detail.url(), `${meta.id} 未选择去向时页面发生跳转`).toBe(urlBefore)
    expect(createdRequest, `${meta.id} 未选择去向却发出了创建商机请求`).toBe(false)
  } finally {
    detail.unwatchRequests()
  }
}

