/**
 * 环境指纹对拍：同一套请求打向 1.8.0 / 1.8.1 两套部署，输出可比的 JSON 快照。
 *
 * 用法：
 *   node scripts/fingerprint.mjs                 # 读 .env 的 BASE_URL_180 / BASE_URL_181
 *   node scripts/fingerprint.mjs http://host:8863 # 只打一个
 *
 * 输出：docs/baseline/env-fingerprint-<port>.json
 * 原则：只记录观测值（status / 字段数量 / 关键枚举），不写期望值，不判定通过与否。
 */
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const TOKEN = process.env.TOKEN || ''
const OUT_DIR = path.join(ROOT, 'docs', 'baseline')

const bases = process.argv[2]
  ? [process.argv[2]]
  : [process.env.BASE_URL_180, process.env.BASE_URL_181].filter(Boolean)

/** 用于判版本存在性的探针；404 = 该版本无此路由，其余状态 = 路由存在 */
const PROBES = [
  { path: '/api/sys/aichat/capabilities', kind: 'json' },
  { path: '/api/sys/analytics/pages', kind: 'probe' },
  { path: '/api/sys/analytics/reports/definitions', kind: 'json' },
  { path: '/api/sys/analytics/site/uv', kind: 'probe' },
  { path: '/api/newsportal/aiAssistantLatestNews', kind: 'json' },
  { path: '/', kind: 'html' }
]

async function hit(base, p) {
  const t0 = Date.now()
  try {
    const r = await fetch(base + p, {
      headers: { token: TOKEN },
      signal: AbortSignal.timeout(20000)
    })
    const text = await r.text()
    let body = null
    try { body = JSON.parse(text) } catch { /* 非 JSON */ }
    return { path: p, status: r.status, ms: Date.now() - t0, bytes: text.length, body, text }
  } catch (e) {
    return { path: p, status: null, error: String(e?.message || e) }
  }
}

function capsFingerprint(body) {
  const d = body?.data
  if (!d) return null
  return {
    dataKeys: Object.keys(d).sort(),
    schemaVersion: d.schemaVersion ?? null,
    hasCapabilitiesArray: Array.isArray(d.capabilities),
    capabilities: Array.isArray(d.capabilities)
      ? d.capabilities.map((c) => ({ taskKind: c.taskKind, name: c.name, count: c.count, common: c.common }))
      : null,
    metricsCount: Array.isArray(d.metrics) ? d.metrics.length : null,
    metricCodes: Array.isArray(d.metrics) ? d.metrics.map((m) => m.metricCode) : null,
    metricNames: Array.isArray(d.metrics) ? d.metrics.map((m) => `${m.metricCode}=${m.name}`) : null,
    metricKeys: Array.isArray(d.metrics) && d.metrics[0] ? Object.keys(d.metrics[0]).sort() : null,
    queryDomainsCount: Array.isArray(d.queryDomains) ? d.queryDomains.length : null,
    queryDomains: Array.isArray(d.queryDomains) ? d.queryDomains : null,
    duplicationReady: d.duplicationReady ?? null,
    imageRatios: d.image?.ratios ?? null,
    imageVersion: d.image?.version ?? null,
    scoreApproved: d.scoreApproved ?? null
  }
}

async function fingerprint(base) {
  const probes = []
  for (const p of PROBES) {
    const r = await hit(base, p.path)
    const entry = { path: p.path, status: r.status, ms: r.ms, bytes: r.bytes, error: r.error || null }
    if (p.kind === 'json' && r.body) {
      // 只留结构与数量，不留正文，避免快照里混入业务数据
      entry.jsonCode = r.body.code ?? null
      entry.jsonDataKeys = r.body.data ? Object.keys(r.body.data).sort() : null
    }
    if (p.path.includes('/aichat/capabilities') && r.body) {
      entry.fingerprint = capsFingerprint(r.body)
    }
    if (p.kind === 'html' && r.text) {
      entry.title = /<title>([^<]*)<\/title>/.exec(r.text)?.[1] || null
      entry.entryAsset = /src="\/assets\/([^"]+\.js)"/.exec(r.text)?.[1] || null
    }
    probes.push(entry)
  }
  const port = new URL(base).port || 'default'
  return {
    base,
    port,
    capturedAt: new Date().toISOString(),
    tokenAccepted: probes.find((p) => p.path.includes('/aichat/capabilities'))?.status === 200,
    probes
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true })
for (const base of bases) {
  const fp = await fingerprint(base)
  const file = path.join(OUT_DIR, `env-fingerprint-${fp.port}.json`)
  fs.writeFileSync(file, JSON.stringify(fp, null, 2), 'utf8')
  const caps = fp.probes.find((p) => p.path.includes('/aichat/capabilities'))?.fingerprint
  console.log(`[fingerprint] ${base} -> ${path.relative(ROOT, file)}`)
  console.log(`  capabilities: capsArray=${caps?.hasCapabilitiesArray} metrics=${caps?.metricsCount} domains=${caps?.queryDomainsCount} ratios=${(caps?.imageRatios || []).length}`)
  console.log(`  analytics/pages=${fp.probes.find((p) => p.path === '/api/sys/analytics/pages')?.status}  reports/definitions=${fp.probes.find((p) => p.path === '/api/sys/analytics/reports/definitions')?.status}`)
}
