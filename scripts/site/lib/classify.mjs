/**
 * 写操作风险分级。
 *
 * 口径（Day 1.5 收紧）：
 * - 只有命中「显式读动作」或「只读名词」才允许进入只读白名单；
 * - 未识别的 GET 一律 suspect，不再默认 read；
 * - POST 必须同时满足「无写语义」与「显式读动作 / 只读名词」才允许；
 * - 含有 add / delete / update 等写语义的接口，不会因为尾词是 count/detail 就被放行。
 *
 * 判断基于 camelCase 词元，不做整串子串匹配（`presetData` 里的 "reset" 不算 reset）。
 * 动作位与名词位的区别很重要：`addViewCount` 的 add 在动作位，`productInfoImportDetail`
 * 的 import 只是修饰语，二者不能同样处理。
 */

/** 明确改变服务端状态的动作：GET/POST 都不得进入只读白名单。 */
const HARD_WRITE_WORDS = new Set([
  'delete', 'remove', 'cancel', 'update', 'edit', 'save', 'submit', 'audit', 'approve', 'reject',
  'finish', 'reset', 'publish', 'enable', 'disable', 'bind', 'assign', 'move', 'copy', 'send',
  'revoke', 'withdraw', 'login', 'logout', 'signin', 'signout', 'click', 'read', 'subscribe',
  'unsubscribe', 'mail', 'email', 'offline', 'like', 'collect', 'allocate', 'exchange', 'evaluate'
])

/** 可能写或语义不明：GET 记 suspect；POST 直接拒绝。 */
const SOFT_WRITE_WORDS = new Set([
  'add', 'create', 'upload', 'import', 'top', 'status', 'set', 'sync', 'refresh', 'init', 'batch',
  'generate', 'apply', 'confirm', 'access', 'feedback', 'push', 'recommend'
])

/** 只读名词：出现在尾词时说明这是「查询某类资源」。 */
const READ_NOUN_WORDS = new Set([
  'detail', 'info', 'list', 'page', 'number', 'template', 'data', 'tree', 'options', 'dict',
  'count', 'check', 'preview', 'banner', 'record', 'records', 'menu', 'menus', 'tags', 'score',
  'scores', 'capabilities', 'years', 'todo', 'done', 'process', 'portrait', 'compliance', 'review',
  'statistics', 'dashboard', 'daskboard', 'content', 'code', 'codes', 'verifycode', 'file', 'files',
  'image', 'images', 'history', 'result', 'results', 'catalog', 'property', 'properties', 'tab',
  'tabs', 'notice', 'comment', 'comments', 'news', 'latestnews'
])

/** URL 动作段里的显式读动词。 */
const URL_READ_HEADS = new Set([
  'get', 'query', 'list', 'page', 'detail', 'search', 'find', 'check', 'count', 'export',
  'download', 'preview', 'load', 'fetch', 'select', 'drop', 'tree', 'view'
])

/** 前端函数名里的显式读动词（`page` 不作为动词，避免 pageFeedbackAdd 被当成读）。 */
const NAME_READ_HEADS = new Set([
  'get', 'query', 'list', 'detail', 'search', 'find', 'check', 'count', 'export', 'download',
  'preview', 'load', 'fetch', 'select', 'tree', 'view'
])

export function words(segment) {
  return String(segment || '')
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

/** 策略清单按 pathname 比对；顺手去掉扫描时带出来的首尾空白。 */
export function cleanPath(url) {
  return String(url || '').split('?')[0].trim()
}

function tokensOf(url, name) {
  return { urlTokens: words(lastSegment(url)), nameTokens: words(name) }
}

/**
 * GET/任意方法的读语义分级。
 * @returns {'read'|'suspect'|'danger'}
 */
export function getRisk(url, name = '') {
  const { urlTokens, nameTokens } = tokensOf(url, name)
  if (!urlTokens.length) return 'suspect'
  if (urlTokens.some((item) => HARD_WRITE_WORDS.has(item))) return 'danger'
  if (URL_READ_HEADS.has(urlTokens[0]) || NAME_READ_HEADS.has(nameTokens[0])) return 'read'
  if (HARD_WRITE_WORDS.has(urlTokens[0]) || HARD_WRITE_WORDS.has(nameTokens[0])) return 'danger'
  if (SOFT_WRITE_WORDS.has(urlTokens[0]) || SOFT_WRITE_WORDS.has(nameTokens[0])) return 'suspect'
  if (READ_NOUN_WORDS.has(urlTokens[urlTokens.length - 1]) || READ_NOUN_WORDS.has(nameTokens[nameTokens.length - 1])) return 'read'
  if (urlTokens.some((item) => SOFT_WRITE_WORDS.has(item)) || nameTokens.some((item) => SOFT_WRITE_WORDS.has(item))) return 'suspect'
  return 'suspect'
}

/**
 * POST 只允许「明确的只读接口」：
 * 没有写语义，且 URL 动作段或前端函数名给出显式读动作 / 只读名词。
 */
export function postReadOnly(url, name = '') {
  const { urlTokens, nameTokens } = tokensOf(url, name)
  if (!urlTokens.length) return false
  if (urlTokens.some((item) => HARD_WRITE_WORDS.has(item))) return false
  if (nameTokens.length && HARD_WRITE_WORDS.has(nameTokens[0])) return false
  if (URL_READ_HEADS.has(urlTokens[0]) || NAME_READ_HEADS.has(nameTokens[0])) return true
  if (nameTokens.some((item) => SOFT_WRITE_WORDS.has(item))) return false
  if (urlTokens.some((item) => SOFT_WRITE_WORDS.has(item))) return false
  return READ_NOUN_WORDS.has(urlTokens[urlTokens.length - 1]) || READ_NOUN_WORDS.has(nameTokens[nameTokens.length - 1])
}

/** 供审计报告解释「为什么这个接口被放行/拦截」。 */
export function classifyEndpoint(url, name = '') {
  const { urlTokens, nameTokens } = tokensOf(url, name)
  return { urlTokens, nameTokens, tier: getRisk(url, name), postReadOnly: postReadOnly(url, name) }
}

export {
  HARD_WRITE_WORDS as DANGER_WORDS,
  SOFT_WRITE_WORDS as SUSPECT_WORDS,
  READ_NOUN_WORDS as READ_TAIL_WORDS,
  URL_READ_HEADS as READ_HEAD_WORDS,
  NAME_READ_HEADS as NAME_READ_HEAD_WORDS
}