import fs from 'node:fs'
import path from 'node:path'
import {
  WEB_ROOT, argValues, ensureDir, readJson, relative, runId, runDir, siteConfigDir, writeJson
} from './lib/util.mjs'
import { buildPolicy, staleEntries } from './lib/policy-build.mjs'
import { stripComments } from './lib/route-parse.mjs'

/** 源码里是否存在 WebSocket / SSE 通道；注释里的字眼不算。 */
function scanStreamingChannels(root) {
  const hits = []
  const pattern = /new\s+WebSocket\s*\(|WebSocket\s*\(|socket\.io|SockJS|EventSource|text\/event-stream/i
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!/\.(ts|js|vue)$/.test(entry.name)) continue
      const source = stripComments(fs.readFileSync(full, 'utf8'))
      if (pattern.test(source)) hits.push(relative(full))
    }
  }
  walk(root)
  return { found: hits.length > 0, files: hits.slice(0, 20), scannedRoot: relative(root) }
}

function main() {
  const flags = argValues()
  const id = flags.get('run') || runId()
  const dir = ensureDir(runDir(id))
  const source = path.join(siteConfigDir(), 'apis.generated.json')
  const generated = readJson(source, null)
  if (!generated) throw new Error('缺少 apis.generated.json，请先执行 npm run site:scan:api')

  const policyFile = path.join(siteConfigDir(), 'request-policy.json')
  const previous = readJson(policyFile, null)
  const { policy, rows, summary, suspectGet } = buildPolicy(generated.apis)
  const stale = staleEntries(previous, policy)

  // 全量重建：这里刻意不读 previous.allow / previous.deny，旧授权不续期。
  writeJson(policyFile, policy)

  const overrideFile = path.join(siteConfigDir(), 'request-policy.override.json')
  const override = readJson(overrideFile, null)
  if (!override) {
    writeJson(overrideFile, {
      note: '人工例外唯一入口：只能追加 allow / deny，生成脚本不会写入本文件',
      allow: { get: [], post: [] },
      deny: { get: [], post: [] }
    })
  }

  const addViewCount = rows.find((item) => /addViewCount/i.test(item.url))
  const websocket = scanStreamingChannels(path.join(WEB_ROOT, 'src'))

  writeJson(path.join(dir, 'write-audit.json'), {
    generatedAt: new Date().toISOString(),
    summary,
    staleRemoved: stale,
    dangerGets: rows.filter((item) => item.tier === 'danger'),
    suspectGets: suspectGet.map((url) => ({ url })),
    writePost: rows.filter((item) => item.tier === 'write').map((item) => ({ name: item.name, url: item.url, file: item.file })),
    addViewCount: addViewCount
      ? { name: addViewCount.name, url: addViewCount.url, tier: addViewCount.tier }
      : null,
    manualExceptions: override?.allow || null,
    websocket
  })
  console.log(JSON.stringify({
    summary,
    policy: relative(policyFile),
    staleRemoved: { get: stale.get.length, post: stale.post.length },
    addViewCount: addViewCount ? addViewCount.tier : 'not-found',
    websocket: { found: websocket.found, files: websocket.files },
    manualExceptions: { get: override?.allow?.get?.length || 0, post: override?.allow?.post?.length || 0 }
  }, null, 2))
}

main()