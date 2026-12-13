/**
 * 集合断言的纯比较逻辑（U7）。
 *
 * 放在 config 而不是 TS 解释器里，是为了让「标准化、求和、逐行比较、集合对账」这些口径
 * 能被 node --test 直接覆盖；解释器只负责取表格和拼错误信息。
 */

const NULL_TOKENS = new Set(['', '--', '-', '—', '暂无', '无', 'n/a', 'na', 'null', 'undefined'])

/** 单元格标准化：折叠空白、去首尾；空占位统一成 null（0 与「没取到」必须分开） */
export function normalizeCell(raw) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  return NULL_TOKENS.has(text.toLowerCase()) ? null : text
}

/** 数值标准化：去千分位/货币符号/百分号；不是纯数值返回 null（不猜「1.2万」这类单位） */
export function toNumberCell(raw) {
  const text = normalizeCell(raw)
  if (text === null) return null
  const cleaned = text.replace(/[,，\s]/g, '').replace(/^[¥￥$]/, '').replace(/%$/, '')
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null
  const value = Number(cleaned)
  return Number.isFinite(value) ? value : null
}

/** 两个单元格是否相等：先按标准化字符串，再按数值（1,024 与 1024 视为同一值） */
export function sameCell(left, right) {
  if (left === null || right === null) return left === right
  if (left === right) return true
  const a = toNumberCell(left)
  const b = toNumberCell(right)
  return a !== null && b !== null && a === b
}

/** 集合数量下限 */
export function evaluateCountAtLeast(rows, min) {
  return { ok: rows.length >= min, actual: rows.length }
}

/** 表格某列求和；空值跳过，非数值单独报出，返回数据供解释器拼消息 */
export function evaluateSumEquals(rows, columnIndex, expected, tolerance = 0) {
  const invalid = []
  const numbers = []
  let nulls = 0
  for (const [rowIndex, row] of rows.entries()) {
    const raw = normalizeCell(row[columnIndex])
    if (raw === null) { nulls += 1; continue }
    const value = toNumberCell(raw)
    if (value === null) { invalid.push({ row: rowIndex + 1, raw }); continue }
    numbers.push(value)
  }
  const sum = numbers.reduce((acc, value) => acc + value, 0)
  const diff = Math.abs(sum - expected)
  return {
    ok: invalid.length === 0 && numbers.length > 0 && diff <= tolerance + 1e-9,
    sum,
    diff,
    nulls,
    numbers: numbers.length,
    invalid
  }
}

/** 逐行字段校验：expected 与 oneOf 二选一，返回不符合的行与标准化后的允许值
 * @param {any[][]} rows
 * @param {number} columnIndex
 * @param {{ expected?: any, hasExpected?: boolean, oneOf?: any[] }} options
 */
export function evaluateFieldEqualsEach(rows, columnIndex, { expected, hasExpected = false, oneOf } = {}) {
  const hasOneOf = Array.isArray(oneOf)
  const allowed = hasOneOf ? oneOf.map((value) => normalizeCell(value)) : [normalizeCell(expected)]
  const mismatches = []
  for (const [rowIndex, row] of rows.entries()) {
    const actual = normalizeCell(row[columnIndex])
    if (!allowed.some((value) => sameCell(actual, value))) {
      mismatches.push({ row: rowIndex + 1, actual })
    }
  }
  return {
    ok: hasExpected || hasOneOf ? mismatches.length === 0 : false,
    allowed,
    mismatches,
    hasExpected,
    hasOneOf
  }
}

/**
 * 页面集合与 API 集合对账。
 * 页面行按 API 行左连接；重复键、缺行、字段不等都进 diffs。
 * exact=true 时 API 多出来的行也记 MISSING_IN_PAGE。
 */
export function compareCollections({ pageRows, pageKeyIndex, pageFields, apiRows, apiKey, exact = false }) {
  const apiIndex = new Map()
  for (const row of apiRows) {
    const key = normalizeCell(row?.[apiKey])
    if (key === null) continue
    const list = apiIndex.get(key) || []
    list.push(row)
    apiIndex.set(key, list)
  }

  const diffs = []
  const matched = new Set()
  for (const row of pageRows) {
    const key = normalizeCell(row[pageKeyIndex])
    if (key === null) {
      diffs.push({ key: '(空键)', field: apiKey, page: null, api: null, issue: 'MISSING_IN_API' })
      continue
    }
    matched.add(key)
    const apiMatches = apiIndex.get(key) || []
    if (!apiMatches.length) {
      diffs.push({ key, field: apiKey, page: key, api: null, issue: 'MISSING_IN_API' })
      continue
    }
    if (apiMatches.length > 1) {
      diffs.push({ key, field: apiKey, page: key, api: `${apiMatches.length} 条`, issue: 'DUPLICATE_KEY' })
    }
    const apiRow = apiMatches[0]
    for (const field of pageFields) {
      const pageValue = normalizeCell(row[field.index])
      const apiValue = normalizeApiCell(apiRow?.[field.api])
      if (!sameCell(pageValue, apiValue)) {
        diffs.push({ key, field: field.api, page: pageValue, api: apiValue, issue: 'FIELD_MISMATCH' })
      }
    }
  }

  if (exact) {
    for (const [key, rows] of apiIndex) {
      if (!matched.has(key)) diffs.push({ key, field: apiKey, page: null, api: String(rows.length), issue: 'MISSING_IN_PAGE' })
    }
  }
  return { diffs, matched }
}

/** API 字段可能是数组（如 marketTags），统一成与表格单元格一致的逗号拼接文本 */
export function normalizeApiCell(value) {
  if (Array.isArray(value)) return normalizeCell(value.map((item) => String(item)).join(','))
  return normalizeCell(value)
}

export function describeDiffs(diffs, limit = 12) {
  const shown = diffs.slice(0, limit).map((diff) => {
    if (diff.issue === 'MISSING_IN_API') return `${diff.key}: 页面有、API 无`
    if (diff.issue === 'MISSING_IN_PAGE') return `${diff.key}: API 有、页面无`
    if (diff.issue === 'DUPLICATE_KEY') return `${diff.key}: 集合键重复`
    return `${diff.key}.${diff.field}: 页面「${diff.page ?? '(空)'}」≠ API「${diff.api ?? '(空)'}」`
  })
  return shown.join('；') + (diffs.length > limit ? `；…共 ${diffs.length} 项` : '')
}
