import 'dotenv/config'

const BASE = process.env.BASE_URL
const H = { 'Content-Type': 'application/json', token: process.env.TOKEN }
const TERMINAL = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'UNKNOWN']

async function run(message, conversationId = null, timeoutMs = 240000) {
  const payload = {
    clientRequestId: crypto.randomUUID(),
    conversationType: 'base_chat',
    taskKind: 'chat',
    message,
    parameters: {},
    inputArtifactIds: []
  }
  if (conversationId) payload.conversationId = conversationId
  const created = await (await fetch(`${BASE}/api/sys/aichat/runs`, { method: 'POST', headers: H, body: JSON.stringify(payload) })).json()
  if (created.code !== 0) throw new Error(JSON.stringify(created).slice(0, 200))
  const runId = created.data.runId
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1500))
    const snap = await (await fetch(`${BASE}/api/sys/aichat/runs/${runId}`, { headers: H })).json()
    const d = snap.data
    if (d && TERMINAL.includes(d.status)) {
      return { status: d.status, conversationId: d.conversationId, result: d.result || {}, elapsed: Math.round((Date.now() - t0) / 1000) }
    }
  }
  throw new Error('timeout ' + runId)
}

const flat = (x, out = []) => {
  if (x == null) return out
  if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') out.push(String(x))
  else if (Array.isArray(x)) x.forEach((v) => flat(v, out))
  else if (typeof x === 'object') Object.keys(x).forEach((k) => flat(x[k], out))
  return out
}

const a = await run('查询平台上架成果数量')
console.log('A status:', a.status, '| conv:', a.conversationId, '|', a.elapsed + 's')
console.log('A capability:', (a.result.blocks || []).find((b) => b.kind === 'additional_feature')?.data?.capability || '(无)')

const b = await run('把刚才的分析生成报告并导出（PDF / Excel / Word），可套用模板并追加备注', a.conversationId)
const bb = (b.result.blocks || []).find((x) => x.kind === 'additional_feature')
console.log('\nB status:', b.status, '|', b.elapsed + 's')
console.log('B capability:', bb?.data?.capability || '(无)')
console.log('B answer:', String(b.result.answer || '').slice(0, 300))
console.log('B flat:', flat(bb?.data || b.result).join(' | ').slice(0, 1500))
