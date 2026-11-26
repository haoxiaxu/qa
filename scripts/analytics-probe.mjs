/** 埋点探针：真实点击后抓 /api/sys/analytics/event 的请求体，确认上报时机与字段 */
import { chromium } from '@playwright/test'
import dotenv from 'dotenv'
dotenv.config()

const BASE = process.env.BASE_URL
const TOKEN = process.env.TOKEN
const captured = []

const browser = await chromium.launch({ headless: false, slowMo: 500 })
const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 860 } })
await ctx.addInitScript(
  ({ t, u }) => {
    try {
      sessionStorage.setItem('token', t)
      sessionStorage.setItem('userInfo', u)
    } catch {}
  },
  {
    t: TOKEN,
    u: JSON.stringify({ id: '1', account: 'admin', nickName: '超管123', roles: [{ id: '1' }], whetherAdmin: true })
  }
)
const page = await ctx.newPage()

page.on('request', (req) => {
  const url = req.url()
  if (url.includes('/api/sys/analytics/')) {
    const kind = url.split('/').pop()
    let body = null
    try {
      body = JSON.parse(req.postData() || '{}')
    } catch {
      body = req.postData()
    }
    captured.push({ kind, body })
    console.log(`[NET] ${kind} → ${JSON.stringify(body).slice(0, 500)}`)
  }
})

console.log('[STEP] 打开成果集市')
await page.goto('/achievementfair', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
console.log(`[STEP] 首屏已捕获 ${captured.length} 条埋点`)

for (const label of ['能力中台', '安全', 'AI']) {
  const el = page.getByText(label, { exact: true }).first()
  if (await el.isVisible().catch(() => false)) {
    console.log(`[STEP] 点击标签「${label}」`)
    await el.click().catch(() => {})
    await page.waitForTimeout(1200)
    break
  }
}

const card = page.getByText('【0525】测试成果集市1', { exact: false }).first()
if (await card.isVisible().catch(() => false)) {
  console.log('[STEP] 点击第一张成果卡片')
  await card.click().catch(() => {})
  await page.waitForTimeout(1500)
}

await page.waitForTimeout(1500)
console.log(`\n==== 共捕获 ${captured.length} 条 ====`)
for (const c of captured) {
  console.log(`${c.kind}  event_name=${c.body?.event_name ?? c.body?.pageViewId ?? '?'}  keys=${Object.keys(c.body || {}).join(',')}`)
}

const fs = await import('node:fs')
fs.mkdirSync('reports/evidence/analytics', { recursive: true })
fs.writeFileSync('reports/evidence/analytics/probe.json', JSON.stringify(captured, null, 2), 'utf8')
await ctx.close()
await browser.close()
