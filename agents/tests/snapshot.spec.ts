import fs from 'node:fs'
import path from 'node:path'
import { test } from '@playwright/test'
import { createAgentContext } from '../../scripts/workflow/agent-fixture'
import { createBrowserTools } from '../../scripts/workflow/browser-tools.mjs'

/**
 * 页面快照采集器（规划阶段的唯一事实来源）。
 *
 * 为什么不在规划阶段让模型自己点页面：
 *   1. 模型点页面是串行的，一页 3–5 分钟，四页就吃掉整段预算；
 *   2. 点出来的「事实」是不可复现的，事后只有截图，没有结构；
 *   3. 超时被杀时探索成果全部蒸发，下一次从零开始。
 * 这里改成：登录一次 → 按路由表逐页 dump 结构与可见文本 → 落盘。
 * 后续规划只读这些 JSON，浏览器这一层彻底从模型循环里移出去。
 */

type RouteSpec = {
  key: string
  module: string | null
  route?: string
  from?: string
  selector?: string
  reason?: string
}

const outDir = process.env.QA_SNAPSHOT_DIR || ''
const specs: RouteSpec[] = JSON.parse(process.env.QA_SNAPSHOT_ROUTES || '[]')

/** 元素清单的抓取口径：只留「能被断言引用」的属性，不留整棵 DOM。 */
async function capture(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const clean = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 80)
    const visible = (el: Element) => {
      const node = el as HTMLElement
      const style = window.getComputedStyle(node)
      const rect = node.getBoundingClientRect()
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
    }
    const label = (el: Element) => clean(
      (el as HTMLElement).innerText || el.getAttribute('placeholder') || el.getAttribute('title') ||
      el.getAttribute('aria-label') || ''
    )
    const pick = (selector: string, limit: number) => Array.from(document.querySelectorAll(selector))
      .filter(visible)
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        text: label(el),
        placeholder: el.getAttribute('placeholder') || undefined,
        type: el.getAttribute('type') || undefined,
        href: el.getAttribute('href') || undefined
      }))
      .filter((item) => item.text || item.placeholder)
      .slice(0, limit)

    return {
      url: location.href,
      title: document.title,
      headings: Array.from(document.querySelectorAll('h1,h2,h3,.title,.title1,[class*="heading"]'))
        .filter(visible).map(label).filter(Boolean).slice(0, 60),
      buttons: pick('button,[role="button"],.el-button', 120),
      links: pick('a[href]', 120),
      inputs: pick('input,textarea,select', 60),
      dialogs: Array.from(document.querySelectorAll('.el-dialog,.el-drawer,[role="dialog"]'))
        .filter(visible).map(label).filter(Boolean).slice(0, 10),
      text: (document.body?.innerText || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 12000)
    }
  })
}

test('snapshot', async ({ browser }) => {
  if (!outDir) throw new Error('缺少 QA_SNAPSHOT_DIR')
  if (!specs.length) throw new Error('缺少 QA_SNAPSHOT_ROUTES')
  const context = await createAgentContext(browser, {identity: 'admin'}, process.env.BASE_URL)
  const page = await context.newPage()
  // Planning observes only. POST read endpoints must be explicitly declared, as in formal execution.
  const guard = createBrowserTools({page, testCase: {}, baseUrl: process.env.BASE_URL!, evidenceDir: outDir,
    readPostPaths: (process.env.QA_AGENT_READ_POST_PATHS || '').split(',').filter(Boolean),
    allowedOrigins: (process.env.QA_AGENT_ALLOWED_ORIGINS || '').split(',').filter(Boolean)})
  try {
  fs.mkdirSync(outDir, { recursive: true })
  const summary: Array<Record<string, unknown>> = []

  for (const spec of specs) {
    const record: Record<string, unknown> = { key: spec.key, module: spec.module }
    try {
      if (spec.route) {
        record.entry = spec.route
        await page.goto(spec.route, { waitUntil: 'domcontentloaded' })
      } else if (spec.from && spec.selector) {
        // 详情页没有稳定 ID：从列表页点第一张卡片，真实地址以落地 URL 为准。
        record.entry = `${spec.from} → ${spec.selector}`
        await page.goto(spec.from, { waitUntil: 'domcontentloaded' })
        await page.waitForTimeout(1500)
        const target = page.locator(spec.selector).first()
        if (!(await target.count())) throw new Error(`列表页未找到入口：${spec.selector}`)
        await target.click()
      } else {
        throw new Error('路由既没有 route 也没有 from/selector')
      }

      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined)
      await page.waitForTimeout(1200)
      const data = await capture(page)
      fs.writeFileSync(path.join(outDir, `${spec.key}.json`), JSON.stringify({ ...record, ...data }, null, 2) + '\n')
      await page.screenshot({ path: path.join(outDir, `${spec.key}.png`), fullPage: true }).catch(() => undefined)
      summary.push({ ...record, status: 'ok', url: data.url, title: data.title })
    } catch (error) {
      const reason = String((error as Error)?.message || error).replace(/\s+/g, ' ').slice(0, 300)
      fs.writeFileSync(path.join(outDir, `${spec.key}.json`), JSON.stringify({ ...record, status: 'unavailable', reason }, null, 2) + '\n')
      summary.push({ ...record, status: 'unavailable', reason })
    }
  }

  fs.writeFileSync(path.join(outDir, 'pages.json'), JSON.stringify({ collectedAt: new Date().toISOString(), pages: summary }, null, 2) + '\n')
  } finally { await guard.close(); await context.close() }
})
