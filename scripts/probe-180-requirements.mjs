/**
 * 1.8.0 需求条款的现状探测（只读，不改数据）。
 * 目的：为重写用例拿到每条的实测判据（block 类型、字段有无），避免把"1.8.1 实现"当"需求"来写断言。
 *
 * 用法：node scripts/probe-180-requirements.mjs [--base=...]
 * 输出：docs/probe-180-requirements.json
 */
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const BASE = (process.argv.find((a) => a.startsWith('--base=')) || '').split('=')[1] || process.env.BASE_URL
const TOKEN = process.env.TOKEN || ''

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

const TERMINAL = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELED', 'ERROR']

async function run(taskKind, message, parameters = {}, timeoutMs = 90000) {
  const t0 = Date.now()
  const payload = {
    clientRequestId: crypto.randomUUID(),
    conversationType: 'base_chat',
    taskKind,
    message,
    parameters,
    inputArtifactIds: []
  }
  const created = await req('POST', '/api/sys/aichat/runs', payload)
  if (created.json?.code !== 0) {
    return { message, taskKind, createError: created.json?.msg || created.text?.slice(0, 200) }
  }
  const runId = created.json.data.runId
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200))
    const snap = await req('GET', `/api/sys/aichat/runs/${encodeURIComponent(runId)}`)
    const d = snap.json?.data
    if (!d) continue
    if (TERMINAL.includes(d.status)) {
      const result = d.result || {}
      return {
        message,
        taskKind,
        runId,
        status: d.status,
        errorCode: d.errorCode,
        seconds: +((Date.now() - t0) / 1000).toFixed(1),
        answerLength: (result.answer || '').length,
        answerHead: (result.answer || '').slice(0, 80),
        blockKinds: (result.blocks || []).map((b) => b.kind),
        blocks: (result.blocks || []).map((b) => ({
          kind: b.kind,
          keys: Object.keys(b.data || {}),
          rowsCount: Array.isArray(b.data?.rows) ? b.data.rows.length : undefined,
          metricVOListCount: Array.isArray(b.data?.metricVOList) ? b.data.metricVOList.length : undefined,
          columns: b.data?.columns,
          suggestions: b.data?.suggestions,
          summary: b.data?.summary,
          sampleRow: Array.isArray(b.data?.rows) ? b.data.rows[0] : undefined,
          sampleCard: Array.isArray(b.data?.cards) ? b.data.cards[0] : undefined,
          cardCount: Array.isArray(b.data?.cards) ? b.data.cards.length : undefined,
          total: b.data?.total,
          hasMore: b.data?.hasMore
        }))
      }
    }
  }
  return { message, taskKind, timeout: true, seconds: +((Date.now() - t0) / 1000).toFixed(1) }
}

const cases = [
  { name: 'A-FIXED-INDEX01-MONTH', taskKind: 'fixed_metric', message: '查询指标：INDEX01', parameters: { metricCode: 'INDEX01', param: { type: 'month', year: 2026, month: 11 } } },
  { name: 'A-FREE-QUESTION-ORG', taskKind: 'query', message: '2026年11月省公司上架了多少成果' },
  { name: 'A-RECOMMEND-CARDS', taskKind: 'query', message: '推荐智慧城市场景的成果' },
  { name: 'A-ORG-RANK', taskKind: 'query', message: '2026年11月各分公司上架成果数排名' }
]

const out = { base: BASE, capturedAt: new Date().toISOString(), cases: [] }
for (const c of cases) {
  console.log(`[probe] ${c.name} ...`)
  const r = await run(c.taskKind, c.message, c.parameters)
  out.cases.push({ name: c.name, ...r })
  console.log(`  -> status=${r.status} blocks=${r.blockKinds?.join(',') || r.createError || r.timeout} seconds=${r.seconds}`)
}

fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true })
fs.writeFileSync(path.join(ROOT, 'docs', 'probe-180-requirements.json'), JSON.stringify(out, null, 2), 'utf8')
console.log('[probe] saved docs/probe-180-requirements.json')
