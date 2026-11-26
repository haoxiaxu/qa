/**
 * 实况跑用例：真实浏览器窗口，按用例逐步骤执行，顶部横幅显示"当前用例/步骤/断言结果"
 * 结束不立即关闭，停留 45 秒供观察
 */
import { chromium } from '@playwright/test'
import dotenv from 'dotenv'
import fs from 'node:fs'

dotenv.config()
const BASE = process.env.BASE_URL
const TOKEN = process.env.TOKEN
const OUT = 'reports/evidence/live'
fs.mkdirSync(OUT, { recursive: true })

const results = []
let seq = 0
let CASE = ''

const browser = await chromium.launch({ headless: false, slowMo: 700 })
const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 860 } })
await ctx.addInitScript((t) => sessionStorage.setItem('token', t), TOKEN)
const page = await ctx.newPage()

async function hud(text, tone = 'info') {
  await page
    .evaluate(
      ({ text, tone }) => {
        let el = document.getElementById('__pw_hud')
        if (!el) {
          el = document.createElement('div')
          el.id = '__pw_hud'
          document.documentElement.appendChild(el)
        }
        el.textContent = text
        const bg = { info: '#1e293b', ok: '#15803d', fail: '#b91c1c', warn: '#b45309' }[tone] || '#1e293b'
        el.style.cssText =
          'position:fixed;left:0;right:0;top:0;z-index:2147483647;padding:9px 16px;' +
          `font:600 14px/1.5 system-ui,'Microsoft YaHei',sans-serif;color:#fff;text-align:center;` +
          `background:${bg};box-shadow:0 2px 12px rgba(0,0,0,.35);letter-spacing:.3px`
      },
      { text, tone }
    )
    .catch(() => {})
}

async function snap(label) {
  seq += 1
  const file = `${OUT}/${String(seq).padStart(2, '0')}-${label.replace(/[\\/:*?"<>|\s]+/g, '-')}.png`
  await page.screenshot({ path: file }).catch(() => {})
}

async function step(label, fn) {
  const n = ++seq
  const head = `${CASE}｜第 ${n} 步｜${label}`
  await hud(head)
  await page.waitForTimeout(350)
  try {
    const detail = await fn()
    results.push({ case: CASE, step: n, label, result: 'PASS', detail: detail ?? '' })
    await hud(`${head}　✓ ${detail ?? ''}`, 'ok')
    console.log(`✓ [${CASE}] ${label} ${detail ?? ''}`)
  } catch (e) {
    results.push({ case: CASE, step: n, label, result: 'FAIL', detail: e.message })
    await hud(`${head}　✗ ${e.message}`, 'fail')
    console.log(`✗ [${CASE}] ${label} ${e.message}`)
  }
  await page.waitForTimeout(500)
  await snap(`${CASE}-${label}`)
}

const assert = (cond, msg) => {
  if (!cond) throw new Error(msg)
}

// ============ UI-01 ============
CASE = 'UI-01 AI助手首页'
await page.goto('/aiassitant', { waitUntil: 'networkidle' })
await step('页面标题应为「AI助手」', async () => {
  const t = await page.title()
  assert(t.includes('AI助手'), `实际标题 ${t}`)
  return t
})
await step('三张能力卡均可见', async () => {
  for (const name of ['成果查重', '智能数据分析', '图像生成']) {
    const ok = await page.getByRole('button', { name, exact: true }).isVisible()
    assert(ok, `${name} 不可见`)
  }
  return '成果查重 / 智能数据分析 / 图像生成'
})
await step('输入框与发送按钮存在', async () => {
  const input = await page
    .getByPlaceholder('请描述您的需求，或点击上方卡片直接体验')
    .isVisible()
  assert(input, '输入框不可见')
  const send = await page.locator('.entry-composer__send').isVisible()
  assert(send, '发送按钮不可见')
  return 'placeholder 与 send 均可见'
})
await step('能力列表接口返回 code=0', async () => {
  const res = await page.evaluate(async (token) => {
    const r = await fetch('/api/sys/aichat/capabilities', { headers: { token } })
    return { status: r.status, body: await r.json() }
  }, TOKEN)
  assert(res.status === 200, `HTTP ${res.status}`)
  assert(res.body.code === 0, `code=${res.body.code}`)
  return `HTTP 200 / code 0`
})

// ============ UI-02 ============
CASE = 'UI-02 成果集市'
await page.goto('/achievementfair', { waitUntil: 'networkidle' })
await step('页面标题应为「成果集市」', async () => {
  const t = await page.title()
  assert(t.includes('成果集市'), `实际标题 ${t}`)
  return t
})
await step('页面「成果上架数」可读取', async () => {
  const text = await page.locator('body').innerText()
  const m = /成果上架数\s*(\d+)/.exec(text)
  assert(m, '未匹配到「成果上架数」')
  return `${m[1]} 个`
})
await step('页面数值 = 接口 outcomePublishNumber = 库内 online 109', async () => {
  const text = await page.locator('body').innerText()
  const ui = Number(/成果上架数\s*(\d+)/.exec(text)?.[1])
  const api = await page.evaluate(async (token) => {
    const r = await fetch('/api/sys/homepage/queryNumber', { headers: { token } })
    return (await r.json()).data
  }, TOKEN)
  assert(ui === Number(api.outcomePublishNumber), `页面 ${ui} ≠ 接口 ${api.outcomePublishNumber}`)
  assert(ui === 109, `与库内 109 不符，实际 ${ui}`)
  return `页面/接口/库 = 109 / ${api.outcomePublishNumber} / 109`
})
await step('成果卡片已渲染（含「所属组织」）', async () => {
  const text = await page.locator('body').innerText()
  assert(text.includes('所属组织'), '未渲染成果卡片')
  return '卡片区正常'
})
await step('滚动查看成果列表', async () => {
  await page.mouse.wheel(0, 800)
  return '已滚动一屏'
})

// ============ UI-03 ============
CASE = 'UI-03 成果推广'
await page.goto('/promotionManage', { waitUntil: 'networkidle' })
await step('页面标题应为「成果推广」', async () => {
  const t = await page.title()
  assert(t.includes('成果推广'), `实际标题 ${t}`)
  return t
})
await step('统计区含「活动宣传数」「总浏览量」', async () => {
  const text = await page.locator('body').innerText()
  assert(/活动宣传数/.test(text), '缺 活动宣传数')
  assert(/总浏览量/.test(text), '缺 总浏览量')
  const m = /活动宣传数:\s*(\d+)/.exec(text)
  return `活动宣传数 ${m ? m[1] : '?'}`
})
await step('活动列表非空', async () => {
  const n = await page.getByRole('button', { name: '进入活动' }).count()
  assert(n > 0, '没有活动')
  return `${n} 个活动`
})
await step('点第一个「进入活动」应进入详情页', async () => {
  await page.getByRole('button', { name: '进入活动' }).first().click()
  await page.waitForTimeout(1500)
  const url = page.url()
  assert(url.includes('/promotionManage/detail'), `实际地址 ${url}`)
  return url.replace(BASE, '')
})

// ============ 汇总 ============
await hud(
  `演示结束｜共 ${results.length} 步：通过 ${results.filter((r) => r.result === 'PASS').length}，失败 ${
    results.filter((r) => r.result === 'FAIL').length
  }`,
  'ok'
)
fs.writeFileSync(`${OUT}/result.json`, JSON.stringify(results, null, 2), 'utf8')
console.log('\n======== 汇总 ========')
for (const r of results) console.log(`${r.result}  ${r.case}  ${r.label}  ${r.detail}`)

await page.waitForTimeout(45_000)
await ctx.close()
await browser.close()
