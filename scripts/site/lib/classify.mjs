/**
 * 写操作风险分级：按 camelCase 词元判断，不在整串上做子串匹配。
 * 反例：`presetData` 里含 "reset" 子串，但它是「预设数据查询」，不是重置操作。
 * 分级结果只是候选，最终以 config/site/request-policy.json 的显式清单为准。
 */

const DANGER_WORDS = new Set(['delete', 'remove', 'cancel', 'update', 'edit', 'save', 'submit', 'audit', 'approve', 'reject', 'finish', 'reset', 'publish', 'enable', 'disable', 'bind', 'assign', 'move', 'copy', 'send', 'revoke', 'withdraw'])
const SUSPECT_WORDS = new Set(['add', 'create', 'upload', 'import', 'top', 'status', 'set', 'sync', 'refresh', 'init', 'batch', 'generate', 'apply', 'confirm'])
const READ_TAIL_WORDS = new Set(['detail', 'info', 'list', 'page', 'number', 'template', 'data', 'tree', 'options', 'dict', 'count', 'check', 'preview', 'banner', 'record', 'records'])
const READ_HEAD_WORDS = new Set(['get', 'query', 'list', 'page', 'detail', 'search', 'find', 'check', 'count', 'export', 'download', 'preview', 'load', 'fetch', 'select', 'drop', 'tree', 'view'])

export function words(segment) {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((item) => item.toLowerCase())
}

/** 取动作段：先去掉结尾的路径参数占位（`{id}`、`${id}`、`:id`），再取最后一段。 */
export function lastSegment(url) {
  const segments = url.split('?')[0].split('/').filter((item) => item && !/^(\{.*\}|\$\{.*\}|:.+)$/.test(item))
  return segments.length ? segments[segments.length - 1] : ''
}

/** 策略清单按 pathname 比对：查询串不参与匹配，否则 `${id}` 这类拼接永远对不上。 */
export function cleanPath(url) {
  return url.split('?')[0]
}

/** get 请求分三级：danger（明确写操作）、suspect（疑似写或含义不明）、read（明确的读语义）。 */
export function getRisk(url) {
  const tokens = words(lastSegment(url))
  if (!tokens.length) return 'suspect'
  if (tokens.some((item) => DANGER_WORDS.has(item))) return 'danger'
  const tail = tokens[tokens.length - 1]
  if (READ_TAIL_WORDS.has(tail) || READ_HEAD_WORDS.has(tokens[0])) return 'read'
  if (tokens.some((item) => SUSPECT_WORDS.has(item))) return 'suspect'
  return 'read'
}

/** POST 里只有明确的读语义才允许进入只读巡检白名单。 */
export function postReadOnly(url) {
  const tokens = words(lastSegment(url))
  if (!tokens.length) return false
  if (tokens.some((item) => DANGER_WORDS.has(item))) return false
  const tail = tokens[tokens.length - 1]
  return READ_TAIL_WORDS.has(tail) || READ_HEAD_WORDS.has(tokens[0])
}

export { DANGER_WORDS, SUSPECT_WORDS, READ_HEAD_WORDS, READ_TAIL_WORDS }
