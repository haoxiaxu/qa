/**
 * 动态业务链共用的纯判定原语（Day 4 从 Activity 链中沉淀）。
 *
 * 这里只放与具体业务模块无关、且已经被两条链重复验证的无状态函数：
 * - 状态/字段值归一化
 * - 分页响应提取（兼容 records/list/rows 与 data 直接为数组、totalRecords）
 * - 按状态筛选可编辑记录
 * - 详情数据与页面控件值对比
 * - PASS/FAIL/BLOCKED 裁决结构
 *
 * 不放任何 Playwright、网络或文件系统逻辑；各模块的阶段顺序、权限入口、
 * 路由形态不同，编排仍由各自的 chain 模块/浏览器执行器负责，避免提前抽象成
 * 配置驱动的通用流程引擎。
 */

export function statusKey(value) {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}

/**
 * 无损解析响应文本。
 *
 * 专利等模块的主键是 19 位雪花 ID：后端实体为 String 时 JSON 中带引号，本就安全；
 * 但若个别接口把 Long 以数字下发，原生 JSON.parse 会先按 double 丢精度（末位被
 * 四舍五入），后续 String()/比较都无法恢复。这里在词法层跳过字符串 token，只把
 * “超出安全整数范围的整数数字字面量”原样包成 JSON 字符串再 parse。
 *
 * 注意：不能用正则全局替换，否则专利名称等字符串值里出现的长数字也会被误加引号。
 *
 * @param {string} text 原始响应文本（response.text()）
 * @returns {any}
 */
export function parseJsonLossless(text) {
  if (text === null || text === undefined) return null
  const source = String(text)
  const n = source.length
  let out = ''
  let i = 0

  while (i < n) {
    const ch = source[i]

    // 字符串 token：整体拷贝，处理转义引号，不解析其中的数字。
    if (ch === '"') {
      let j = i + 1
      while (j < n) {
        if (source[j] === '\\') {
          j += 2
          continue
        }
        if (source[j] === '"') {
          j += 1
          break
        }
        j += 1
      }
      out += source.slice(i, j)
      i = j
      continue
    }

    // 数字 token：JSON number 语法为 -?整数部分(小数/指数)?。
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      let j = i
      if (source[j] === '-') j += 1
      while (j < n && /[0-9.eE+-]/.test(source[j])) j += 1
      const token = source.slice(i, j)

      if (/^-?\d+$/.test(token)) {
        const numeric = Number(token)
        if (!Number.isSafeInteger(numeric)) {
          out += `"${token}"`
          i = j
          continue
        }
      }
      out += token
      i = j
      continue
    }

    out += ch
    i += 1
  }

  return JSON.parse(out)
}

/** parseJsonLossless 的不抛错版本：空串/HTML 错误页等无法解析时返回 null。 */
export function parseJsonLosslessOrNull(text) {
  if (!text) return null
  try {
    return parseJsonLossless(text)
  } catch {
    return null
  }
}

export function normalizeFieldValue(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value).replace(/\s+/g, ' ').trim()
}

/**
 * 提取分页响应。
 *
 * 兼容三类后端形态：
 * 1. { code, data: { records: [...] } }（MyBatis-Plus 风格）
 * 2. { code, data: { list | rows: [...] } }
 * 3. { code, data: [...], totalRecords }（专利等 outcomemanage 模块：data 直接是数组，
 *    总数在顶层 totalRecords）
 *
 * @param {unknown} payload 已 JSON.parse 的响应体
 * @param {{ totalKeys?: string[], pageNumberKeys?: string[], pageSizeKeys?: string[] }} [options]
 */
export function extractRecordPage(payload, options = {}) {
  const totalKeys = options.totalKeys || ['total', 'totalCount', 'totalRecords']
  const pageNumberKeys = options.pageNumberKeys || ['pageNumber', 'pageNum']
  const pageSizeKeys = options.pageSizeKeys || ['pageSize']

  const envelope = payload && typeof payload === 'object' ? payload : {}
  const data = envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope

  let records = []
  if (Array.isArray(data)) {
    records = data
  } else if (Array.isArray(data?.records)) {
    records = data.records
  } else if (Array.isArray(data?.list)) {
    records = data.list
  } else if (Array.isArray(data?.rows)) {
    records = data.rows
  }

  const pickNumber = (source, keys) => {
    for (const key of keys) {
      const raw = source?.[key]
      if (raw !== null && raw !== undefined && raw !== '') {
        const n = Number(raw)
        if (Number.isFinite(n)) return n
      }
    }
    return null
  }

  // 总数优先取 data 内字段，再回退顶层信封（专利模块的 totalRecords 在顶层）。
  const total = pickNumber(data, totalKeys)
    ?? pickNumber(envelope, totalKeys)
    ?? records.length

  return {
    code: envelope.code ?? (data && !Array.isArray(data) ? data?.code : null) ?? null,
    msg: envelope.msg ?? (data && !Array.isArray(data) ? data?.msg : '') ?? '',
    total,
    pageNumber: pickNumber(data, pageNumberKeys),
    pageSize: pickNumber(data, pageSizeKeys),
    records
  }
}

/**
 * 按状态集合筛选记录，并统计当前页状态分布。
 *
 * @param {ReadonlyArray<object>} records
 * @param {ReadonlyArray<string|number>} eligibleStatuses
 * @param {{ labels?: Record<string,string>, titleKey?: string, idKey?: string }} [options]
 */
export function selectByStatuses(records, eligibleStatuses, options = {}) {
  const labels = options.labels || {}
  const titleKey = options.titleKey || 'title'
  const idKey = options.idKey || 'id'
  const all = Array.isArray(records) ? records : []
  const allowed = new Set((eligibleStatuses || []).map(statusKey))
  const eligible = []
  const statusCounts = {}

  all.forEach((record, index) => {
    const status = statusKey(record?.status)
    statusCounts[status || 'unknown'] = (statusCounts[status || 'unknown'] || 0) + 1
    if (allowed.has(status)) {
      eligible.push({
        index,
        id: record?.[idKey] === null || record?.[idKey] === undefined ? '' : String(record[idKey]),
        title: normalizeFieldValue(record?.[titleKey]),
        status,
        statusLabel: labels[status] || status,
        record
      })
    }
  })

  return {
    selected: eligible[0] || null,
    eligible,
    statusCounts
  }
}

/**
 * 比较详情接口字段与页面实际值。
 *
 * 字段定义：
 * - key：执行器采集 actualValues 时使用的键
 * - label：页面标签，用于报告与按标签取控件
 * - detailKey：详情响应字段名（默认同 key）
 * - format：可选，把接口原始值格式化成页面展示文本（如枚举转中文），优先级最高
 * - emptyAs：接口值为空时页面的占位文本（详情描述列表通常是 '-'）
 * - fallback：接口值为空时的业务默认值（如申请国家默认“中国”），优先于 emptyAs
 *
 * @param {unknown} detailPayload 详情响应（兼容已解包 data / 原始信封）
 * @param {Record<string,string>} actualValues 执行器从页面采集的值
 * @param {ReadonlyArray<object>} fields
 * @param {{ presence?: Record<string, boolean> }} [options]
 *        presence[key]=false 表示页面上对应控件/描述项根本不存在；
 *        与“控件存在但值为空”严格区分，缺失的必需字段不能按空字符串参与比较。
 *        field.required === false 时，控件缺失只标记 missing，不判为不一致。
 */
export function compareDetailFields(detailPayload, actualValues, fields, options = {}) {
  const detail = detailPayload?.data && typeof detailPayload.data === 'object' && !Array.isArray(detailPayload.data)
    ? detailPayload.data
    : (detailPayload || {})
  const actual = actualValues && typeof actualValues === 'object' ? actualValues : {}
  const presence = options.presence && typeof options.presence === 'object' ? options.presence : null

  const fieldsWithResult = (fields || []).map((field) => {
    const raw = detail?.[field.detailKey || field.key]
    let expected
    if (typeof field.format === 'function') {
      expected = normalizeFieldValue(field.format(raw, detail))
    } else {
      expected = normalizeFieldValue(raw)
      if (expected === '') {
        if (field.fallback !== undefined && field.fallback !== null && field.fallback !== '') {
          expected = normalizeFieldValue(
            typeof field.fallback === 'function' ? field.fallback(raw, detail) : field.fallback
          )
        } else if (field.emptyAs !== undefined) {
          expected = normalizeFieldValue(field.emptyAs)
        }
      }
    }

    // 未提供 presence（旧调用方/activity 链）时按“控件存在”处理，保持原行为。
    const present = presence ? presence[field.key] !== false : true
    const required = field.required !== false
    const actualValue = normalizeFieldValue(actual[field.key])
    // 缺失的必需控件直接不匹配：即使接口值与空串占位恰好相等也不能假通过。
    const match = present || !required ? expected === actualValue : false

    return {
      key: field.key,
      label: field.label,
      expected,
      actual: actualValue,
      present,
      missing: !present,
      required,
      match
    }
  })

  return {
    fields: fieldsWithResult,
    mismatches: fieldsWithResult.filter((item) => !item.match),
    missingFields: fieldsWithResult.filter((item) => item.missing && item.required)
  }
}

export function blocked(reasonCode, reasons, expected = []) {
  return { status: 'BLOCKED', reasonCode, reasons, expected }
}

export function failed(reasonCode, reasons, expected = []) {
  return { status: 'FAIL', reasonCode, reasons, expected }
}

export function passed(reasonCode, expected = []) {
  return { status: 'PASS', reasonCode, reasons: [], expected }
}
