import { expect } from '@playwright/test'
import { shouldContainText } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.intentDialog —— 意向确认弹窗的内容契约。
 *
 * 对应用例：MARKET-001 / 002 / 003 / 008（P0/P1）
 * 用例预期：标题「提 示」、正文含引入申请/储备商机（跨地市分支为跨地市转化）、
 *           取消/确定按钮、跨地市单选组与两个去向说明、普通成果无单选组、
 *           查看报价不得直接展示报价单。
 *
 * 旧实现在 spec 里直接拿 `ui.detail.dialogParts` 调 `expectIntentDialog`，
 * 且「普通 or 跨地市」由 spec 手写常量、入口路径由 spec 手传 —— 用例表说什么，spec 就得改一遍。
 * 现在 outcome/action 是清单字段，解释器自己决定路径与控件。
 */
const messageOf = (text: string) => String(text || '').replace(/\s+/g, '')

export async function intentDialog(
  pages: UiOraclePages,
  spec: {
    outcome: 'normal' | 'crossCity'
    action: 'apply' | 'quote'
    expectTitle?: string
    expectMessage?: string[]
    expectButtons?: string[]
    expectRadioGroup?: string
    optionTexts?: { yes: string; no: string }
    forbidCrossCityChoice?: boolean
    confirmEnabled?: boolean
    expectCrossCityHint?: boolean
    forbidQuoteSheet?: boolean
  },
  meta: OracleMeta
): Promise<void> {
  const { detail } = pages
  const parts = detail.dialogParts
  await detail.openIntentDialog(spec.outcome, spec.action)

  await expect.soft(parts.root, `${meta.id} 意向确认弹窗未弹出`).toBeVisible()

  if (spec.expectTitle) {
    await expect.soft(parts.title, `${meta.id} 弹窗标题应为「${spec.expectTitle}」`).toHaveText(spec.expectTitle)
  }

  if (spec.expectMessage?.length) {
    const message = messageOf(await parts.message.innerText().catch(() => ''))
    for (const word of spec.expectMessage) {
      shouldContainText(message, messageOf(word), `${meta.id} 弹窗正文缺少「${word}」（实际：${message || '空'}）`)
    }
  }

  if (spec.expectButtons?.length) {
    for (const label of spec.expectButtons) {
      // 取消/确定有专门的部件；其它按钮按弹窗内文案定位（由页面对象提供，不在此写选择器）
      const target = label === '取消' ? parts.cancel : label === '确定' ? parts.confirm : detail.dialogButton(label)
      await expect.soft(target, `${meta.id} 弹窗缺「${label}」按钮`).toBeVisible()
    }
  }

  if (spec.outcome === 'crossCity') {
    await expect.soft(parts.radioGroup, `${meta.id} 跨地市成果缺「是否跨地市转化」单选组`).toBeVisible()
    await expect.soft(parts.yes, `${meta.id} 缺「是 · 跨地市转化」`).toBeVisible()
    await expect.soft(parts.no, `${meta.id} 缺「否 · 同地市」`).toBeVisible()
  }

  if (spec.expectRadioGroup) {
    const groupText = messageOf(await detail.dialogRadioGroupText())
    // 软断言：失败信息里同时给出实际文案，便于区分「文案改了」与「单选组没渲染」
    expect
      .soft(groupText, `${meta.id} 单选组未包含「${spec.expectRadioGroup}」（实际：${groupText || '空'}）`)
      .toContain(messageOf(spec.expectRadioGroup))
  }

  if (spec.optionTexts) {
    await expect.soft(parts.yes, `${meta.id}「是」未写明去向「${spec.optionTexts.yes}」`).toContainText(spec.optionTexts.yes)
    await expect.soft(parts.no, `${meta.id}「否」未写明去向「${spec.optionTexts.no}」`).toContainText(spec.optionTexts.no)
  }

  if (spec.forbidCrossCityChoice) {
    // 普通成果出现「是/否」单选组会把「弹窗正确弹出」误判成「分流已实现」，是评审里点名的反向断言
    await expect.soft(parts.radioGroup, `${meta.id} 普通成果不应出现跨地市单选组`).toHaveCount(0)
    await expect.soft(detail.dialogRadios(), `${meta.id} 普通成果不应出现跨地市选项`).toHaveCount(0)
  }

  if (spec.confirmEnabled) {
    expect(await detail.confirmEnabled(), `${meta.id} 普通成果的确定按钮应直接可点`).toBe(true)
  }

  if (spec.expectCrossCityHint) {
    const message = messageOf(await parts.message.innerText().catch(() => ''))
    expect(message, `${meta.id} 报价弹窗正文未提示跨地市转化（实际：${message || '空'}）`).toContain(
      messageOf('跨地市转化')
    )
  }

  if (spec.forbidQuoteSheet) {
    expect(await detail.quoteSheetVisible(), `${meta.id} 查看报价直接展示了报价单（应先意向确认）`).toBe(false)
  }
}
