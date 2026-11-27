import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = 'http://192.168.100.153:8861'
const TOKEN = fs.readFileSync('_tmp/token.txt', 'utf8').trim()

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
await page.addInitScript((t) => sessionStorage.setItem('token', t), TOKEN)
await page.goto(BASE + '/achievementfair', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3000)

const dump = await page.evaluate(() => {
  const el = document.querySelector('.el-carousel__item.is-active')
  if (!el) return { html: 'NO ACTIVE', clickables: [] }
  const clickables = [...el.querySelectorAll('a,button,[class*="btn"],[class*="title"],[class*="name"],[class*="item"]')].map((n) => ({
    tag: n.tagName,
    cls: n.className,
    text: (n.innerText || '').replace(/\s+/g, ' ').slice(0, 30)
  }))
  return { html: el.outerHTML.slice(0, 4000), clickables }
})
console.log('=== active card html ===')
console.log(dump.html)
console.log('=== clickables ===')
console.log(JSON.stringify(dump.clickables, null, 1))

// 逐个尝试点击卡片内不同位置，看哪个能跳转
const box = await page.locator('.el-carousel__item.is-active').first().boundingBox()
if (box) {
  const points = [
    ['title', box.x + 80, box.y + 60],
    ['center', box.x + box.width / 2, box.y + box.height / 2],
    ['right-cta', box.x + box.width - 120, box.y + box.height / 2],
    ['bottom', box.x + box.width / 2, box.y + box.height - 40]
  ]
  for (const [name, x, y] of points) {
    await page.mouse.click(x, y)
    await page.waitForTimeout(1200)
    console.log(`${name} (${Math.round(x)},${Math.round(y)}) -> ${page.url()}`)
    if (/detail/i.test(page.url())) break
    await page.goto(BASE + '/achievementfair', { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2000)
  }
}
console.log('final:', page.url())
await browser.close()
