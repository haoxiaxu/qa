import fs from 'node:fs'
import path from 'node:path'
import { readJson } from './util.mjs'

const PARAM = '\u0000'
const regexCache = new Map()

/** 把 `/api/patent/detail/${id}`、`/detail/{id}`、`/detail/:id` 统一成「一段任意值」的正则。 */
export function entryToRegExp(entry) {
  const cached = regexCache.get(entry)
  if (cached) return cached
  const bare = entry.split('?')[0]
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

export function loadPolicy(file) {
  const policy = readJson(file, null)
  if (!policy) throw new Error(`请求策略不存在：${file}`)
  const overrideFile = path.join(path.dirname(file), 'request-policy.override.json')
  const override = readJson(overrideFile, null)
  if (override) {
    for (const method of ['get', 'post']) {
      policy.allow ||= { get: [], post: [] }
      policy.deny ||= { get: [], post: [] }
      policy.allow[method] = [...new Set([...(policy.allow[method] || []), ...(override.allow?.[method] || [])])]
      policy.deny[method] = [...new Set([...(policy.deny[method] || []), ...(override.deny?.[method] || [])])]
    }
  }
  return policy
}

const ASSET_TYPES = new Set(['document', 'script', 'stylesheet', 'image', 'font', 'media', 'manifest', 'texttrack', 'other'])

/**
 * 只读巡检的请求裁决。
 * - 页面资源（document/script/样式/图片/字体）同源放行，否则连页面都加载不出来；
 * - 数据请求（xhr/fetch）只认显式策略，未知一律拦截；
 * - 明确写操作优先于一切白名单。
 */
export function createMatcher(policy, { origin }) {
  const stats = { allowed: 0, blocked: 0, blockedReasons: {} }
  const block = (reason) => { stats.blocked += 1; stats.blockedReasons[reason] = (stats.blockedReasons[reason] || 0) + 1; return { action: 'block', reason } }

  function match(request) {
    const { method, url, resourceType } = request
    if (!/^https?:/i.test(url)) return { action: 'allow', reason: 'non-http' }
    const parsed = new URL(url)
    const pathname = parsed.pathname
    const sameOrigin = parsed.origin === origin
    const verb = method.toUpperCase()

    if (['HEAD', 'OPTIONS'].includes(verb)) { stats.allowed += 1; return { action: 'allow', reason: 'safe-method' } }
    if (!sameOrigin) return block('cross-origin')

    for (const entry of policy.deny?.[verb.toLowerCase()] || []) {
      if (entryToRegExp(entry).test(pathname)) return block('deny-list')
    }

    if (resourceType && ASSET_TYPES.has(resourceType)) { stats.allowed += 1; return { action: 'allow', reason: 'page-asset' } }

    const allowList = policy.allow?.[verb.toLowerCase()] || []
    if (allowList.some((entry) => entryToRegExp(entry).test(pathname))) { stats.allowed += 1; return { action: 'allow', reason: 'allow-list' } }
    return block(`unknown-${verb.toLowerCase()}`)
  }

  return { match, stats }
}

export function fileExists(file) {
  try { return fs.statSync(file).isFile() } catch { return false }
}
