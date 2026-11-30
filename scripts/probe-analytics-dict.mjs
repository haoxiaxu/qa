// 探针：1.8.1 analytics 字典/契约接口结构（只读）
// 用法：node scripts/probe-analytics-dict.mjs
import fs from 'node:fs'

const env = fs.readFileSync(new URL('../.env', import.meta.url), 'utf8')
const token = (env.match(/^TOKEN=(.+)$/m) || [])[1].trim()
const base = (env.match(/^BASE_URL=(.+)$/m) || [])[1].trim()

const paths = [
  '/api/sys/analytics/reports/definitions',
  '/api/sys/analytics/reports/delivery',
  '/api/sys/analytics/reports/coverage'
]

const out = { base, capturedAt: new Date().toISOString(), endpoints: {} }

for (const p of paths) {
  const resp = await fetch(base + p, { headers: { token } })
  const text = await resp.text()
  let body
  try { body = JSON.parse(text) } catch { body = text }
  const data = body?.data
  out.endpoints[p] = {
    status: resp.status,
    code: body?.code,
    msg: body?.msg,
    dataKeys: data && typeof data === 'object' ? Object.keys(data) : null,
    sample: JSON.stringify(data).slice(0, 4000)
  }
  console.log(p, resp.status, 'keys=', out.endpoints[p].dataKeys)
}

fs.writeFileSync(new URL('../docs/probe-analytics-dict.json', import.meta.url), JSON.stringify(out, null, 2))
console.log('written docs/probe-analytics-dict.json')
