import { expect } from '@playwright/test'
import type { OracleMeta } from '../index'
import type { ApiOracleClient } from '../../oracle-context'
import { assertSearchOk, namesOf, rowsOf, SEARCH_PAGE, totalOf } from './shared'
import { monotonicViolations, sortValueOf } from './sorting'

/**
 * 排序规则档位 → 期望排序字段（1.8.1 实测，2026-12-07）。
 *
 * 用例表写了五档「匹配度/相关度/评分/收藏数/上架时间」，接口只接受三个 sortRule，
 * 且三档的语义与用例表并不一一对应 —— 三个关键词（全量 / 5G / AI）各跑一遍的结论：
 *
 *   sortRule=0「匹配度」→ 实际按 updateTime 降序，**与 averageScore 无关**
 *       （keyword=5G 前三条 averageScore = 0, 0, 4.09，按分数完全无序）
 *   sortRule=1「相关度」→ averageScore 降序 ✓
 *   sortRule=2「评分」  → 实际按 collectionCount 降序，**与 averageScore 无关**
 *   sortRule=3/4        → code=10001「排序规则不正确」，即「收藏数」「上架时间」两档不可达
 *
 * ══ 已确认的产品缺陷（DEF-AI-SORT-01 / 02）══
 *
 * 需求 1.8.1 第 24 行要求「按匹配度、相关度、评分、收藏数、上架时间排序」共 5 档：
 *   - 「收藏数」「上架时间」两档**根本不可达**（sortRule=3/4 返回 10001）—— DEF-AI-SORT-01
 *   - sortRule=0「匹配度」并未按匹配度排序（实测按 updateTime）—— DEF-AI-SORT-01
 *   - sortRule=2「评分」实际按收藏数排序（评分序列 4.7/4.6/4.4/2.83/3.98 无序，
 *     收藏数序列 9/7/6/5/5 严格降序）—— DEF-AI-SORT-02
 *   - 附带：sortType 参数被忽略（asc/desc 返回同一序列）—— DEF-AI-SORT-02
 *
 * 这套映射记录的是**产品当前行为**，断言按它写才能真红真绿。档位归位与否由产品决策，
 * 不在断言里替产品做假设 —— 否则用例会恒红（等一个不存在的档位）或恒绿（不验证排序）。
 * 复现脚本：_tmp/probe-sort-map.mjs、_tmp/probe-sort-zero.mjs。
 */
export const SORT_RULE_FIELD: Readonly<Record<number, string>> = Object.freeze({
  0: 'updateTime',
  1: 'averageScore',
  2: 'collectionCount'
})

/** 接口接受的 sortRule 取值域（3/4/99 一律 10001） */
export const SORT_RULES_SUPPORTED: readonly number[] = Object.freeze([0, 1, 2])

/**
 * 解析用例声明的排序字段。
 *
 * `field: 'sortKey'` 是给「多档切换」用例（AI-019）的简写：字段取决于当前 sortRule，
 * 由 SORT_RULE_FIELD 决定。写具体字段名时按字面量比较。
 * 档位未登记返回 undefined，由调用方判定失败（不静默跳过排序检查）。
 */
export function sortFieldFor(rule: number, field?: string): string | undefined {
  if (!field) return undefined
  return field === 'sortKey' ? SORT_RULE_FIELD[rule] : field
}

type SortSpec = {
  keyword: string
  rules: number[]
  field?: string
  descending?: boolean
  stable?: boolean
  rejectInvalid?: boolean
}

async function searchOnce(api: ApiOracleClient, keyword: string, sortRule: number, descending: boolean) {
  return api.market.search({
    keywords: [keyword],
    tagIds: [],
    sortRule,
    sortType: descending ? 'desc' : 'asc',
    ...SEARCH_PAGE
  })
}

/**
 * 取一回结果，校验「链路通 + 有数据 + 排序字段可取」，返回排序键列。
 *
 * updateTime 允许缺值：1.8.1 部分成果从未被更新过，该字段为 null（实测首页 16 行里
 * keyword="工业"时 4 行为空）。缺值不等于缺陷，只在有值的行之间判单调 ——
 * 但「全部缺值」会让排序无法验证，那种情况必须失败而不是空过。
 */
async function keysOf(
  api: ApiOracleClient,
  keyword: string,
  sortRule: number,
  field: string,
  descending: boolean,
  meta: OracleMeta
): Promise<{ values: Array<number | undefined>; names: string[] }> {
  const res = await searchOnce(api, keyword, sortRule, descending)
  assertSearchOk(res, meta, `sortRule=${sortRule}`)
  const rows = rowsOf(res)
  expect(
    rows.length,
    `${meta.id} sortRule=${sortRule} 未返回结果，排序无从验证` +
      `（keyword=${keyword}，总数 ${totalOf(res)}）。库内已无语料时请更新 docs/datasets/ai-keywords.json`
  ).toBeGreaterThan(0)

  const values = rows.map((row) => sortValueOf(row, field))
  const present = values.filter((v) => v !== undefined)
  expect(
    present.length,
    `${meta.id} sortRule=${sortRule} 的 ${rows.length} 条结果全取不到排序字段「${field}」。` +
      '接口若改了字段名，请同步 src/capabilities/oracles/api/sorting.ts 与 SORT_RULE_FIELD'
  ).toBeGreaterThan(0)

  return { values, names: rows.map(namesOf) }
}

/**
 * 单调性判定会跳过空值，这里先剥掉空值再交给 monotonicViolations，
 * 保证「违规下标」能对回原始行号。
 */
function violationsSkippingNulls(values: Array<number | undefined>, descending: boolean): number[] {
  const kept = values.map((v, i) => ({ v, i })).filter((x) => x.v !== undefined)
  const local = monotonicViolations(
    kept.map((x) => x.v),
    descending
  )
  return local.map((idx) => kept[idx].i)
}

/** 逐档校验：字段可达 + 单调 + （可选）重复调用稳定 */
async function checkRules(api: ApiOracleClient, spec: SortSpec, meta: OracleMeta): Promise<void> {
  const descending = spec.descending !== false

  for (const rule of spec.rules) {
    expect(
      SORT_RULES_SUPPORTED.includes(rule),
      `${meta.id} sortRule=${rule} 不在接口支持域 ${SORT_RULES_SUPPORTED.join('/')} 内（3/4 返回 10001，` +
        '见 DEF-AI-SORT-01）。用例应声明一个**存在的**排序档位，而不是猜编号'
    ).toBe(true)

    const field = sortFieldFor(rule, spec.field)
    if (!field) continue

    const { values, names } = await keysOf(api, spec.keyword, rule, field, descending, meta)
    const bad = violationsSkippingNulls(values, descending)
    const shown = values.filter((v) => v !== undefined).slice(0, 5)
    expect(
      bad,
      `${meta.id} sortRule=${rule} 未按「${field}」${descending ? '降序' : '升序'}排列：` +
        `第 ${bad.slice(0, 5).join('、')} 条违规（前 5 个非空值 ${shown.join(',')}）`
    ).toStrictEqual([])

    if (spec.stable) {
      const again = await keysOf(api, spec.keyword, rule, field, descending, meta)
      expect(again.names, `${meta.id} sortRule=${rule} 两次调用结果顺序不一致（排序不稳定）`).toStrictEqual(names)
    }
  }
}

/**
 * api.searchSort —— 多档排序切换 + 非法值（AI-019）。
 *
 * 用例预期：「切到各排序后结果按对应字段有序」/「相同值保持稳定次序」/「非法排序值返回参数错误」。
 *
 * 旧实现只调 sortRule=0/1/2、判 code=0、再调一次比对名称列表 —— 后端完全不排序也会通过。
 * 现在按字段取键核对单调性，排序失效会真红。
 */
export async function searchSort(api: ApiOracleClient, spec: SortSpec, meta: OracleMeta): Promise<void> {
  await checkRules(api, spec, meta)

  if (spec.rejectInvalid) {
    // 3/4 正是用例表里「收藏数」「上架时间」两档的编号，一并验证它们被显式拒绝
    for (const invalid of [3, 4, 99]) {
      const res = await searchOnce(api, spec.keyword, invalid, true)
      expect(
        res.status >= 400 || res.body?.code !== 0,
        `${meta.id} 非法 sortRule=${invalid} 未被拒绝（HTTP ${res.status} / code ${res.body?.code}）：` +
          '「非法排序值返回参数错误，不静默忽略」这一条预期不成立'
      ).toBe(true)
    }
  }
}

/**
 * api.searchRankRule —— 单档排序规则（AI-029 ~ AI-033）。
 *
 * `rules` 是「档位 → 期望排序字段」映射，例如 `{ "1": ["averageScore"] }`。
 * 与 searchSort 分开的理由：单档用例要表达的正是**某档位应落到哪个字段**
 * （「相关度」在返回结构里没有同名字段，只能用 averageScore 表达），
 * 而 `field: 'sortKey'` 那种「按档位推断」的简写适合多档切换。
 */
export async function searchRankRule(
  api: ApiOracleClient,
  spec: { keyword: string; rules: Record<string, string[]>; descending?: boolean },
  meta: OracleMeta
): Promise<void> {
  const descending = spec.descending !== false
  const entries = Object.entries(spec.rules)
  expect(entries.length, `${meta.id} rules 为空，没有任何排序档位需要校验`).toBeGreaterThan(0)

  for (const [rawRule, fields] of entries) {
    const rule = Number(rawRule)
    expect(
      SORT_RULES_SUPPORTED.includes(rule),
      `${meta.id} sortRule=${rawRule} 不在接口支持域 ${SORT_RULES_SUPPORTED.join('/')} 内`
    ).toBe(true)
    expect(fields.length, `${meta.id} sortRule=${rawRule} 未声明期望排序字段`).toBeGreaterThan(0)

    for (const field of fields) {
      const { values } = await keysOf(api, spec.keyword, rule, field, descending, meta)
      const bad = violationsSkippingNulls(values, descending)
      const shown = values.filter((v) => v !== undefined).slice(0, 5)
      expect(
        bad,
        `${meta.id} sortRule=${rawRule} 未按「${field}」${descending ? '降序' : '升序'}排列：` +
          `第 ${bad.slice(0, 5).join('、')} 条违规（前 5 个非空值 ${shown.join(',')}）`
      ).toStrictEqual([])
    }
  }
}
