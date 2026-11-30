// 临时探针：详情页收藏入口 DOM 校准
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const env = fs.readFileSync(new URL('../.env', import.meta.url), 'utf8')
const token = (env.match(/^TOKEN=(.+)$/m) || [])[1].trim()
const base = (env.match(/^BASE_URL=(.+)$/m) || [])[1].trim()
const outcomeId = '1983779096488710146'

const browser = await chromium.launch()
const ctx = await browser.newContext()
const page = await ctx.newPage()

// 身份注入：与 fixtures/identity 一致，用 token 写 localStorage/sessionStorage
await page.addInitScript((t) => {
  localStorage.setItem('token', t)
  sessionStorage.setItem('token', t)
}, token)

await page.goto(`${base}/achievementfair/detail/${outcomeId}`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(6000)

const info = await page.evaluate(() => {
  const count = (sel) => document.querySelectorAll(sel).length
  return {
    headerWrapper: count('.detail-header-wrapper'),
    operationBtn: count('.operation-btn'),
    collectClassAny: count('[class*="collect"]'),
    imgsWithCollect: count('img[src*="collect"]'),
    imgsSrcSample: [...document.querySelectorAll('.operation-btn img')].map((i) => i.getAttribute('src')),
    operationBtnHtml: [...document.querySelectorAll('.operation-btn')].map((e) => e.outerHTML.slice(0, 180))
  }
})
console.log(JSON.stringify(info, null, 2))
await browser.close()
