import { shouldMatch, shouldNotMatch } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.promotionList —— 活动列表字段完整性（1.7-3.4）。
 *
 * 对应用例：PROMOTION-002（P1）
 * 用例预期：「标题、封面、状态、时间非空」/「浏览数/回复数为数字或明确占位」/「【进入活动】按钮可点击」。
 *
 * `fields` 是**字段名**，不是文案：每个字段名的判据写在下面的 FIELD_RULES 里，
 * 加字段 = 加一行规则 + 加一个断言，不在解释器里堆 if。
 */
const FIELD_RULES: Record<string, { label: string; pattern: RegExp }> = {
  title: { label: '标题', pattern: /\S{2,}/ },
  cover: { label: '封面', pattern: /\S/ },
  status: { label: '状态', pattern: /(进行中|未开始|已结束|草稿|发布|下架|状态)/ },
  time: { label: '时间', pattern: /(\d{4}[-/年]\d{1,2}|\d{1,2}[-/月]\d{1,2}|起止|时间)/ },
  stats: { label: '浏览/回复数', pattern: /(浏览|回复|阅读|围观)/ },
  enter: { label: '进入入口', pattern: /(进入活动|活动详情|查看)/ }
}

export async function promotionList(
  pages: UiOraclePages,
  spec: { fields: string[] },
  meta: OracleMeta
): Promise<void> {
  const { promotion } = pages
  await promotion.goto()
  await promotion.activityCardText(0) // 等第一张卡片真的渲染出来

  const text = await promotion.activityCardText(0)

  for (const field of spec.fields) {
    const rule = FIELD_RULES[field]
    if (!rule) {
      throw new Error(
        `${meta.id} 清单里的字段 "${field}" 没有判据。修法：在 src/capabilities/oracles/ui/promotion-list.ts 的 FIELD_RULES 补一行，` +
          '或在清单里改用已有字段（不要让未知字段静默通过）。'
      )
    }
    shouldMatch(text, rule.pattern, `${meta.id} 活动卡片缺少「${rule.label}」或内容为空`)
  }

  if (spec.fields.includes('enter')) {
    shouldMatch(text, FIELD_RULES.enter.pattern, `${meta.id} 活动卡片没有进入入口文案`)
  }

  // 明确的空值形态不许出现在必填字段的位置（「暂无」是占位，不是值）
  shouldNotMatch(
    text.replace(/(浏览|回复)\s*[:：]?\s*0/g, ''),
    /(暂无|--|-)(\s|$)/,
    `${meta.id} 活动卡片存在空占位（暂无/--），必填字段未落值`
  )
}
