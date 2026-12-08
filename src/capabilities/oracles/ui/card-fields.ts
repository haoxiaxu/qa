import { expect } from '@playwright/test'
import { shouldAtLeast, shouldBeEmpty } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'
import type { OutcomeCardField } from '../../../pages/ai-assistant.page'

/**
 * ui.cardFields —— 推荐卡片字段完整性。
 *
 * 对应用例：AI-013（P0）
 * 用例预期：「封面图可见且带甄选角标与评分」/「名称、简介、所属组织均非空」/「标签≥1 个，收藏数控件可识别」。
 *
 * 旧实现在 `case-oracle.ts` 的 switch 里**没有对应分支**（`search.cardFields` 落到 default 直接 throw），
 * 这条 P0 用例长期不可执行。现在按 spec.fields 逐字段判定，一次跑完给出完整缺口清单。
 */
export async function cardFields(
  pages: UiOraclePages,
  spec: { prompt: string; fields: OutcomeCardField[] },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  const shape = await assistant.askAndWaitAny(spec.prompt)
  expect(shape, `${meta.id} 推荐提问未返回卡片流，字段完整性无从验证（实际形态：${shape}）`).toBe('cards')

  shouldAtLeast(await assistant.outcomeCards.count(), 1, `${meta.id} 成果卡片数`)

  const missing: string[] = []
  const empty: string[] = []
  for (const field of spec.fields) {
    const visible = await assistant.isCardFieldVisible(0, field)
    if (!visible) {
      missing.push(field)
      continue
    }
    const text = await assistant.cardFieldText(0, field)
    // 封面/收藏数是控件，没有文案，只要求「可见」；其余字段必须有非空文案
    if (field === 'cover' || field === 'favorite') continue
    if (!text.trim()) empty.push(field)
  }

  shouldBeEmpty(missing, `${meta.id} 首张卡片缺失字段`)
  shouldBeEmpty(empty, `${meta.id} 首张卡片字段文案为空`)

  if (spec.fields.includes('tags')) {
    const tags = await assistant.cardFieldText(0, 'tags')
    shouldAtLeast(tags.length ? 1 : 0, 1, `${meta.id} 卡片标签个数`)
  }
  if (spec.fields.includes('favorite')) {
    const count = await assistant.favoriteCount(0)
    shouldAtLeast(Number.isFinite(count) ? 1 : 0, 1, `${meta.id} 收藏数控件不可识别（未解析到数字）`)
  }
}
