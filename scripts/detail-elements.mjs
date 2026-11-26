/** 详情页 / 活动详情页控件探测：为剩余埋点用例提供真实定位 */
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

const TARGETS = [
  { name: '成果详情', path: '/achievementfair/detail/1983779096488710146' },
  { name: '活动详情', path: '/promotionManage/detail?recordId=2125113674813689856&fromManage=1' }
]

for (const t of TARGETS) {
  await page.goto(t.path, { waitUntil: 'networkidle' }).catch(() => {})
  await page.waitForTimeout(2500)
  const data = await page.evaluate(() => {
    const txt = (el) => (el.innerText || '').trim().replace(/\s+/g, ' ')
    const buttons = [...document.querySelectorAll('button, [role="button"]')]
      .map((b) => ({ text: txt(b).slice(0, 18), cls: (b.className || '').toString().slice(0, 40) }))
      .filter((b) => b.text)
      .slice(0, 30)
    const KEYWORDS = ['收藏', '下载', '联系人', '咨询', '我要引入', '报价', '点赞', '踩', '换一批', '评论', '申报', '评价', '简介', '技术', '应用', 'AI']
    const hits = []
    for (const el of document.querySelectorAll('div, span, a, li, p')) {
      const s = txt(el)
      if (s && s.length <= 10 && KEYWORDS.some((k) => s.includes(k))) {
        hits.push({ text: s, tag: el.tagName, cls: (el.className || '').toString().slice(0, 36) })
        if (hits.length >= 35) break
      }
    }
    return { title: document.title, buttons, hits }
  })
  console.log(`\n===== ${t.name} ${t.path}`)
  console.log('TITLE:', data.title)
  console.log('BUTTONS:', JSON.stringify(data.buttons, null, 1))
  console.log('HITS:', JSON.stringify(data.hits, null, 1))
}

await browser.close()
