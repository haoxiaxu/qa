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
      return { status: d.status, conversationId: d.conversationId, blocks: (d.result || {}).blocks || [], answer: (d.result || {}).answer || '' }
    }
  }
  throw new Error('timeout')
}

const cap = (r) => (r.blocks.find((b) => b.kind === 'additional_feature') || {}).data?.capability || '(无)'
const flat = (x, out = []) => {
  if (x == null) return out
  if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') out.push(String(x))
  else if (Array.isArray(x)) x.forEach((v) => flat(v, out))
  else if (typeof x === 'object') Object.keys(x).forEach((k) => flat(x[k], out))
  return out
}

const seed = await run('给《新建研发项目333》出一份价值画像（成熟度 / 需求热度 / 竞争力 / 综合评分）')
console.log('SEED status:', seed.status, 'cap:', cap(seed), 'conv:', seed.conversationId)

const rep = await run('把刚才的分析生成报告并导出（PDF / Excel / Word），可套用模板并追加备注', seed.conversationId)
const rb = rep.blocks.find((b) => b.kind === 'additional_feature')
const repText = flat(rb?.data || rep.blocks).join(' | ')
console.log('REPORT status:', rep.status, 'cap:', rb?.data?.capability)
console.log('REPORT links:', (repText.match(/http[^\s|]+\.(pdf|docx|xlsx)/gi) || []).join('\n') || '(无)')

const chart = await run('把刚才的分析用柱状图展示', seed.conversationId)
const cb = chart.blocks.find((b) => b.kind === 'additional_feature')
console.log('\nCHART status:', chart.status, 'cap:', cb?.data?.capability || '(无)')
console.log('CHART text:', flat(cb?.data || chart.answer).join(' | ').slice(0, 600))
