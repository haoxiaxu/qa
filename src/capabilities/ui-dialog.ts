/**
 * 「意向确认弹窗」的共享断言（成果详情页 / 集市 / 推广三处共用同一 Teleport 组件）。
 *
 * 为什么抽到 capabilities 而不是 page：
 *   同一份弹窗契约在 r180-market 与 fair-routing 两个 spec 里各写了一遍（标题、正文两段语义、
 *   取消/确定按钮、跨地市单选组与两个选项的去向说明），共 30 余处断言。改一次文案要改两个文件，
 *   且两处对「普通成果不该出现单选组」的判定口径已经悄悄分叉。
 *
 * 约定：
 *   1) 入参是**定位器集合**，不是 page 对象——capabilities 不依赖 src/pages，避免分层倒挂；
 *      定位器由 OutcomeDetailPage.dialogParts 提供，DOM 细节仍留在页面层。
 *   2) 全部 expect.soft：弹窗内容属于「一次跑完拿完整缺口」的范畴；「弹窗是否弹出」的硬断言
 *      仍由 OutcomeDetailPage.openApplyDialog 负责。
 */
import { expect, type Locator } from '@playwright/test'

export interface IntentDialogParts {
  root: Locator
  title: Locator
  message: Locator
  cancel: Locator
  confirm: Locator
  radioGroup: Locator
  yes: Locator
  no: Locator
}

const normalMessage = [/成果引入申请/, /储备商机/]
/**
 * 跨地市分支正文：产品实际文案是「…的引入申请，请先确认本商机是否为跨地市转化…」，
 * 没有「成果引入申请」与「储备商机」两个词。原先两分支共用 normalMessage，
 * 会把「弹窗正确弹出」判成失败——这是断言口径错误，不是产品缺陷。
 */
const crossCityMessage = [/引入申请/, /跨地市转化/]

/**
 * 意向确认弹窗的内容契约。
 * @param kind normal=普通成果（只有取消/确定）；crossCity=分公司自主成果（多一组「是否跨地市」单选）
 */
export async function expectIntentDialog(
  parts: IntentDialogParts,
  kind: 'normal' | 'crossCity',
  hint = '意向确认弹窗'
): Promise<void> {
  await expect.soft(parts.root, `${hint}未弹出`).toBeVisible()
  await expect.soft(parts.title, `${hint}标题`).toHaveText('提 示')
  for (const pattern of kind === 'crossCity' ? crossCityMessage : normalMessage) {
    await expect.soft(parts.message, `${hint}正文应命中 ${pattern}`).toContainText(pattern)
  }
  await expect.soft(parts.cancel, `${hint}缺取消按钮`).toBeVisible()
  await expect.soft(parts.confirm, `${hint}缺确定按钮`).toBeVisible()

  if (kind === 'crossCity') {
    await expect.soft(parts.radioGroup, `${hint}缺「是否跨地市转化」单选组`).toBeVisible()
    await expect.soft(parts.message, `${hint}正文未提示跨地市转化`).toContainText(/跨地市转化/)
    await expect.soft(parts.no, `${hint}缺「否 · 同地市/本地转化」`).toBeVisible()
    await expect.soft(parts.yes, `${hint}缺「是 · 跨地市转化」`).toBeVisible()
    await expect.soft(parts.no, `${hint}「否」未说明进入商机管理`).toContainText(/商机管理/)
    await expect.soft(parts.yes, `${hint}「是」未说明进入分公司自主成果转化`).toContainText(/分公司自主成果转化/)
  }
}

/** 普通成果必须**没有**跨地市单选组与选项（避免把「弹窗出现」误判为「分流已实现」） */
export async function expectNoCrossCityChoice(parts: IntentDialogParts, hint = '普通成果'): Promise<void> {
  await expect.soft(parts.radioGroup, `${hint}不应出现跨地市单选组`).toHaveCount(0)
  await expect.soft(parts.root.getByRole('radio'), `${hint}不应出现跨地市选项`).toHaveCount(0)
}

/** 取消后弹窗必须关闭 */
export async function expectIntentDialogClosed(parts: IntentDialogParts, hint = '意向确认弹窗'): Promise<void> {
  await expect.soft(parts.root, `${hint}未关闭`).toBeHidden({ timeout: 8_000 })
}
