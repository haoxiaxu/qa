import path from 'node:path'
import {
  argValues, ensureDir, readJson, relative, runId, runDir, siteConfigDir, writeJson
} from './lib/util.mjs'
import { cleanPath, getRisk, postReadOnly } from './lib/classify.mjs'

function main() {
  const flags = argValues()
  const id = flags.get('run') || runId()
  const dir = ensureDir(runDir(id))
  const source = path.join(siteConfigDir(), 'apis.generated.json')
  const generated = readJson(source, null)
  if (!generated) throw new Error('缺少 apis.generated.json，请先执行 npm run site:scan:api')

  const rows = generated.apis.map((api) => ({ ...api, tier: api.method === 'get' ? getRisk(api.url) : (postReadOnly(api.url) ? 'read-post' : 'write') }))
  const allowGet = rows.filter((item) => item.method === 'get' && item.tier === 'read').map((item) => cleanPath(item.url))
  const denyGet = rows.filter((item) => item.method === 'get' && item.tier === 'danger').map((item) => cleanPath(item.url))
  const suspectGet = rows.filter((item) => item.method === 'get' && item.tier === 'suspect').map((item) => cleanPath(item.url))
  const allowPost = rows.filter((item) => item.method === 'post' && item.tier === 'read-post').map((item) => cleanPath(item.url))

  const policyFile = path.join(siteConfigDir(), 'request-policy.json')
  const previous = flags.get('fresh') ? null : readJson(policyFile, null)
  const policy = {
    version: previous?.version || 1,
    generatedAt: new Date().toISOString(),
    note: '未列出的请求一律拦截；override 由人工维护，生成时不会被覆盖',
    allow: {
      get: [...new Set([...(previous?.allow?.get || []), ...allowGet])],
      post: [...new Set([...(previous?.allow?.post || []), ...allowPost])],
      other: previous?.allow?.other || ['HEAD', 'OPTIONS']
    },
    deny: { get: [...new Set([...(previous?.deny?.get || []), ...denyGet])], post: previous?.deny?.post || [], hosts: previous?.deny?.hosts || [] },
    overrideFile: 'config/site/request-policy.override.json'
  }
  writeJson(policyFile, policy)
  const overrideFile = path.join(siteConfigDir(), 'request-policy.override.json')
  if (!readJson(overrideFile, null)) writeJson(overrideFile, { note: '人工补充：只能追加 allow/deny，不能删除生成项', allow: { get: [], post: [] }, deny: { get: [], post: [] } })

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
  writeJson(path.join(dir, 'write-audit.json'), {
    generatedAt: new Date().toISOString(),
    summary,
    dangerGets: rows.filter((item) => item.tier === 'danger'),
    suspectGets: rows.filter((item) => item.tier === 'suspect').map((item) => ({ url: item.url, name: item.name, file: item.file })),
    allowPostSample: policy.allow.post.slice(0, 20)
  })
  console.log(JSON.stringify({ summary, policy: relative(policyFile) }, null, 2))
}

main()
