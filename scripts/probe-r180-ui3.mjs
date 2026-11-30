/**
 * 第 3 版 UI 采集：能力卡点击 → 固定指标面板结构 → 发送 → 结果区结构。
 * 用法：node scripts/probe-r180-ui3.mjs
 * 输出：docs/probe-r180-ui3.json
 */
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const ROOT = path.resolve(import.meta.dirname, '..')
const BASE = process.env.BASE_URL || 'http://192.168.100.153:8861'
const TOKEN = process.env.TOKEN || ''

const dumpTree = (page, rootSel, maxNodes = 500) =>
  page.evaluate(
    ({ rootSel, maxNodes }) => {
      const root = rootSel ? document.querySelector(rootSel) : document.body
      if (!root) return { error: 'no root: ' + rootSel }
      const skip = /^(svg|path|circle|line|rect|polyline|g|defs|clipPath|linearGradient|stop|text|tspan)$/
      const rows = []
      const walk = (el, depth) => {
        if (rows.length > maxNodes) return
        if (!(el instanceof Element)) return
        if (skip.test(el.tagName)) return
        const cls = String(el.className || '').trim()
        const txt = (el.children.length === 0 ? el.textContent || '' : '').trim().replace(/\s+/g, ' ').slice(0, 40)
        const vis = el.offsetParent !== null
        if (vis) rows.push({ d: depth, tag: el.tagName.toLowerCase(), cls: cls.slice(0, 100), txt })
        for (const c of el.children) walk(c, depth + 1)
      }
      walk(root, 0)
      return { total: rows.length, rows }
    },
    { rootSel, maxNodes }
  )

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
out.home = await dumpTree(page, null, 260)

// 点「智能数据分析」能力卡
// 浮动动画导致元素永不 stable，用 force / dispatchEvent 点击
await page.locator('.welcome__bubble.is-float-analysis').first().click({ force: true, timeout: 8000 })
await page.waitForTimeout(1500)
out.afterCardClick = await dumpTree(page, null, 320)
out.composerAfterClick = await page.evaluate(() => {
  const ta = document.querySelector('.entry-composer textarea, textarea')
  return { placeholder: ta?.getAttribute('placeholder') || null, value: ta?.value || null }
})

// 打开能力选择下拉，看能力清单
try {
  await page.locator('.capability-select__trigger').first().click({ timeout: 3000 })
  await page.waitForTimeout(900)
  out.capabilityMenu = await page.evaluate(() =>
    [...document.querySelectorAll('.el-select-dropdown__item, [role="option"], [class*="capability"][class*="item"]')]
      .filter((e) => e.offsetParent !== null)
      .map((e) => (e.innerText || '').trim().slice(0, 40))
  )
  await page.keyboard.press('Escape')
} catch (e) {
  out.capabilityMenu = { error: String(e).slice(0, 120) }
}

// 发送一条（若已带入预置词就追加，避免空发）
const composer = page.locator('textarea').first()
await composer.fill('2026年11月各分公司上架成果数排名')
await page.locator('.entry-composer__send').click()
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(3000)
  const has = await page.evaluate(() => document.querySelectorAll('[class*="capability-source" i]').length > 0)
  if (has) break
}
await page.waitForTimeout(2000)
out.session = await dumpTree(page, '.unified-session, .session-column', 700)
out.sessionText = await page.evaluate(() => {
  const root = document.querySelector('.unified-session') || document.querySelector('.session-column')
  return (root?.innerText || '').replace(/\s+/g, ' ').slice(0, 2500)
})

await browser.close()
fs.writeFileSync(path.join(ROOT, 'docs', 'probe-r180-ui3.json'), JSON.stringify(out, null, 2), 'utf8')
console.log('[probe-ui3] saved')
console.log('composerAfterClick:', JSON.stringify(out.composerAfterClick))
console.log('capabilityMenu:', JSON.stringify(out.capabilityMenu).slice(0, 300))
console.log('sessionText:', (out.sessionText || '').slice(0, 800))
