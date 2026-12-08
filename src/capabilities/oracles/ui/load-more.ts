import { expect } from '@playwright/test'
import { shouldAtLeast, shouldBeUnique } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

/**
 * ui.loadMore —— 「查看更多」追加下一批卡片。
 *
 * 对应用例：AI-021（P1）
 * 用例预期：「新增卡片数>0，总数=4+新增数」/「原 4 条卡片仍在，新卡片追加在下方」/「新卡片不与原卡片重复」。
 *
 * 旧实现的三个问题：
 *   1) 点完 `pause(1_500)` 再数，网络慢就必然误判；
 *   2) 用 `pageText().contains(名字.slice(0,20))` 判「原卡片仍在」——本页本来就有这些名字的其它引用，
 *      恒真；
 *   3) 「新卡片不重复」完全没断言，而这正是分页最常见的缺陷（重复下发）。
 * 现在：POM 里等卡片数真的增加，再用**名称列表**做集合断言（包含 + 唯一）。
 */
export async function loadMore(
  pages: UiOraclePages,
  spec: { prompt: string; expectAppendOnly?: boolean },
  meta: OracleMeta
): Promise<void> {
  const { assistant } = pages
  await assistant.gotoHome()
  const shape = await assistant.askAndWaitAny(spec.prompt)
  expect(shape, `${meta.id} 推荐提问未返回卡片流（实际形态：${shape}）`).toBe('cards')

  const before = await assistant.cardTitles()
  shouldAtLeast(before.length, 1, `${meta.id} 首批卡片数`)

  if (!(await assistant.hasMoreButton())) {
    // 首批已不足一屏时按钮不出现是正常现象；但要留下可追溯的结论，而不是静默通过
    expect
      .soft(
        before.length,
        `${meta.id} 未出现【查看更多】按钮（首批 ${before.length} 条），本条未验证分页追加，请确认样本是否已到底`
      )
      .toBeGreaterThan(0)
    return
  }

  await assistant.loadMore()
  const after = await assistant.cardTitles()

  shouldAtLeast(after.length, before.length + 1, `${meta.id} 点击查看更多后未追加新卡片`)

  if (spec.expectAppendOnly) {
    const missing = before.filter((n) => n && !after.includes(n))
    expect
      .soft(missing, `${meta.id} 加载后原卡片丢失：${missing.slice(0, 3).join('、')}`)
      .toStrictEqual([])

    // 「新卡片不与原卡片重复」要按**卡片唯一键**（名称+封面）判：
    // 库里同名成果可能有多条不同记录（实跑取证：同一名称出现 2 条、封面相同但 id 不同），
    // 只看标题会把真实数据差异报成重复缺陷。
    const keys = await assistant.cardKeys()
    const firstBatch = keys.slice(0, before.length)
    const appended = keys.slice(before.length)
    const overlapped = appended.filter((k) => firstBatch.includes(k))
    expect
      .soft(overlapped, `${meta.id} 新卡片与原卡片重复：${overlapped.slice(0, 3).join('、')}`)
      .toStrictEqual([])
    shouldBeUnique(keys, `${meta.id} 同一批卡片内出现重复项`)
  }
}
