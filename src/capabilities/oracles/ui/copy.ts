import { expect } from '@playwright/test'
import { shouldBeEmpty } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.copy —— 引导文案准确性。
 *
 * 对应用例：AI-002（P1）
 * 预期要点：
 *   「文案包含科小创/成果查重/智能数据分析/图像生成」 → 逐词命中（不是整段 includes）
 *   「无截断」→ 未开启 line-clamp 且没有溢出隐藏
 * 这是**只校验文案**的用例，标题里的「展示」类关键词不应被要求更多断言；
 * check:assertion-scope 对此有 text 规则，本解释器内的 toContainText 即为其证据。
 */
export async function copy(
  pages: UiOraclePages,
  spec: { scope: 'welcome' | 'composer'; contains: string[]; allowTruncate?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  // 引导文案只存在于首页新对话态；不复位会话会读到聊天页的空区域（AI-002 因此假红过）
  await assistant.gotoHome()

  const target = spec.scope === 'welcome' ? assistant.welcomeCaption : assistant.composer
  await expect(target, `${meta.id} 引导文案区域不可见`).toBeVisible()

  for (const word of spec.contains) {
    await expect(target, `${meta.id} 引导文案缺少「${word}」`).toContainText(word)
  }

  if (!spec.allowTruncate) {
    const clipped = await target.evaluate((el) => {
      const style = getComputedStyle(el)
      const clamp = style.webkitLineClamp && style.webkitLineClamp !== 'none'
      const overflowHidden = style.overflow === 'hidden' && style.textOverflow === 'ellipsis'
      return Boolean(clamp) || overflowHidden || el.scrollHeight > el.clientHeight + 1
    })
    shouldBeEmpty(clipped ? ['文案被截断'] : [], `${meta.id} 引导文案被截断/省略`)
  }
}
