/**
 * 探针：FR 意向确认弹窗结构采集（只读，不点确定，不产生商机）
 * 用法：node scripts/probe-fr-dialog.mjs
 */
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const BASE = process.env.BASE_URL || 'http://192.168.100.153:8861'
const TOKEN = process.env.TOKEN
const DETAIL = '/achievementfair/detail/1983779096488710146'
const USER_INFO = JSON.stringify({
  id: '1',
  account: 'admin',
  nickName: '超管123',
  roles: [{ id: '1', roleName: '超级管理员' }],
  whetherAdmin: true
})

const events = []
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('request', (req) => {
  if (req.url().includes('/api/sys/analytics/')) {
    try {
      const b = JSON.parse(req.postData() || '{}')
      events.push({ kind: req.url().includes('/page-view') ? 'page-view' : 'event', name: b.event_name || b.pageKey, payload: b })
    } catch {
      /* ignore */
    }
  }
})

await page.addInitScript(
  ({ t, u }) => {
    sessionStorage.setItem('token', t)
    sessionStorage.setItem('userInfo', u)
  },
  { t: TOKEN, u: USER_INFO }
)

const t0 = Date.now()
await page.goto(BASE + DETAIL, { waitUntil: 'domcontentloaded' })
const gotoMs = Date.now() - t0

const btn = page.getByRole('button', { name: '我要应用' })
await btn.waitFor({ state: 'visible', timeout: 15000 })
const btnVisibleMs = Date.now() - t0

await btn.click()
const dialog = page.locator('.view-quote-dialog')
await dialog.waitFor({ state: 'visible', timeout: 8000 })
await page.waitForTimeout(600)

const facts = await page.evaluate(() => {
  const d = document.querySelector('.view-quote-dialog')
  const q = (s) => d?.querySelector(s)
  return {
    dialogClass: d?.className || null,
    title: q('.view-quote-title')?.textContent?.trim() || null,
    message: q('.view-quote-message')?.textContent?.trim() || null,
    question: q('.view-quote-question')?.textContent?.trim() || null,
    hasChoiceGroup: !!q('[role="radiogroup"]'),
    options: [...(d?.querySelectorAll('.view-quote-option') || [])].map((o) => ({
      title: o.querySelector('.view-quote-option-title')?.textContent?.trim(),
      desc: o.querySelector('.view-quote-option-desc')?.textContent?.trim()
    })),
    buttons: [...(d?.querySelectorAll('button') || [])].map((b) => b.textContent?.trim()),
    bodyHasYesNo: /是|否/.test(d?.textContent || ''),
    elDialogPresent: !!document.querySelector('.el-dialog, .el-message-box, [role="dialog"]')
  }
})

// 内网字体加载会阻塞截图（等待 fonts.ready），失败不阻断事实采集
try {
  await page.screenshot({ path: 'reports/fr-dialog.png', timeout: 10000 })
} catch {
  await page.locator('.view-quote-dialog').screenshot({ path: 'reports/fr-dialog.png', timeout: 10000 }).catch(() => {})
}

// 只点取消：验证关闭与不跳转（无写操作）
const before = page.url()
await page.getByRole('button', { name: /取\s*消/ }).click()
await page.waitForTimeout(800)
const after = page.url()
const stillOpen = await page.locator('.view-quote-dialog').isVisible().catch(() => false)

const result = {
  gotoDomContentLoadedMs: gotoMs,
  buttonVisibleMs: btnVisibleMs,
  facts,
  afterCancel: { urlChanged: before !== after, dialogVisible: stillOpen },
  analytics: events.map((e) => ({ kind: e.kind, name: e.name, extra: e.payload?.extraInfo ?? e.payload?.properties ?? null }))
}

console.log(JSON.stringify(result, null, 2))
fs.writeFileSync('reports/fr-dialog-facts.json', JSON.stringify(result, null, 2), 'utf8')
await browser.close()
