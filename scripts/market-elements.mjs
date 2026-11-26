/** 集市页控件探测：找出排序/搜索/筛选/分页的真实入口，避免用例定位靠猜 */
import { chromium } from '@playwright/test'
import dotenv from 'dotenv'
dotenv.config()

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ baseURL: process.env.BASE_URL, viewport: { width: 1440, height: 860 } })
await ctx.addInitScript(
  ({ t, u }) => {
    sessionStorage.setItem('token', t)
    sessionStorage.setItem('userInfo', u)
  },
  { t: process.env.TOKEN, u: JSON.stringify({ id: '1', account: 'admin', roles: [{ id: '1' }] }) }
)
const page = await ctx.newPage()
await page.goto('/achievementfair', { waitUntil: 'networkidle' })
await page.waitForTimeout(2000)

const data = await page.evaluate(() => {
  const short = (el) => (el.innerText || '').trim().replace(/\s+/g, ' ')
  const btns = [...document.querySelectorAll('button')]
    .map((b) => ({ text: short(b).slice(0, 24), cls: (b.className || '').toString().slice(0, 36) }))
    .filter((b) => b.text)
    .slice(0, 40)
  const inputs = [...document.querySelectorAll('input, textarea')].map((i) => ({
    placeholder: i.getAttribute('placeholder') || '',
    cls: (i.className || '').toString().slice(0, 36)
  }))
  const KEYWORDS = ['排序', '最新', '评分', '收藏', '搜索', '筛选', '全部', '综合', '相关度', '最热', '下一页', '上一页']
  const hits = []
  for (const el of document.querySelectorAll('div, span, a, li, p')) {
    const t = short(el)
    if (t && t.length <= 8 && KEYWORDS.some((k) => t.includes(k))) {
      hits.push({ text: t, tag: el.tagName, cls: (el.className || '').toString().slice(0, 40) })
      if (hits.length >= 40) break
    }
  }
  return { btns, inputs, hits }
})

console.log('BUTTONS:', JSON.stringify(data.btns, null, 1))
console.log('INPUTS:', JSON.stringify(data.inputs, null, 1))
console.log('KEYWORD HITS:', JSON.stringify(data.hits, null, 1))

await browser.close()
