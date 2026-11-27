import 'dotenv/config'

const BASE = process.env.BASE_URL
const TOKEN = process.env.TOKEN
const H = { 'Content-Type': 'application/json', token: TOKEN }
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
  if (created.code !== 0) throw new Error('create failed ' + JSON.stringify(created).slice(0, 200))
  const runId = created.data.runId
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1500))
    const snap = await (await fetch(`${BASE}/api/sys/aichat/runs/${runId}`, { headers: H })).json()
    const d = snap.data
    if (!d) continue
    if (TERMINAL.includes(d.status)) return { status: d.status, conversationId: d.conversationId, result: d.result || {}, errorCode: d.errorCode }
  }
  throw new Error('timeout ' + runId)
}

function textOf(result) {
  const block = (result.blocks || []).find((b) => b.kind === 'additional_feature')
  if (!block) return { capability: '(无附加能力)', text: JSON.stringify(result).slice(0, 600) }
  return { capability: block.data?.capability, text: JSON.stringify(block.data).slice(0, 1200) }
}

const r1 = await run('测算《测试专区展示1》的ROI、投资回收期与节约成本（含节约人工、提效）')
console.log('=== EC 新样本 ===')
console.log('status:', r1.status, 'error:', r1.errorCode || '-')
console.log(JSON.stringify(textOf(r1), null, 1))

const r2 = await run('把刚才的分析生成报告并导出（PDF / Excel / Word），可套用模板并追加备注')
console.log('\n=== RB 首轮（无上下文）===')
console.log('status:', r2.status, 'conv:', r2.conversationId)
console.log(JSON.stringify(textOf(r2), null, 1))

const r3 = await run('把刚才的分析生成报告并导出（PDF / Excel / Word），可套用模板并追加备注', r2.conversationId)
console.log('\n=== RB 二轮（带 conversationId）===')
console.log('status:', r3.status, 'conv:', r3.conversationId)
console.log(JSON.stringify(textOf(r3), null, 1))
