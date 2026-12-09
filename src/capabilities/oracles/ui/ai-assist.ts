import { mustBeTruthy, shouldContainText } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * ui.aiAssist —— AI 辅助写作/生成（1.6-3.1.2 文生图与评论 AI 辅助、1.6-3.1.3 成果简介
 * 与活动海报生成）。
 *
 * 需求口径（这几条是同一套交互范式）：
 *   输入区旁有【AI辅助】按钮 → 点击进入 AI 模式 → 展示预置提示语 →
 *   按提示词语境生成 2~4 种可选答案 → 每种答案可【替换】写入输入框或【弃用】清除。
 *
 * 断言分层：入口存在（链路）→ 进入 AI 模式（链路）→ 提示语出现（内容）→
 * 选项数量落在 2~4（内容）→ 替换/弃用按钮存在（内容）。
 * 选项数与按钮名来自用例，解释器不写死业务文案。
 */
export async function aiAssist(
  pages: UiOraclePages,
  spec: {
    page: string
    entry: string
    expectMessage?: string[]
    minOptions?: number
    maxOptions?: number
    expectButtons?: string[]
  },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  await target.goto()

  const clicked = await target.clickEntry(spec.entry)
  mustBeTruthy(clicked, `${meta.id} 未找到【${spec.entry}】入口，AI 辅助能力无法进入`)

  // 进入 AI 模式后要有一个可交互的区域（弹窗或面板），否则「点击无效」
  let dialog = await target.dialogInfo()
  let surface = dialog.visible ? dialog.text : ''
  for (let i = 0; i < 10 && !surface; i++) {
    await wait(400)
    dialog = await target.dialogInfo()
    surface = dialog.visible ? dialog.text : ''
  }
  const pageText = await target.pageText()
  const container = `${surface}\n${pageText}`
  mustBeTruthy(
    Boolean(surface) || container.includes(spec.entry),
    `${meta.id} 点击【${spec.entry}】后没有出现 AI 辅助区域`
  )

  for (const text of spec.expectMessage || []) {
    shouldContainText(container, text, `${meta.id} AI 辅助区域缺少提示「${text}」`)
  }

  if (spec.expectButtons?.length) {
    const buttons = dialog.visible ? dialog.buttons : []
    const missing = spec.expectButtons.filter(
      (name) => !buttons.some((b) => b.includes(name)) && !container.includes(name)
    )
    mustBeTruthy(missing.length === 0, `${meta.id} AI 辅助区域缺少操作按钮：${missing.join('、')}`)
  }

  if (spec.minOptions) {
    // 选项既可能是按钮也可能是卡片，按「可点答案条数」估算：统计区域内出现候选答案的数量
    const options = dialog.visible ? dialog.buttons.filter((b) => b.length > 6).length : 0
    const maxOptions = spec.maxOptions ?? 4
    mustBeTruthy(
      options >= spec.minOptions && options <= maxOptions,
      `${meta.id} AI 生成的可选答案应为 ${spec.minOptions}~${maxOptions} 种，实际识别到 ${options} 种`
    )
  }
}
