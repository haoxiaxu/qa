import { cleanPath, getRisk, postReadOnly } from './classify.mjs'

const unique = (values) => [...new Set(values.map((item) => String(item).trim()).filter(Boolean))]

/**
 * 从当前扫描结果重建请求策略。
 *
 * 关键点：不读取、不合并上一版 request-policy.json 的 allow/deny。
 * 接口下线或语义变化后，旧授权必须自然消失；否则「重新生成」只是在给旧账续期。
 * 人工例外只在 request-policy.override.json，由 loadPolicy 在运行时合并。
 */
export function buildPolicy(apis, { version = 1, now = new Date().toISOString() } = {}) {
  const rows = (apis || []).map((api) => ({
    ...api,
    tier: api.method === 'get' ? getRisk(api.url, api.name) : (postReadOnly(api.url, api.name) ? 'read-post' : 'write')
  }))

  const allowGet = unique(rows.filter((item) => item.method === 'get' && item.tier === 'read').map((item) => cleanPath(item.url)))
  const denyGet = unique(rows.filter((item) => item.method === 'get' && item.tier === 'danger').map((item) => cleanPath(item.url)))
  const suspectGet = unique(rows.filter((item) => item.method === 'get' && item.tier === 'suspect').map((item) => cleanPath(item.url)))
  const allowPost = unique(rows.filter((item) => item.method === 'post' && item.tier === 'read-post').map((item) => cleanPath(item.url)))

  const policy = {
    version,
    generatedAt: now,
    note: '本文件由扫描结果全量重建，不继承任何旧授权；未列出的请求一律拦截。人工例外只写在 request-policy.override.json。',
    allow: {
      get: allowGet,
      post: allowPost,
      other: ['HEAD', 'OPTIONS']
    },
    deny: {
      get: denyGet,
      post: [],
      hosts: []
    },
    overrideFile: 'config/site/request-policy.override.json'
  }

  const summary = {
    total: rows.length,
    get: rows.filter((item) => item.method === 'get').length,
    post: rows.filter((item) => item.method === 'post').length,
    allowGet: policy.allow.get.length,
    allowPost: policy.allow.post.length,
    denyGet: policy.deny.get.length,
    suspectGet: suspectGet.length,
    writePost: rows.filter((item) => item.tier === 'write').length
  }

  return { policy, rows, summary, suspectGet }
}

/** 仅用于报告：上一版里有、这一版已失效的授权，必须显式列出来。 */
export function staleEntries(previous, next) {
  if (!previous) return { get: [], post: [] }
  const diff = (before, after) => {
    const now = new Set(after)
    return unique((before || []).map((item) => String(item).trim())).filter((item) => !now.has(item))
  }
  return {
    get: diff(previous.allow?.get, next.allow.get),
    post: diff(previous.allow?.post, next.allow.post)
  }
}