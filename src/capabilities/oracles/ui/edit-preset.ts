import { expect } from '@playwright/test'
import { shouldBeOneOf, shouldMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.editPreset —— 编辑预置提示词后发送。
 *
 * 对应用例：AI-009（P1）
 * 用例预期：「预置词可编辑」/「编辑后发送按修改内容执行」/「回复体现修改后的意图」。
 *
 * 旧实现把「编辑后的内容」写死成 `'质检场景下如何做成果查重'`（与预置词毫无关系），
 * 再用「页面文本长度 > 20」判通过：既看不出改了什么，也无法证明回复跟随了修改。
 * 现在改成「预置词 + 用例给的追加语」，并在回复正文里核对追加语确实被 AI 采纳。
 */
export async function editPreset(
  pages: UiOraclePages,
  spec: { bubble: string; append: string; expectReplyText?: string },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  await assistant.openMode(spec.bubble as '成果查重' | '智能数据分析' | '图像生成')

  const preset = await assistant.composerInputValue()
  expect(preset.trim().length, `${meta.id} 点「${spec.bubble}」后未带入预置提示词（前置条件不成立）`).toBeGreaterThan(0)

  const edited = `${preset.trim()}\n${spec.append}`
  await assistant.editComposer(edited)
  expect((await assistant.composerInputValue()).trim(), `${meta.id} 预置提示词不可编辑`).toBe(edited.trim())

  await assistant.send()
  const shape = await assistant.waitFirstReply()
  shouldBeOneOf(shape, ['cards', 'analysis'] as const, `${meta.id} 编辑后发送未出现任何结果形态`)

  const needle = spec.expectReplyText || spec.append
  const reply = await assistant.replyText()
  shouldMatch(reply, new RegExp(escapeRegExp(needle)), `${meta.id} 回复未体现修改内容「${needle}」`)
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
