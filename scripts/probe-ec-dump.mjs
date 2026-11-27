import 'dotenv/config'

const BASE = process.env.BASE_URL
const H = { 'Content-Type': 'application/json', token: process.env.TOKEN }
const TERMINAL = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'UNKNOWN']

async function run(message, conversationId = null, timeoutMs = 150000) {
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
  const runId = created.data.runId
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1500))
    const snap = await (await fetch(`${BASE}/api/sys/aichat/runs/${runId}`, { headers: H })).json()
    const d = snap.data
    if (d && TERMINAL.includes(d.status)) return { status: d.status, conversationId: d.conversationId, result: d.result || {} }
  }
  throw new Error('timeout')
}

function flat(x, out = []) {
  if (x == null) return out
  if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') out.push(String(x))
  else if (Array.isArray(x)) x.forEach((v) => flat(v, out))
  else if (typeof x === 'object') Object.keys(x).forEach((k) => flat(x[k], out))
  return out
}

const r = await run('测算《测试专区展示1》的ROI、投资回收期与节约成本（含节约人工、提效）')
const block = (r.result.blocks || []).find((b) => b.kind === 'additional_feature')
console.log('capability:', block?.data?.capability, '| renderType:', block?.data?.renderType)
console.log('summary:', block?.data?.summary)
console.log('columns:', JSON.stringify(block?.data?.table?.columns || []))
console.log('rows:', JSON.stringify((block?.data?.table?.rows || []).slice(0, 3)))
console.log('\nFLAT TEXT:\n' + flat(block?.data || {}).join(' | ').slice(0, 3000))

const a = await run('分析一下平台成果的转化情况')
const b = await run('把刚才的分析生成报告并导出（PDF / Excel / Word），可套用模板并追加备注', a.conversationId)
const bb = (b.result.blocks || []).find((x) => x.kind === 'additional_feature')
console.log('\n\n=== RB 真上下文：先分析后导出 ===')
console.log('first conv:', a.conversationId, '| second status:', b.status)
console.log('capability:', bb?.data?.capability || '(无)')
console.log(flat(bb?.data || b.result).join(' | ').slice(0, 2000))
