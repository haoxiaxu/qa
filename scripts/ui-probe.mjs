/**
 * UI 探索脚本：注入登录态，访问三个页面，输出真实标题/关键元素/接口状态，并截图
 * 用途：为 specs/ui 提供真实定位依据，不靠猜测写断言
 */
import { chromium } from '@playwright/test'
import dotenv from 'dotenv'
import fs from 'node:fs'

dotenv.config()

const BASE = process.env.BASE_URL
const TOKEN = process.env.TOKEN
const OUT = 'reports/ui-probe'
fs.mkdirSync(OUT, { recursive: true })

const PAGES = [
  { name: 'aiassitant', path: '/aiassitant' },
  { name: 'achievementfair', path: '/achievementfair' },
  { name: 'promotionManage', path: '/promotionManage' }
]

const browser = await chromium.launch()
const results = []

for (const p of PAGES) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1600, height: 900 } })
  await ctx.addInitScript((t) => {
    sessionStorage.setItem('token', t)
  }, TOKEN)

  const page = await ctx.newPage()
  const errors = []
  const apiCalls = []

  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  page.on('response', (r) => {
    const url = r.url()
    if (url.includes('/api/')) apiCalls.push({ status: r.status(), url: url.replace(BASE, '') })
  })

  await page.goto(p.path, { waitUntil: 'networkidle', timeout: 60_000 }).catch(() => {})
  await page.waitForTimeout(3000)

  const info = {
    page: p.name,
    finalUrl: page.url(),
    title: await page.title(),
    bodyText: (await page.locator('body').innerText().catch(() => '')).slice(0, 1200),
    apiTotal: apiCalls.length,
    apiCalls,
    apiFailed: apiCalls.filter((c) => c.status >= 400 || c.status === 0),
    consoleErrors: errors.slice(0, 10)
  }
  results.push(info)

  await page.screenshot({ path: `${OUT}/${p.name}.png`, fullPage: false }).catch(() => {})
  await ctx.close()
}

await browser.close()
fs.writeFileSync(`${OUT}/probe.json`, JSON.stringify(results, null, 2), 'utf8')
console.log(JSON.stringify(results, null, 2))
