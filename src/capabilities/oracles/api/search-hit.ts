import { expect } from '@playwright/test'
import type { OracleMeta } from '../index'
import type { ApiOracleClient } from '../../oracle-context'
import { assertSearchOk, namesOf, rowsOf, SEARCH_PAGE, textOf, totalOf } from './shared'

/**
 * api.searchHit —— 检索命中（精确 / 模糊）。
 *
 * 对应用例：AI-016（P0，名称）/ AI-018（P1，简介）/ AI-022（P1，能力描述）/ AI-025（P1，应用场景）
 * 用例预期：「精确检索返回目标成果」/「模糊检索返回相关成果且字段包含检索词」/「不返回不相关成果」。
 *
 * 旧实现用正则从用例输入里抽检索词（`(?:精确|模糊|简介…)＝“xxx”`），用例表换个措辞就报
 * 「未解析出检索词」；四个「按 X 检索」用例的差别只在 matchField。
 * 现在检索词与字段都在清单里（语料取值见 docs/datasets/ai-keywords.json），解释器只负责判定。
 *
 * 字段口径（2026-12-07 实测）：检索接口每行只有
 * `outcomeName / introduction / belongCompanyNames / marketTags / averageScore / collectionCount / createTime`，
 * 没有独立的「能力描述」「应用场景」字段 —— 这两项在数据模型里并入成果简介/正文，
 * 因此 AI-022 / AI-025 的 matchField 用 introduction，而不是虚构的 capability / scenario。
 */
export async function searchHit(
  api: ApiOracleClient,
  spec: { exact?: string[]; fuzzy?: string[]; matchField?: string; forbidUnrelated?: boolean },
  meta: OracleMeta
): Promise<void> {
  for (const keyword of spec.exact ?? []) {
    const res = await api.market.search({ keywords: [keyword], tagIds: [], sortRule: 0, sortType: 'desc', ...SEARCH_PAGE })
    assertSearchOk(res, meta, `精确检索「${keyword}」`)
    const rows = rowsOf(res)
    const hit = rows.some((row) => namesOf(row).includes(keyword) || textOf(row, spec.matchField).includes(keyword))
    expect(hit, `${meta.id} 精确检索「${keyword}」结果中未命中该成果（返回 ${rows.length} 条，总数 ${totalOf(res)}）`).toBe(true)
  }

  for (const keyword of spec.fuzzy ?? []) {
    const res = await api.market.search({ keywords: [keyword], tagIds: [], sortRule: 0, sortType: 'desc', ...SEARCH_PAGE })
    assertSearchOk(res, meta, `模糊检索「${keyword}」`)
    const rows = rowsOf(res)
    expect(
      rows.length,
      `${meta.id} 模糊检索「${keyword}」未返回任何结果（该语料在库内已无命中，属语料漂移而非产品缺陷：` +
        '请更新 docs/datasets/ai-keywords.json 的 fuzzy 样本）'
    ).toBeGreaterThan(0)

    const matched = rows.filter((row) => textOf(row, spec.matchField).includes(keyword))
    expect(
      matched.length,
      `${meta.id} 模糊检索「${keyword}」的结果均未在${spec.matchField ?? '任意文本字段'}命中检索词（返回 ${rows.length} 条）`
    ).toBeGreaterThan(0)

    if (spec.forbidUnrelated) {
      const ratio = matched.length / rows.length
      expect(
        ratio,
        `${meta.id} 检索「${keyword}」返回过多不相关成果（命中 ${matched.length}/${rows.length}）`
      ).toBeGreaterThanOrEqual(0.5)
    }
  }
}
