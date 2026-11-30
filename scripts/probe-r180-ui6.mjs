/**
 * 第 6 版采集：跨地市样本（分公司自主成果-软件类 + 对外定价）的服务方式 tab、查看报价、弹窗选项。
 * 只读：点「查看报价」只弹确认框，不点确定（确定才写商机）。
 * 输出：docs/probe-r180-ui6.json
 */
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const ROOT = path.resolve(import.meta.dirname, '..')
const BASE = process.env.BASE_URL || 'http://192.168.100.153:8861'
const TOKEN = process.env.TOKEN || ''
const SAMPLE = '2079757165487034370' // 【接口】服务定价+成果标签

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
await ctx.addInitScript(
  ({ token, userInfo }) => {
    sessionStorage.setItem('token', token)
    sessionStorage.setItem('userInfo', userInfo)
  },
  { token: TOKEN, userInfo: JSON.stringify({ id: '1', account: 'admin', nickName: '超管123', roles: [{ id: '1', roleName: '超级管理员' }], whetherAdmin: true }) }
)
const page = await ctx.newPage()
const out = { base: BASE, sample: SAMPLE, at: new Date().toISOString() }

await page.goto(BASE + `/achievementfair/detail/${SAMPLE}`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3000)

out.tabs = await page.evaluate(() =>
  [...document.querySelectorAll('.el-tabs__item, [role="tab"], [class*="tab-item"]')]
    .filter((e) => e.offsetParent !== null)
    .map((e) => (e.innerText || '').trim())
    .filter(Boolean)
)
out.pageHead = (await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '))).slice(0, 500)

// 点「服务方式」tab
let service = { error: 'no service tab' }
try {
  await page.locator('.el-tabs__item', { hasText: '服务方式' }).first().click({ force: true })
  await page.waitForTimeout(1200)
  service = await page.evaluate(() => {
    const container = document.querySelector('.service-part-container')
    const rows = [...document.querySelectorAll('.service-table .el-table__row')]
    const mask = document.querySelector('.quote-mask')
    const btn = document.querySelector('.quote-btn')
    return {
      containerExists: !!container,
      rowCount: rows.length,
      firstRow: rows[0]?.innerText?.replace(/\s+/g, ' ').slice(0, 120) || null,
      headers: [...document.querySelectorAll('.service-table th .cell')].map((e) => e.innerText.trim()).slice(0, 8),
      maskVisible: !!mask && mask.offsetParent !== null,
      quoteBtnVisible: !!btn && btn.offsetParent !== null,
      quoteBtnText: btn?.innerText?.trim() || null,
      noData: !!document.querySelector('.no-data-container')
    }
  })
} catch (e) {
  service = { error: String(e).slice(0, 160) }
}
out.serviceTab = service

// 点「查看报价」→ 确认弹窗（不点确定）
let dialog = { error: 'cannot open dialog' }
try {
  await page.locator('.quote-btn').first().click({ force: true })
  await page.waitForTimeout(1200)
  dialog = await page.evaluate(() => {
    const d = document.querySelector('.view-quote-dialog')
    if (!d) return { visible: false }
    return {
      visible: d.offsetParent !== null,
      title: d.querySelector('.view-quote-title')?.innerText?.trim() || null,
      message: d.querySelector('.view-quote-message')?.innerText?.replace(/\s+/g, ' ').trim() || null,
      radios: [...d.querySelectorAll('[role="radio"], .el-radio')].map((r) => (r.innerText || '').trim()).slice(0, 6),
      radioGroup: !!d.querySelector('[role="radiogroup"]'),
      buttons: [...d.querySelectorAll('button')].map((b) => (b.innerText || '').trim()).filter(Boolean)
    }
  })
} catch (e) {
  dialog = { error: String(e).slice(0, 160) }
}
out.quoteDialog = dialog

// 关闭弹窗（点取消，只读）
try {
  await page.locator('.view-quote-dialog').getByRole('button', { name: /取\s*消/ }).click({ force: true })
  await page.waitForTimeout(800)
  out.afterCancel = await page.evaluate(() => ({ url: location.href, dialogVisible: !!document.querySelector('.view-quote-dialog')?.offsetParent }))
} catch (e) {
  out.afterCancel = { error: String(e).slice(0, 120) }
}

// 再点「我要应用」看该样本的弹窗口径
try {
  await page.getByRole('button', { name: '我要应用' }).click({ force: true })
  await page.waitForTimeout(1000)
  out.applyDialog = await page.evaluate(() => {
    const d = document.querySelector('.view-quote-dialog')
    return {
      visible: !!d && d.offsetParent !== null,
      title: d?.querySelector('.view-quote-title')?.innerText?.trim() || null,
      message: d?.querySelector('.view-quote-message')?.innerText?.replace(/\s+/g, ' ').trim() || null,
      radioGroup: !!d?.querySelector('[role="radiogroup"]'),
      radios: [...(d?.querySelectorAll('[role="radio"], .el-radio') || [])].map((r) => (r.innerText || '').trim()).slice(0, 6),
      buttons: [...(d?.querySelectorAll('button') || [])].map((b) => (b.innerText || '').trim()).filter(Boolean)
    }
  })
} catch (e) {
  out.applyDialog = { error: String(e).slice(0, 120) }
}

await browser.close()
fs.writeFileSync(path.join(ROOT, 'docs', 'probe-r180-ui6.json'), JSON.stringify(out, null, 2), 'utf8')
console.log('[probe-ui6] saved')
console.log('tabs:', JSON.stringify(out.tabs))
console.log('serviceTab:', JSON.stringify(out.serviceTab))
console.log('quoteDialog:', JSON.stringify(out.quoteDialog))
console.log('afterCancel:', JSON.stringify(out.afterCancel))
console.log('applyDialog:', JSON.stringify(out.applyDialog))
