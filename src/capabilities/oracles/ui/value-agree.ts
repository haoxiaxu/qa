import { mustBeTruthy, shouldAgree } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

/** 「210 次」「1,024」「88.5%」→ 数字；取不到返回 null（区分「0」和「没取到」） */
const toNumber = (raw: string | undefined): number | null => {
  if (raw === undefined || raw === null) return null
  const matched = String(raw).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  return matched ? Number(matched[0]) : null
}

/** 指标名匹配：页面上的标签常带单位或修饰，用双向包含兜住 */
const findKey = (values: Record<string, string>, metric: string): string | undefined =>
  Object.keys(values).find((label) => label.includes(metric) || metric.includes(label))

/**
 * ui.valueAgree —— 同一份数据在两个地方必须对得上。
 *
 * 这是需求评审里最容易被漏掉、上线后最容易被投诉的一类：看板写「总浏览量 210」，
 * 活动列表逐行加起来是 186；集市排名「数量」与推广排名「数量」对不上。
 * 单看任一页面都是对的，只有交叉核对才暴露。
 *
 * 两种对照方式：
 *   - table-sum：页面指标 = 同页/另一页表格某列求和（如 看板总浏览量 = 活动列表浏览量之和）
 *   - other-page：两个页面上的同名指标相等（如 集市与推广的组织数量）
 *
 * 判定用 shouldAgree，失败信息会带两侧来源标签，一眼能看出是哪边错。
 */
export async function valueAgree(
  pages: UiOraclePages,
  spec: {
    page: string
    /** 主指标名，如「总浏览量」 */
    metric: string
    /** 对照方式 */
    against: 'table-sum' | 'other-page' | 'text-count'
    /** against=text-count：在页面文本里统计该标记的出现次数（如「进入活动」= 活动卡片数） */
    marker?: string
    /** against=text-count：统计所在页；缺省同 page */
    countPage?: string
    /** against=table-sum：求和的表格所在页；缺省同 page */
    sumPage?: string
    /** against=table-sum：表格表头关键字 */
    table?: string[]
    /** against=table-sum：参与求和的列名 */
    column?: string
    /** against=other-page：另一页 */
    otherPage?: string
    /** against=other-page：另一页上的指标名；缺省同 metric */
    otherMetric?: string
    /** 允许的误差（四舍五入、分页截断等），默认 0 */
    tolerance?: number
  },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  await target.goto()

  const values = await target.boardMetrics()
  const key = findKey(values, spec.metric)
  mustBeTruthy(key, `${meta.id} 页面「${spec.page}」上没有指标「${spec.metric}」（取到：${Object.keys(values).join('、') || '(无)'}）`)
  const primary = toNumber(values[key!])
  mustBeTruthy(primary !== null, `${meta.id} 指标「${spec.metric}」的取值「${values[key!]}」不是数字`)

  let compared: number | null = null
  let sourceA = `「${spec.page}」页指标「${spec.metric}」`
  let sourceB = ''

  if (spec.against === 'table-sum') {
    mustBeTruthy(spec.column, `${meta.id} against=table-sum 但没有给 column（参与求和的列名）`)
    const sumPageKey = spec.sumPage ?? spec.page
    const sumTarget = sumPageKey === spec.page ? target : targetOf(pages, sumPageKey)
    if (sumTarget !== target) await sumTarget.goto()

    const headers = spec.table ?? []
    const table = await sumTarget.tableByHeader(headers)
    mustBeTruthy(
      table,
      `${meta.id} 「${sumPageKey}」页未找到用于求和的表格（表头需含 ${headers.join('/') || '(未指定)'}）`
    )

    const columnIndex = table!.headers.findIndex((h) => h.includes(spec.column!))
    mustBeTruthy(
      columnIndex >= 0,
      `${meta.id} 表格没有「${spec.column}」列（表头：${table!.headers.join('/')}）`
    )

    const numbers = table!.rows.map((row) => toNumber(row[columnIndex])).filter((n): n is number => n !== null)
    mustBeTruthy(
      numbers.length > 0,
      `${meta.id} 表格「${spec.column}」列没有可求和的数值（${table!.rows.length} 行，样例：${table!.rows[0]?.join(' | ') ?? '(空)'}）`
    )
    compared = numbers.reduce((a, b) => a + b, 0)
    sourceB = `「${sumPageKey}」页表格「${spec.column}」${numbers.length} 行之和`
  } else if (spec.against === 'text-count') {
    // 看板口径与列表条数对齐：宣传数 6 期 ↔ 列表里 6 个「进入活动」入口。
    // 这是最容易被做错的一处——统计取的是「已发布」还是「全部」活动，只有交叉核对才看得出。
    mustBeTruthy(spec.marker, `${meta.id} against=text-count 但没有给 marker（统计用的文本标记）`)
    const countPageKey = spec.countPage ?? spec.page
    const countTarget = countPageKey === spec.page ? target : targetOf(pages, countPageKey)
    if (countTarget !== target) await countTarget.goto()
    const body = await countTarget.pageText()
    const hits = body.split(spec.marker!).length - 1
    compared = hits
    sourceB = `「${countPageKey}」页文本中「${spec.marker}」出现 ${hits} 次`
  } else if (spec.against === 'other-page') {
    mustBeTruthy(spec.otherPage, `${meta.id} against=other-page 但没有给 otherPage`)
    const other = targetOf(pages, spec.otherPage!)
    await other.goto()
    const otherValues = await other.boardMetrics()
    const otherName = spec.otherMetric ?? spec.metric
    const otherKey = findKey(otherValues, otherName)
    mustBeTruthy(
      otherKey,
      `${meta.id} 「${spec.otherPage}」页没有指标「${otherName}」（取到：${Object.keys(otherValues).join('、') || '(无)'}）`
    )
    compared = toNumber(otherValues[otherKey!])
    mustBeTruthy(compared !== null, `${meta.id} 「${spec.otherPage}」页指标「${otherName}」的取值不是数字`)
    sourceB = `「${spec.otherPage}」页指标「${otherName}」`
  } else {
    mustBeTruthy(false, `${meta.id} against 只能是 table-sum 或 other-page，实际 ${String(spec.against)}`)
  }

  const tolerance = spec.tolerance ?? 0
  const diff = Math.abs((primary as number) - (compared as number))
  if (tolerance > 0) {
    // 允许误差时不用严格相等，否则四舍五入造成的 1 点差异会被当成缺陷
    mustBeTruthy(
      diff <= tolerance,
      `${meta.id} ${sourceA} 与 ${sourceB} 不一致：${primary} vs ${compared}（差 ${diff}，允许 ${tolerance}）`
    )
  } else {
    shouldAgree(primary, compared, sourceA, sourceB)
  }
}
