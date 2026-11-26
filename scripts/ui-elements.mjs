/** 输出三页面可交互控件与能力卡文案，供 UI 用例定位 */
import { chromium } from '@playwright/test'
import dotenv from 'dotenv'
dotenv.config()

const BASE = process.env.BASE_URL
const TOKEN = process.env.TOKEN
const browser = await chromium.launch()
const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1600, height: 900 } })
await ctx.addInitScript((t) => sessionStorage.setItem('token', t), TOKEN)
const page = await ctx.newPage()

for (const p of ['/aiassitant', '/achievementfair', '/promotionManage']) {
  await page.goto(p, { waitUntil: 'networkidle' }).catch(() => {})
  await page.waitForTimeout(2000)
  const dump = await page.evaluate(() => {
    const pick = (el) => ({
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || '').trim().slice(0, 30),
      placeholder: el.getAttribute('placeholder') || '',
      cls: (el.className || '').toString().slice(0, 40)
    })
    return {
      inputs: [...document.querySelectorAll('input, textarea, [contenteditable="true"]')].slice(0, 12).map(pick),
      buttons: [...document.querySelectorAll('button')].slice(0, 20).map(pick)
    }
  })
  console.log('\n### ' + p)
  console.log('INPUTS:', JSON.stringify(dump.inputs, null, 1))
  console.log('BUTTONS:', JSON.stringify(dump.buttons, null, 1))
}
await browser.close()
