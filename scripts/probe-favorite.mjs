import 'dotenv/config'
import { chromium } from 'playwright'

const token = process.env.TOKEN || ''
const userInfo = JSON.stringify({
  id: '1',
  account: 'admin',
  nickName: '超管123',
  roles: [{ id: '1', roleName: '超级管理员' }],
  whetherAdmin: true
})

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } })
await ctx.addInitScript(
  ({ token, userInfo }) => {
    try {
      sessionStorage.setItem('token', token)
      sessionStorage.setItem('userInfo', userInfo)
    } catch {}
  },
  { token, userInfo }
)
const page = await ctx.newPage()
await page.goto(`${process.env.BASE_URL}/achievementfair/detail/1983779096488710146`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(5000)

const info = await page.evaluate(() => {
  const out = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const t = (walker.currentNode.nodeValue || '').trim()
    if (t.includes('收藏')) {
      const el = walker.currentNode.parentElement
      out.push({
        text: t.slice(0, 40),
        tag: el?.tagName,
        cls: String(el?.className || '').slice(0, 60),
        rect: el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null
      })
    }
  }
  return out.slice(0, 12)
})
console.log(JSON.stringify(info, null, 2))
await browser.close()
