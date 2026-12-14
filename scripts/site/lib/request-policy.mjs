import fs from 'node:fs'
import path from 'node:path'
import { readJson } from './util.mjs'

const PARAM = '\u0000'
const regexCache = new Map()
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
/** 只放行真正的页面资源；document / other 必须单独裁决。 */
const ASSET_TYPES = new Set(['script', 'stylesheet', 'image', 'font', 'media', 'manifest', 'texttrack'])

/** 把 `/api/patent/detail/${id}`、`/detail/{id}`、`/detail/:id` 统一成「一段任意值」的正则。 */
export function entryToRegExp(entry) {
  const cached = regexCache.get(entry)
  if (cached) return cached
  const bare = String(entry).split('?')[0].trim()
  if (bare.endsWith('*')) {
    const prefix = bare.slice(0, -1)
    const prefixRegex = new RegExp(`^${prefix.split('/').map((part) => part.replace(/[.*+?^${}()[\]\\]/g, '\\$&')).join('/')}`)
    regexCache.set(entry, prefixRegex)
    return prefixRegex
  }
  const template = bare
    .replace(/\$\{[^}]*\}/g, PARAM)
    .replace(/\{[^}]*\}/g, PARAM)
    .replace(/:[A-Za-z0-9_]+/g, PARAM)
  const escaped = template.split('').map((char) => (char === PARAM ? '[^/]+' : char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')
  const regex = new RegExp(`^${escaped}$`)
  regexCache.set(entry, regex)
  return regex
}

function uniqueTrimmed(values) {
  return [...new Set((values || []).map((item) => String(item).trim()).filter(Boolean))]
}

/**
 * 读取策略并把人工例外合并进来。
 *
 * 生成文件（request-policy.json）只能由扫描结果重写，绝不继承旧授权；
 * 人工补充只允许写在 request-policy.override.json，加载时合并并标记为 manual，
 * 运行期据此区分「扫描放行」与「人工例外」。
 */
export function loadPolicy(file) {
  const policy = readJson(file, null)
  if (!policy) throw new Error(`请求策略不存在：${file}`)
  policy.allow ||= { get: [], post: [], assetHosts: [] }
  policy.deny ||= { get: [], post: [] }
  for (const method of ['get', 'post']) {
    policy.allow[method] = uniqueTrimmed(policy.allow[method])
    policy.deny[method] = uniqueTrimmed(policy.deny[method])
  }
  policy.allow.assetHosts = uniqueTrimmed(policy.allow.assetHosts)
  policy.allow.other = policy.allow.other || ['HEAD', 'OPTIONS']

  const overrideFile = path.join(path.dirname(file), 'request-policy.override.json')
  const override = readJson(overrideFile, null)
  const manual = { get: [], post: [], assetHosts: [] }
  if (override) {
    for (const method of ['get', 'post']) {
      const generated = new Set(policy.allow[method])
      for (const entry of uniqueTrimmed(override.allow?.[method])) {
        if (!generated.has(entry)) manual[method].push(entry)
        policy.allow[method].push(entry)
      }
      policy.deny[method] = [...new Set([...policy.deny[method], ...uniqueTrimmed(override.deny?.[method])])]
      policy.allow[method] = uniqueTrimmed(policy.allow[method])
    }

    const generatedHosts = new Set(policy.allow.assetHosts)
    for (const host of uniqueTrimmed(override.allow?.assetHosts)) {
      if (!generatedHosts.has(host)) manual.assetHosts.push(host)
      policy.allow.assetHosts.push(host)
    }
    policy.allow.assetHosts = uniqueTrimmed(policy.allow.assetHosts)
  }
  policy.manual = {
    get: uniqueTrimmed(manual.get),
    post: uniqueTrimmed(manual.post),
    assetHosts: uniqueTrimmed(manual.assetHosts)
  }
  policy.overrideFile = 'config/site/request-policy.override.json'
  return policy
}

/**
 * 只读巡检的请求裁决。
 *
 * - 页面导航 document 只允许 GET/HEAD 的顶层导航；其余 document 一律拦截；
 * - 页面资源（script/样式/图片/字体等）同源放行，document / other 不在其中；
 * - 数据请求只认显式策略：未识别的 GET 记 unknown-get，POST 只认只读白名单；
 * - 明确写操作优先于一切白名单；
 * - 统计真实放行的写请求、被拦截请求与未知请求，供运行期审计。
 */
export function createMatcher(policy, { origin }) {
  const stats = {
    allowed: 0,
    blocked: 0,
    allowedWrites: 0,
    blockedWrites: 0,
    unknown: 0,
    byReason: {},
    byMethod: {}
  }

  const tally = (request, action, reason, write) => {
    const verb = request.method.toUpperCase()
    stats.byMethod[verb] = (stats.byMethod[verb] || 0) + 1
    stats.byReason[reason] = (stats.byReason[reason] || 0) + 1
    if (action === 'allow') {
      stats.allowed += 1
      if (write) stats.allowedWrites += 1
    } else {
      stats.blocked += 1
      if (write) stats.blockedWrites += 1
      if (reason.startsWith('unknown-')) stats.unknown += 1
    }
    return { action, reason, write }
  }

  const allow = (request, reason, write) => tally(request, 'allow', reason, write)
  const block = (request, reason, write) => tally(request, 'block', reason, write)

  function match(input) {
    const request = {
      method: input.method,
      url: input.url,
      resourceType: input.resourceType || 'other',
      isNavigation: Boolean(input.isNavigation)
    }
    const verb = request.method.toUpperCase()
    const write = !READ_METHODS.has(verb)

    if (!/^https?:/i.test(request.url)) return allow(request, 'non-http', write)

    const parsed = new URL(request.url)
    const pathname = parsed.pathname
    const sameOrigin = parsed.origin === origin
    if (!sameOrigin) {
      // 仅放行人工登记的对象存储主机上的 GET 静态资源；接口、POST 和其他主机仍拦截。
      const allowedAssetHost = verb === 'GET'
        && ASSET_TYPES.has(request.resourceType)
        && (policy.allow?.assetHosts || []).includes(parsed.host)
      if (allowedAssetHost) return allow(request, 'allowed-asset-host', write)
      return block(request, 'cross-origin', write)
    }
    if (verb === 'HEAD' || verb === 'OPTIONS') return allow(request, 'safe-method', write)

    for (const entry of policy.deny?.[verb.toLowerCase()] || []) {
      if (entryToRegExp(entry).test(pathname)) return block(request, 'deny-list', write)
    }

    if (write && request.resourceType === 'document') return block(request, 'post-navigation', write)
    if (!write && request.resourceType === 'document') {
      return request.isNavigation ? allow(request, 'page-navigation', write) : block(request, 'document-not-navigation', write)
    }
    if (!write && ASSET_TYPES.has(request.resourceType)) return allow(request, 'page-asset', write)

    const allowList = policy.allow?.[verb.toLowerCase()] || []
    const matched = allowList.find((entry) => entryToRegExp(entry).test(pathname))
    if (matched) {
      const manual = (policy.manual?.[verb.toLowerCase()] || []).includes(matched)
      return allow(request, manual ? 'manual-override' : 'allow-list', write)
    }

    if (!write && request.resourceType === 'other') return block(request, 'unknown-other', write)
    return block(request, `unknown-${verb.toLowerCase()}`, write)
  }

  /** WebSocket 等 route 无法覆盖的通道，由守卫显式记一笔拦截。 */
  function noteBlocked(input, reason) {
    const request = { method: input.method, url: input.url, resourceType: input.resourceType || 'websocket', isNavigation: false }
    return block(request, reason, !READ_METHODS.has(String(input.method).toUpperCase()))
  }

  return { match, noteBlocked, stats }
}

export function fileExists(file) {
  try { return fs.statSync(file).isFile() } catch { return false }
}