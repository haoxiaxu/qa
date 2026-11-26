import { chromium } from '@playwright/test'
import dotenv from 'dotenv'
dotenv.config()

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ baseURL: process.env.BASE_URL, viewport: { width: 1440, height: 900 } })
await ctx.addInitScript(
  ({ t, u }) => {
    sessionStorage.setItem('token', t)
    sessionStorage.setItem('userInfo', u)
  },
  { t: process.env.TOKEN, u: JSON.stringify({ id: '1', account: 'admin', roles: [{ id: '1' }] }) }
)
const page = await ctx.newPage()
page.on('request', (req) => {
  if (req.url().includes('/api/sys/analytics/page-view')) {
    console.log('[PV]', req.postData())
  }
  if (req.url().includes('/api/sys/analytics/event')) {
    console.log('[EV]', req.postData())
  }
})

await page.goto('/promotionManage/detail?recordId=2125113674813689856&fromManage=1', { waitUntil: 'networkidle' })
await page.waitForTimeout(3000)

const refresh = page.locator('.refresh-btn').first()
console.log('refresh-btn count =', await refresh.count())
if (await refresh.count()) {
  await refresh.click()
  await page.waitForTimeout(1500)
}

const reply = page.getByRole('button', { name: '我要回复' }).first()
console.log('我要回复 count =', await reply.count())

await browser.close()
