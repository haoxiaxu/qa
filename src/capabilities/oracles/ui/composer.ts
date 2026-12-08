import { expect } from '@playwright/test'
import { shouldExactCount, shouldAtLeast } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.composer —— 输入区控件完整性。
 *
 * 对应用例：AI-003（P1）
 * 用例预期：「左侧展示【当前能力】下拉」/「输入框展示预置提示词占位」/「右侧展示附件“+”、发送按钮」。
 *
 * 旧实现只断言了输入框可见 + 附件/发送 count>0，漏了用例真正点名的「能力下拉」，
 * 而 check:assertion-scope 又把这条标成「标题承诺缺少断言」——所以不是放宽检查，是补实现。
 */
export async function composer(
  pages: UiOraclePages,
  spec: {
    requireModeSelect?: boolean
    requirePlaceholder?: boolean
    requireUpload?: boolean
    requireSend?: boolean
    /** 下拉里可选的显示值（用例表：「选项为成果查重/智能数据分析/图像生成」） */
    capabilityOptions?: string[]
  },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  await expect(assistant.composerTextarea, `${meta.id} 输入区不可见`).toBeVisible()

  if (spec.requireModeSelect) {
    await expect(assistant.capabilitySelect.first(), `${meta.id} 缺【当前能力】下拉`).toBeVisible()
    // 「下拉存在」≠「下拉有选项」：首页初始态是「请选择」，能力项要点开才看得到，
    // 因此选项文案由外层的能力气泡文案做交叉核对，不在这里点开下拉（点开会挡住发送按钮）。
    if (spec.capabilityOptions?.length) {
      const missing = await assistant.missingBubbles(spec.capabilityOptions)
      expect(missing, `${meta.id} 下拉可选项在首页能力入口中缺：${missing.join('、')}`).toStrictEqual([])
    }
  }

  if (spec.requirePlaceholder) {
    const placeholder = await assistant.composerPlaceholder()
    shouldAtLeast(placeholder.trim().length, 1, `${meta.id} 输入框无预置提示词占位`)
  }

  if (spec.requireUpload) {
    await expect(assistant.uploadButton.first(), `${meta.id} 缺附件「+」入口`).toBeVisible()
  }

  if (spec.requireSend) {
    await expect(assistant.sendButton.first(), `${meta.id} 缺发送按钮`).toBeVisible()
    shouldExactCount(await assistant.sendButton.count(), 1, `${meta.id} 发送按钮数量`)
  }
}
