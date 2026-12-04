/**
 * 指标周期（MetricPeriod）的**唯一构造入口**。
 *
 * 为什么要有这个文件：
 *   旧代码把时间点写死在 spec 里——`r180-trimary.spec.ts:34` 是
 *   `{ type: 'month', year: 2026, month: 11 }`，`:95-96` 是 `{ type: 'year', year: 2026 }`
 *   与 `{ type: 'quarter', year: 2026, quarter: 4 }`。
 *   这等于把「用例的寿命」钉死在 2026 年 11 月：到了 2026 年 12 月，
 *   这批用例仍然去查一个已经不属于「当期」的月份；等到库里清理历史数据，
 *   16 条固定指标用例会**成片变红，且原因看起来像产品缺陷**。
 *   它们不会在改需求那天坏，而是在日历翻页那天坏——这种耦合最难排查。
 *
 * 现在的规则（两种都保留，用途不同）：
 *
 *   1) **相对时间（默认）**：`recentMonth()` / `recentQuarter()`，按执行当天倒推。
 *      用例写「最近一个月」，跑在哪天查哪天的最近一个月。换环境、隔月复跑都不用改代码。
 *
 *   2) **绝对时间（显式）**：`absoluteMonth(y, m, reason)`，**必须传 reason**。
 *      只在需求原文点名了具体周期时使用（如「验证 2026 年 11 月的省级上架数」），
 *      或者要复现某条历史缺陷时使用。reason 会进入失败信息与可维护性体检报告，
 *      没有 reason 的绝对时间由 scripts/check-data-coupling.mjs 判为违规。
 *
 * 这样做的取舍：绝对时间不是被禁掉，而是被「强制解释」。禁止会让人绕开检查去
 * 直接写对象字面量；强制解释既保留了能力，又让每次使用都留下理由。
 */

export type MetricPeriod =
  | { type: 'month'; year: number; month: number }
  | { type: 'quarter'; year: number; quarter: number }
  | { type: 'year'; year: number }
  | { type: 'all' }

/** 构造绝对月份。reason 必填：它出现在失败信息里，回答「为什么必须是这个月」 */
export function absoluteMonth(year: number, month: number, reason: string): MetricPeriod {
  assertReason('absoluteMonth', reason)
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`absoluteMonth 的 month 必须是 1-12，收到 ${month}`)
  }
  return { type: 'month', year, month }
}

/** 构造绝对季度。reason 必填，同上 */
export function absoluteQuarter(year: number, quarter: number, reason: string): MetricPeriod {
  assertReason('absoluteQuarter', reason)
  if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
    throw new Error(`absoluteQuarter 的 quarter 必须是 1-4，收到 ${quarter}`)
  }
  return { type: 'quarter', year, quarter }
}

/** 构造绝对年份。reason 必填，同上 */
export function absoluteYear(year: number, reason: string): MetricPeriod {
  assertReason('absoluteYear', reason)
  return { type: 'year', year }
}

/** 全周期（不限定时间窗口）。这是唯一不需要 reason 的「绝对」形态 */
export const ALL_PERIOD: MetricPeriod = { type: 'all' }

/** 最近一个自然月（offset=0 当月，offset=1 上月）。默认用例用它，不要写死年月 */
export function recentMonth(offset = 0, now: Date = new Date()): MetricPeriod {
  const d = new Date(now.getFullYear(), now.getMonth() - offset, 1)
  return { type: 'month', year: d.getFullYear(), month: d.getMonth() + 1 }
}

/** 最近一个自然季度（offset=0 当季，offset=1 上季） */
export function recentQuarter(offset = 0, now: Date = new Date()): MetricPeriod {
  const q = Math.floor(now.getMonth() / 3) + 1 - offset
  // 跨年回绕：季度 0 → 去年 Q4，-1 → 去年 Q3
  const yearShift = Math.floor((q - 1) / 4)
  const quarter = ((q - 1) % 4 + 4) % 4 + 1
  return { type: 'quarter', year: now.getFullYear() + yearShift, quarter }
}

/** 当年 */
export function currentYear(now: Date = new Date()): MetricPeriod {
  return { type: 'year', year: now.getFullYear() }
}

function assertReason(fn: string, reason: string) {
  if (!reason || !String(reason).trim()) {
    throw new Error(
      `${fn} 必须传 reason（为什么这个周期不能改成相对时间）。` +
        `默认请用 recentMonth() / recentQuarter() / currentYear()。`
    )
  }
}

/**
 * 周期 → 人类可读文本，用于断言失败信息。
 * 不要在 spec 里手拼 `${year}年${month}月`，格式要统一。
 */
export function periodLabel(p: MetricPeriod): string {
  switch (p.type) {
    case 'month':
      return `${p.year}年${p.month}月`
    case 'quarter':
      return `${p.year}Q${p.quarter}`
    case 'year':
      return `${p.year}年`
    case 'all':
      return '全周期'
  }
}
