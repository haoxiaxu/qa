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
await page.goto('/achievementfair', { waitUntil: 'networkidle' })
await page.waitForTimeout(2500)

const info = await page.evaluate(() => {
  const first = [...document.querySelectorAll('div')].find((d) => (d.innerText || '').includes('所属组织'))
  const chain = []
  let el = first
  for (let i = 0; i < 6 && el; i++) {
    chain.push({ tag: el.tagName, cls: (el.className || '').toString().slice(0, 60) })
    el = el.parentElement
  }
  const cards = [...document.querySelectorAll('[class*="card"], [class*="item"]')]
    .map((c) => ({ cls: (c.className || '').toString().slice(0, 50), text: (c.innerText || '').trim().slice(0, 30) }))
    .filter((c) => c.text.includes('所属组织'))
    .slice(0, 5)
  return { chain, cards }
})

console.log('ANCESTOR CHAIN:', JSON.stringify(info.chain, null, 1))
console.log('CARD CANDIDATES:', JSON.stringify(info.cards, null, 1))
await browser.close()
