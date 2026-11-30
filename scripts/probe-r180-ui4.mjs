/**
 * 第 4 版交互采集：输入框上方结构、结果区 tab 切换、表格可见性、排名下钻、消息 hover 操作。
 * 只读：不下单、不导出（导出仅探测按钮存在性，不点击）。
 * 输出：docs/probe-r180-ui4.json
 */
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const ROOT = path.resolve(import.meta.dirname, '..')
const BASE = process.env.BASE_URL || 'http://192.168.100.153:8861'
const TOKEN = process.env.TOKEN || ''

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

await page.goto(BASE + '/aiassitant', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)

// 1) 输入框上方区域结构（判断是否存在「双查询模式」tab）
out.composerTop = await page.evaluate(() => {
  const composer = document.querySelector('.entry-composer') || document.querySelector('.assistant-entry__composer')
  if (!composer) return { error: 'no composer' }
  const walk = (el, d) => {
    if (!(el instanceof Element) || d > 6) return []
    const cls = String(el.className || '')
    return [{ d, tag: el.tagName.toLowerCase(), cls: cls.slice(0, 90), txt: (el.innerText || '').trim().slice(0, 40) },
      ...[...el.children].flatMap((c) => walk(c, d + 1))]
  }
  return walk(composer.parentElement, 0).slice(0, 60)
})
out.welcomeCaption = await page.evaluate(() => {
  const el = document.querySelector('.welcome__caption')
  return el ? el.innerText.trim() : null
})
out.tabsAboveComposer = await page.evaluate(() =>
  [...document.querySelectorAll('[role="tab"], .tab-btn, [class*="mode"]')]
    .filter((e) => e.offsetParent !== null)
    .map((e) => ({ cls: String(e.className).slice(0, 60), txt: (e.innerText || '').trim().slice(0, 20) }))
)

// 2) 发送自由提问，等结果
await page.locator('textarea').first().fill('2026年11月省公司上架了多少成果')
await page.locator('.entry-composer__send').click()
for (let i = 0; i < 25; i++) {
  await page.waitForTimeout(3000)
  if (await page.evaluate(() => document.querySelectorAll('.query-result').length > 0)) break
}
await page.waitForTimeout(2000)

// 3) 结果区 tab 与默认视图
out.resultTabs = await page.evaluate(() =>
  [...document.querySelectorAll('.query-selector-row .tab-btn')].map((e) => ({
    txt: (e.innerText || '').trim(),
    cls: String(e.className),
    pressed: e.getAttribute('aria-pressed') || e.getAttribute('aria-selected')
  }))
)
out.displayDefault = await page.evaluate(() => {
  const c = document.querySelector('.result-display-container')
  return { cls: String(c?.className || ''), chartCanvases: document.querySelectorAll('.chart-container canvas').length }
})

// 4) 点「表格」tab，测表体可见性与分页/导出
let tableProbe = { error: 'no table tab' }
try {
  await page.locator('.query-selector-row .tab-btn', { hasText: '表格' }).first().click({ force: true })
  await page.waitForTimeout(1200)
  tableProbe = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.el-table__body tr, .el-table__row')]
    const visRows = rows.filter((r) => r.offsetParent !== null)
    const meta = document.querySelector('.el-table__header-wrapper, .query-table__meta')
    const pager = document.querySelector('.el-pagination, [class*="pagination"]')
    const exportBtn = [...document.querySelectorAll('button, [class*="export"]')].filter((e) => /导出/.test(e.innerText || ''))
    return {
      rowCount: rows.length,
      visibleRowCount: visRows.length,
      firstRowText: visRows[0]?.innerText?.replace(/\s+/g, ' ').slice(0, 80) || null,
      headerVisible: !!meta && meta.offsetParent !== null,
      pagerVisible: !!pager && pager.offsetParent !== null,
      pagerText: pager?.innerText?.replace(/\s+/g, ' ').slice(0, 60) || null,
      exportButtons: exportBtn.map((b) => ({ txt: b.innerText.trim().slice(0, 12), cls: String(b.className).slice(0, 60) })),
      displayClass: String(document.querySelector('.result-display-container')?.className || '')
    }
  })
} catch (e) {
  tableProbe = { error: String(e).slice(0, 160) }
}
out.tableTab = tableProbe

// 5) 排名下钻：点第一行组织数值
let drill = { error: 'no rank row' }
try {
  const before = await page.evaluate(() => document.querySelectorAll('.message.assistant').length)
  await page.locator('.rank-list-row .row-value').first().click({ force: true })
  await page.waitForTimeout(6000)
  const after = await page.evaluate(() => document.querySelectorAll('.message.assistant').length)
  drill = {
    assistantMsgsBefore: before,
    assistantMsgsAfter: after,
    appended: after > before,
    tail: await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(-200))
  }
} catch (e) {
  drill = { error: String(e).slice(0, 160) }
}
out.drill = drill

// 6) 用户消息 hover → 编辑/复制按钮
out.userMsgActions = await page.evaluate(() => {
  const actions = document.querySelector('.user-message__actions')
  const btns = [...document.querySelectorAll('.user-message__btn')].map((b) => ({
    txt: (b.innerText || '').trim().slice(0, 10),
    visible: b.offsetParent !== null,
    cls: String(b.className).slice(0, 60)
  }))
  return { actionsExists: !!actions, actionsVisible: !!actions && actions.offsetParent !== null, buttons: btns }
})
try {
  await page.locator('.message.user').first().hover()
  await page.waitForTimeout(600)
  out.userMsgActionsAfterHover = await page.evaluate(() => {
    const actions = document.querySelector('.user-message__actions')
    return { visible: !!actions && actions.offsetParent !== null, opacity: actions ? getComputedStyle(actions).opacity : null }
  })
} catch (e) {
  out.userMsgActionsAfterHover = { error: String(e).slice(0, 120) }
}

// 7) 结果头部能力标签与反馈区文本
out.resultHead = await page.evaluate(() => ({
  sourceLabels: [...document.querySelectorAll('.capability-source__label')].map((e) => e.innerText.trim()),
  feedbackText: document.querySelector('.answer-feedback')?.innerText?.replace(/\s+/g, ' ').trim() || null,
  hasSuggestBlocks: document.querySelectorAll('[class*="suggest"]').length,
  hasOutcomeCards: document.querySelectorAll('[class*="outcome-card" i]').length
}))

await browser.close()
fs.writeFileSync(path.join(ROOT, 'docs', 'probe-r180-ui4.json'), JSON.stringify(out, null, 2), 'utf8')
console.log('[probe-ui4] saved')
console.log('welcomeCaption:', out.welcomeCaption)
console.log('tabsAboveComposer:', JSON.stringify(out.tabsAboveComposer))
console.log('resultTabs:', JSON.stringify(out.resultTabs))
console.log('displayDefault:', JSON.stringify(out.displayDefault))
console.log('tableTab:', JSON.stringify(out.tableTab))
console.log('drill:', JSON.stringify(out.drill).slice(0, 300))
console.log('userMsgActions:', JSON.stringify(out.userMsgActions))
console.log('resultHead:', JSON.stringify(out.resultHead))
