/**
 * 用例数据参数（非代码常量）。
 *
 * 放在 config/ 而不是散在 catalog/spec 里，是为了让「随时间/环境变化的样本值」
 * 只有一处来源。换环境时优先用环境变量覆盖，不把日期写死在用例标题或断言里。
 *
 * 注意：这里的值会进入测试数据，不是断言口径。断言仍然比较「筛选后每条记录的
 * 入库时间都在该月」，而不是比较某个固定字符串。
 *
 * 约定：清单 config/case-catalog.mjs 里的 assert 只写**字段名**（field/from/to 的形状），
 * 这里提供 from/to 的默认值；check-data-coupling 不允许把日期字面量写进清单。
 */

/** 按入库时间检索用的样本月份：2026-06 在测试库有在库成果。换环境可覆盖。 */
export const SEARCH_MONTH = process.env.SAMPLE_SEARCH_MONTH || '2026-06'

/** 该月的自然月起止（含首尾）。断言口径是「每条结果的入库时间都落在这一区间内」。 */
export const SEARCH_RANGE = (() => {
  const [y, m] = SEARCH_MONTH.split('-').map(Number)
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    throw new Error(`SAMPLE_SEARCH_MONTH 必须是 YYYY-MM 形状，当前为 "${SEARCH_MONTH}"`)
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const pad = (n) => String(n).padStart(2, '0')
  return {
    from: `${y}-${pad(m)}-01`,
    to: `${y}-${pad(m)}-${pad(lastDay)}`
  }
})()
