/**
 * 临时探针：找一条能真正触发 outcome_cards 的「推荐型提问」，并核对 B10 需要的字段。
 * 只读，不发写操作。输出 docs/probe-outcome-cards.json
 */
import 'dotenv/config'
import fs from 'node:fs'

const BASE = process.env.BASE_URL
const TOKEN = process.env.TOKEN || ''
const TERMINAL = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELED', 'ERROR']

async function req(method, p, body) {
  const r = await fetch(BASE + p, {
    method,
    headers: { token: TOKEN, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000)
  })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: r.status, json, text }
}

async function run(message, timeoutMs = 120000) {
  const t0 = Date.now()
  const created = await req('POST', '/api/sys/aichat/runs', {
    clientRequestId: crypto.randomUUID(),
    conversationType: 'base_chat',
    taskKind: 'query',
    message,
    parameters: {},
    inputArtifactIds: []
  })
  if (created.json?.code !== 0) return { message, createError: created.json?.msg || created.text?.slice(0, 200) }
  const runId = created.json.data.runId
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200))
    const snap = await req('GET', `/api/sys/aichat/runs/${encodeURIComponent(runId)}`)
    const d = snap.json?.data
    if (!d) continue
    if (TERMINAL.includes(d.status)) {
      const result = d.result || {}
      const blocks = (result.blocks || []).map((b) => ({
        kind: b.kind,
        keys: Object.keys(b.data || {}),
        cardCount: Array.isArray(b.data?.cards) ? b.data.cards.length : undefined,
        total: b.data?.total,
        hasMore: b.data?.hasMore,
        sampleCardKeys: Array.isArray(b.data?.cards) && b.data.cards[0] ? Object.keys(b.data.cards[0]) : undefined,
        sampleCard: Array.isArray(b.data?.cards) ? b.data.cards[0] : undefined
      }))
      return {
        message,
        status: d.status,
        seconds: +((Date.now() - t0) / 1000).toFixed(1),
        blockKinds: blocks.map((b) => b.kind),
        answerHead: (result.answer || '').slice(0, 120),
        blocks
      }
    }
  }
  return { message, timeout: true }
}

const messages = [
  '推荐智慧城市场景的成果',
  '推荐信息化相关的成果',
  '推荐微表情识别相关的成果',
  '帮我推荐几个成果'
]

const out = { base: BASE, capturedAt: new Date().toISOString(), cases: [] }
for (const m of messages) {
  console.log('[probe]', m)
  const r = await run(m)
  out.cases.push(r)
  console.log('  ->', r.status, 'blocks=', r.blockKinds?.join(',') || r.createError || 'timeout', 'cards=', r.blocks?.find((b) => b.kind === 'outcome_cards')?.cardCount)
  if (r.blocks?.find((b) => b.kind === 'outcome_cards')) {
    console.log('  card keys:', JSON.stringify(r.blocks.find((b) => b.kind === 'outcome_cards').sampleCardKeys))
  }
}
fs.writeFileSync('docs/probe-outcome-cards.json', JSON.stringify(out, null, 2), 'utf8')
console.log('[probe] saved docs/probe-outcome-cards.json')
