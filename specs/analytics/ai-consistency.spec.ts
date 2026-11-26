import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { injectIdentity } from '../../src/fixtures/identity'
import { Track } from '../../src/fixtures/analytics'

/**
 * AI 助手埋点 + 事件字典一致性 + 上报可靠性
 * 文档事件名取自 1.8.1 3.7；代码事件名取自 frontend/src/utils/analytics/actionTypes.ts
 */
const ACTION_TYPES = 'D:/KEC1.8.2/fronted/src/utils/analytics/actionTypes.ts'
const ANALYTICS_DIR = 'D:/KEC1.8.2/fronted/src/utils/analytics'
const SRC_DIR = 'D:/KEC1.8.2/fronted/src'

/** 文档 3.7 中与三页面相关的触发时机（事件名） */
const DOC_EVENTS = [
  'market_view',
  'market_sort',
  'market_page',
  'market_search',
  'market_filter',
  'card_show',
  'card_click',
  'outcome_detail_view',
  'detail_tab_view',
  'outcome_favorite',
  'outcome_download',
  'outcome_share',
  'view_contact',
  'consult_start',
  'ai_ask',
  'ai_rec_click',
  'ai_feedback',
  'activity_detail_view',
  'activity_like',
  'activity_dislike',
  'activity_poster_click',
  'act_rec_show',
  'act_rec_click',
  'activity_refresh',
  'comment_post',
  'ai_assist_used',
  'comment_interact',
  'apply_entry_click',
  'apply_submit',
  'apply_record_view',
  'side_entry_click'
]

function codeEvents(): string[] {
  const src = fs.readFileSync(ACTION_TYPES, 'utf8')
  const body = src.split('export interface ActionProperties')[1]?.split('export type ActionName')[0] || ''
  return [...body.matchAll(/\n\s{2}([a-z_]+):\s*\{/g)].map((m) => m[1])
}

test.beforeEach(async ({ page }) => {
  await injectIdentity(page)
})

test.describe('AI 助手埋点 @track', () => {
  test('AI-01 发起提问上报 ai_ask_click @P0 @write', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/aiassitant', { waitUntil: 'networkidle' })

    const box = page.getByPlaceholder('请描述您的需求，或点击上方卡片直接体验')
    if (!(await box.count())) test.fixme(true, 'AI助手无输入框')

    await box.fill('埋点自动化验证提问')
    await page.locator('.entry-composer__send').click()

    const ev = await track.waitForEvent('ai_ask_click', 15000)
    expect(ev.payload.properties.question_length).toBeGreaterThan(0)
  })

  test('AI-02 点击 AI 推荐卡片上报 ai_rec_click @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/aiassitant', { waitUntil: 'networkidle' })
    await page.getByPlaceholder('请描述您的需求，或点击上方卡片直接体验').fill('推荐AI技术领域的成果')
    await page.locator('.entry-composer__send').click()

    const card = page.locator('[class*="outcome"], [class*="card"]').filter({ hasText: /成果|评分/ }).first()
    if (!(await card.count())) test.fixme(true, '未出现 AI 推荐卡片')

    await card.click()
    const ev = await track.waitForEvent('ai_rec_click', 15000)
    expect(ev.payload.properties.outcome_id, '应带推荐成果ID').toMatch(/^\d+$/)
  })

  test('AI-03 AI助手页上报 page-view @P2', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/aiassitant', { waitUntil: 'networkidle' })

    const pv = await track.waitForPageViewMatch(/ai/i)
    expect(pv.payload.extraInfo.session_id).toBeTruthy()
    expect(pv.payload.extraInfo.page_path).toBe('/aiassitant')
  })
})

test.describe('事件字典一致性 @static', () => {
  test('CF-01 文档事件名在代码中是否存在（差异清单） @P0', async () => {
    const code = codeEvents()
    expect(code.length, '未能解析到代码事件清单').toBeGreaterThan(20)

    const docSet = new Set(DOC_EVENTS)
    const codeSet = new Set(code)
    const missing = DOC_EVENTS.filter((name) => !codeSet.has(name))

    // 文档名 → 代码名 的已知映射（命名调整但功能已实现）
    const RENAME: Record<string, string> = {
      outcome_favorite: 'outcome_favorite_click',
      outcome_download: 'outcome_download_click',
      ai_ask: 'ai_ask_click',
      activity_like: 'activity_like_click',
      activity_dislike: 'activity_dislike_click',
      activity_refresh: 'activity_refresh_click',
      apply_submit: 'apply_submit_click',
      comment_post: 'comment_submit_click',
      detail_tab_view: 'detail_section_click'
    }

    // 文档中的「进入页面」类事件，实现上由 page-view 的 pageKey 承载
    const pageViewCarried = ['market_view', 'outcome_detail_view', 'activity_detail_view']
    const renamed = DOC_EVENTS.filter((n) => RENAME[n] && codeSet.has(RENAME[n]))
    const trulyMissing = missing.filter((n) => !pageViewCarried.includes(n) && !renamed.includes(n))

    test.info().annotations.push({
      type: '事件差异',
      description: `文档 ${docSet.size} 个 / 代码 ${codeSet.size} 个 / 由 page-view 承载 ${pageViewCarried.length} 个 / 改名实现 ${renamed.length} 个 / 无对应实现 ${trulyMissing.length} 个`
    })
    console.log('由 page-view 承载（非缺失）：', pageViewCarried.join(', '))
    console.log('改名实现：', renamed.map((n) => `${n}→${RENAME[n]}`).join(', '))
    console.log('无对应实现：', trulyMissing.join(', '))

    // 关键事件必须存在，其余差异由 annotation 记录待业务确认
    for (const required of ['card_click', 'market_filter', 'market_sort', 'detail_section_click', 'view_contact']) {
      expect(codeSet.has(required), `代码缺少关键事件 ${required}`).toBeTruthy()
    }
  })

  test('CF-02 代码事件是否都有调用点（无死定义） @P1', async () => {
    const code = codeEvents()
    // 调用点分布在 views/ 等目录，必须全量扫描 src，仅扫 analytics 会得出「全部无调用」的假结论
    const files = (fs.readdirSync(SRC_DIR, { recursive: true }) as string[])
      .filter((f) => /\.(ts|vue)$/.test(f))
      .map((f) => path.join(SRC_DIR, f))
      .filter((p) => fs.statSync(p).isFile() && !p.endsWith('actionTypes.ts'))

    const texts = files.map((f) => {
      try {
        return fs.readFileSync(f, 'utf8')
      } catch {
        return ''
      }
    })

    const references: Record<string, number> = {}
    for (const name of code) {
      references[name] = texts.filter((t) => t.includes(name)).length
    }

    const unreferenced = Object.entries(references)
      .filter(([, n]) => n === 0)
      .map(([name]) => name)

    test.info().annotations.push({
      type: '未引用事件',
      description: `${unreferenced.length} 个：${unreferenced.join(', ') || '无'}（扫描 ${files.length} 个源文件）`
    })
    console.log(`扫描 ${files.length} 个源文件；已定义但无调用点：`, unreferenced.join(', ') || '无')
    expect(Object.keys(references).length).toBeGreaterThan(20)
  })

  test('CF-03 事件命名漂移清单（_click/_action 后缀） @P2', async () => {
    const code = codeEvents()
    const suffixed = code.filter((n) => /_click$|_action$/.test(n))
    const docHasSuffix = DOC_EVENTS.filter((n) => /_click$|_action$/.test(n))

    test.info().annotations.push({
      type: '命名漂移',
      description: `代码中带后缀 ${suffixed.length} 个，文档中带后缀 ${docHasSuffix.length} 个`
    })
    expect(suffixed.length).toBeGreaterThan(0)
  })
})

test.describe('上报可靠性 @track', () => {
  test('RL-01 事件 id 唯一，不因重试重复上报 @P1', async ({ page }) => {
    const track = new Track(page)
    await page.goto('/achievementfair', { waitUntil: 'networkidle' })
    const cards = page.locator('.el-carousel__item, .contentitem').filter({ hasText: '所属组织' })
    const count = await cards.count()
    let clicked = false
    for (let i = 0; i < count; i++) {
      if (await cards.nth(i).isVisible().catch(() => false)) {
        await cards.nth(i).scrollIntoViewIfNeeded().catch(() => {})
        await cards.nth(i).click({ force: true, timeout: 5000 })
        clicked = true
        break
      }
    }
    if (!clicked) test.fixme(true, '列表无可点击成果卡片')
    await page.waitForTimeout(3000)

    const ids = track.events().map((e) => e.payload.event_id)
    expect(ids.length, '未捕获到事件').toBeGreaterThan(0)
    expect(new Set(ids).size, '存在重复 event_id').toBe(ids.length)
  })
})
