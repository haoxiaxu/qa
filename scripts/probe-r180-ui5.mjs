/**
 * 第 5 版采集：固定指标筛选区、同比/环比字样、消息操作按钮语义、推广详情 tab、详情页服务方式报价。
 * 只读。
 * 输出：docs/probe-r180-ui5.json
 */
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const ROOT = path.resolve(import.meta.dirname, '..')
const BASE = process.env.BASE_URL || 'http://192.168.100.153:8861'
const TOKEN = process.env.TOKEN || ''
const FIX = { outcomeId: '1983779096488710146', activityPath: '/promotionManage/detail?recordId=2125113674813689856&fromManage=1' }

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
const out = { base: BASE, at: new Date().toISOString() }

// A) AI 结果区筛选/数字卡细节
await page.goto(BASE + '/aiassitant', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.locator('textarea').first().fill('2026年11月省公司上架了多少成果')
await page.locator('.entry-composer__send').click()
for (let i = 0; i < 25; i++) {
  await page.waitForTimeout(3000)
  if (await page.evaluate(() => document.querySelectorAll('.query-result').length > 0)) break
}
await page.waitForTimeout(2000)

out.filterRow = await page.evaluate(() => {
  const row = document.querySelector('.query-selector-row')
  if (!row) return null
  return {
    text: row.innerText.replace(/\s+/g, ' ').trim().slice(0, 200),
    selects: [...row.querySelectorAll('.el-select__placeholder, .filter-item')].map((e) => ({
      cls: String(e.className).slice(0, 60),
      txt: (e.innerText || '').trim().slice(0, 30)
    })),
    inputs: [...row.querySelectorAll('input')].map((i) => ({ ph: i.getAttribute('placeholder'), val: i.value, cls: String(i.className).slice(0, 50) }))
  }
})
out.metricCard = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.comparison-card')]
  const first = cards[0]
  return {
    cardCount: cards.length,
    text: first?.innerText.replace(/\s+/g, ' ').slice(0, 200) || null,
    metricLabels: [...document.querySelectorAll('.metric-label')].map((e) => e.innerText.trim()),
    metricNums: [...document.querySelectorAll('.metric-num')].map((e) => e.innerText.trim()),
    pillTexts: [...document.querySelectorAll('.badge-pill')].map((e) => e.innerText.trim()).slice(0, 8)
  }
})
out.bodyHasYoy = await page.evaluate(() => {
  const t = (document.body.innerText || '').replace(/\s+/g, ' ')
  return { yoy: /同比/.test(t), mom: /环比/.test(t), compare: /对比分析/.test(t), tabsHeader: [...document.querySelectorAll('.tabs-header .tab-item')].map((e) => e.innerText.trim()) }
})
out.msgBtns = await page.evaluate(() =>
  [...document.querySelectorAll('.user-message__btn')].map((b) => ({
    aria: b.getAttribute('aria-label'),
    title: b.getAttribute('title'),
    html: b.innerHTML.replace(/\s+/g, ' ').slice(0, 120)
  }))
)
out.footerBar = await page.evaluate(() => {
  const label = document.querySelector('.capability-select__label')
  const hint = document.querySelector('.composer-hint')
  return { label: label?.innerText.trim() || null, hint: hint?.innerText.trim() || null }
})

// B) 推广详情 tab
await page.goto(BASE + FIX.activityPath, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2500)
out.promotionDetail = await page.evaluate(() => ({
  title: document.title,
  tabs: [...document.querySelectorAll('.el-tabs__item, [role="tab"]')].map((e) => e.innerText.trim()).filter(Boolean).slice(0, 20),
  buttons: [...document.querySelectorAll('button')].filter((b) => b.offsetParent !== null).map((b) => (b.innerText || '').trim().slice(0, 12)).filter(Boolean).slice(0, 25),
  textHead: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400)
}))

// C) 详情页服务方式与报价
await page.goto(BASE + `/achievementfair/detail/${FIX.outcomeId}`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2500)
out.detailPage = await page.evaluate(() => {
  const t = (document.body.innerText || '').replace(/\s+/g, ' ')
  const idx = t.indexOf('服务方式')
  return {
    title: document.title,
    hasServiceMode: idx >= 0,
    around: idx >= 0 ? t.slice(Math.max(0, idx - 60), idx + 260) : null,
    priceLike: [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && /￥|¥|元\//.test(e.textContent || '')).map((e) => (e.textContent || '').trim().slice(0, 30)).slice(0, 10),
    applyBtn: !!document.querySelector('button') && [...document.querySelectorAll('button')].some((b) => /我要应用/.test(b.innerText || '')),
    quoteBtn: [...document.querySelectorAll('button')].map((b) => (b.innerText || '').trim()).filter((x) => /报价|询价|服务/.test(x)).slice(0, 10)
  }
})

await browser.close()
fs.writeFileSync(path.join(ROOT, 'docs', 'probe-r180-ui5.json'), JSON.stringify(out, null, 2), 'utf8')
console.log('[probe-ui5] saved')
console.log('filterRow:', JSON.stringify(out.filterRow).slice(0, 700))
console.log('metricCard:', JSON.stringify(out.metricCard).slice(0, 700))
console.log('bodyHasYoy:', JSON.stringify(out.bodyHasYoy))
console.log('msgBtns:', JSON.stringify(out.msgBtns).slice(0, 400))
console.log('footerBar:', JSON.stringify(out.footerBar))
console.log('promotionDetail:', JSON.stringify(out.promotionDetail).slice(0, 700))
console.log('detailPage:', JSON.stringify(out.detailPage).slice(0, 700))
