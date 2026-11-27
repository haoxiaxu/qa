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

const flat = (x, out = []) => {
  if (x == null) return out
  if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') out.push(String(x))
  else if (Array.isArray(x)) x.forEach((v) => flat(v, out))
  else if (typeof x === 'object') Object.keys(x).forEach((k) => flat(x[k], out))
  return out
}

const seed = await run('查询平台上架成果数量')
const rep = await run('把刚才的分析生成报告并导出（PDF / Excel / Word），可套用模板并追加备注', seed.conversationId)
const rb = (rep.result.blocks || []).find((b) => b.kind === 'additional_feature')
const repText = flat(rb?.data || rep.result).join(' | ')
console.log('REPORT capability:', rb?.data?.capability)
console.log('REPORT links:', (repText.match(/http[^\s|]+\.(pdf|docx|xlsx)/gi) || []).join('\n') || '(无)')

const chart = await run('把刚才的分析用柱状图展示', seed.conversationId)
const cb = (chart.result.blocks || []).find((b) => b.kind === 'additional_feature')
console.log('\nCHART capability:', cb?.data?.capability || '(无)')
console.log('CHART text:', flat(cb?.data || chart.result).join(' | ').slice(0, 800))
