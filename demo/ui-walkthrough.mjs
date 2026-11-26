/**
 * 实况演示：真实打开浏览器窗口，按用例一步步操作三个页面
 * 每步打印 [STEP] 日志 + 截图，供肉眼观察
 */
import { chromium } from '@playwright/test'
import dotenv from 'dotenv'
import fs from 'node:fs'

dotenv.config()
const BASE = process.env.BASE_URL
const TOKEN = process.env.TOKEN
const OUT = 'reports/evidence/walkthrough'
fs.mkdirSync(OUT, { recursive: true })

const log = (s) => console.log(`[STEP] ${s}`)
const browser = await chromium.launch({ headless: false, slowMo: 500 })
const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 860 } })
await ctx.addInitScript((t) => sessionStorage.setItem('token', t), TOKEN)
const page = await ctx.newPage()

let idx = 0
async function snap(name) {
  idx += 1
  const file = `${OUT}/${String(idx).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: file })
  log(`截图 → ${file}`)
  return file
}

// ---------- 1. AI 助手 ----------
log('打开 AI助手 /aiassitant')
await page.goto('/aiassitant', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
log(`页面标题: ${await page.title()}`)
await snap('AI助手-首页')

log('检查三张能力卡是否可见')
for (const name of ['成果查重', '智能数据分析', '图像生成']) {
  const visible = await page.getByRole('button', { name, exact: true }).isVisible().catch(() => false)
  log(`能力卡「${name}」可见 = ${visible}`)
}

log('点击「成果查重」能力卡')
await page.getByRole('button', { name: '成果查重', exact: true }).click()
await page.waitForTimeout(1200)
await snap('AI助手-点击成果查重后')

const composer = page.getByPlaceholder('请描述您的需求，或点击上方卡片直接体验')
log(`输入框存在 = ${await composer.isVisible().catch(() => false)}`)
log('在输入框输入一句测试指令（不发送）')
await composer.fill('给《新建研发项目333》出一份价值画像')
await page.waitForTimeout(800)
await snap('AI助手-已输入指令')

// ---------- 2. 成果集市 ----------
log('打开 成果集市 /achievementfair')
await page.goto('/achievementfair', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
log(`页面标题: ${await page.title()}`)
await snap('集市-列表页')

const bodyText = await page.locator('body').innerText()
const m = /成果上架数\s*(\d+)/.exec(bodyText)
log(`页面「成果上架数」= ${m ? m[1] : '未取到'}`)

log('尝试点击标签「最新」筛选')
const latest = page.getByText('最新', { exact: true }).first()
if (await latest.isVisible().catch(() => false)) {
  await latest.click()
  await page.waitForTimeout(1200)
  log('已切换「最新」')
} else {
  log('未找到「最新」标签，跳过')
}
await snap('集市-筛选后')

log('向下滚动查看成果卡片')
await page.mouse.wheel(0, 900)
await page.waitForTimeout(900)
await snap('集市-滚动后')

// ---------- 3. 成果推广 ----------
log('打开 成果推广 /promotionManage')
await page.goto('/promotionManage', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
log(`页面标题: ${await page.title()}`)
await snap('推广-活动列表')

const enter = page.getByRole('button', { name: '进入活动' }).first()
log(`「进入活动」按钮数量 = ${await page.getByRole('button', { name: '进入活动' }).count()}`)
if (await enter.isVisible().catch(() => false)) {
  log('点击第一个「进入活动」')
  await enter.click()
  await page.waitForTimeout(2000)
  log(`跳转后地址: ${page.url()}`)
  await snap('推广-活动详情')
} else {
  log('没有可点击的活动')
}

await ctx.close()
await browser.close()
log('演示结束')
