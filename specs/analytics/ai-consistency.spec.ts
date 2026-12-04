import { test, expect } from '../../src/fixtures/ui'
import fs from 'node:fs'
import path from 'node:path'
import { useLoggedInPage } from '../../src/fixtures/session'
import { Track } from '../../src/fixtures/analytics'
import { blocked, requireWritePermission } from '../../src/fixtures/status'
import { AiAssistantPage, MarketPage } from '../../src/pages'
import { optionalEnv } from '../../src/config/env'
import {
  expectAtLeast,
  expectIdLike,
  expectNoDuplicate,
  expectPositive,
  expectPresent,
  expectSameValue,
  expectTruthy
} from '../../src/capabilities'

/**
 * AI 助手埋点 + 事件字典一致性 + 上报可靠性
 * 文档事件名取自 1.8.1 3.7；代码事件名取自前端 src/utils/analytics/actionTypes.ts
 *
 * 换设备说明（2026-12-03）：原先这里写死 `D:/KEC1.8.2/1.8.1/fronted/src`，
 * 换一台没有这份前端源码的机器，CF-01/02/03 会以 ENOENT 失败，看起来像产品缺陷。
 * 现在改为读 `FRONTEND_SRC`（前端 src 目录）；未配置时按 envBlocked 挂起并说明原因。
 */
const FRONTEND_SRC = optionalEnv('FRONTEND_SRC')
const ACTION_TYPES = FRONTEND_SRC ? path.join(FRONTEND_SRC, 'utils/analytics/actionTypes.ts') : ''
const SRC_DIR = FRONTEND_SRC || ''

/** 静态扫描类用例的前置：前端源码必须可达，否则挂起而不是报错 */
function requireFrontendSrc(): void {
  if (!FRONTEND_SRC || !fs.existsSync(ACTION_TYPES)) {
    blocked.envBlocked(
      `未配置 FRONTEND_SRC 或指向无效目录：CF 用例需要读取前端 src 下 utils/analytics/actionTypes.ts。` +
        `当前 FRONTEND_SRC=${FRONTEND_SRC || '(空)'}；在 .env 指向本地 frontend/src 即可启用本组用例。`
    )
  }
}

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

test.beforeEach(useLoggedInPage())

test.describe('AI 助手埋点 @track @181', () => {
  test('AIQ-01 发起提问上报 ai_ask_click @P0 @write', async ({ page }) => {
    requireWritePermission('AI 提问会写会话')
    const track = new Track(page)
    const ai = new AiAssistantPage(page)
    await ai.goto()
    await expect(ai.composer, 'AI助手未渲染输入框').toBeVisible()

    await ai.ask('埋点自动化验证提问')

    const ev = await track.waitForEvent('ai_ask_click', 15000)
    expectPositive(ev.payload.properties.question_length, 'question_length')
  })

  test('AIQ-02 点击 AI 推荐卡片上报 ai_rec_click @P1', async ({ page }) => {
    const track = new Track(page)
    const ai = new AiAssistantPage(page)
    await ai.goto()
    await ai.ask('推荐AI技术领域的成果')

    const card = ai.recommendationCard
    if (!(await card.count())) blocked.missingSample('提问后未出现可点击推荐卡，可能是样本或模型输出问题')

    await card.click()
    const ev = await track.waitForEvent('ai_rec_click', 15000)
    expectIdLike(ev.payload.properties.outcome_id, 'outcome_id')
  })

  test('AIQ-03 AI助手页上报 page-view @P2', async ({ page }) => {
    const track = new Track(page)
    await new AiAssistantPage(page).goto()

    const pv = await track.waitForPageViewMatch(/ai/i)
    expectPresent(pv.payload.extraInfo.session_id, 'session_id')
    expectSameValue(pv.payload.extraInfo.page_path, '/aiassitant', '埋点 page_path', 'AI 助手约定路径')
  })
})

test.describe('事件字典一致性 @static @181', () => {
  test('CF-01 文档事件名在代码中是否存在（差异清单） @P0', async () => {
    requireFrontendSrc()
    const code = codeEvents()
    expectAtLeast(code.length, 20, '代码事件数')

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
      expectTruthy(codeSet.has(required), `代码缺少关键事件 ${required}`)
    }
  })

  test('CF-02 代码事件是否都有调用点（无死定义） @P1', async () => {
    requireFrontendSrc()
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
    expectAtLeast(Object.keys(references).length, 20, '事件数')
  })

  test('CF-03 事件命名漂移清单（_click/_action 后缀） @P2', async () => {
    requireFrontendSrc()
    const code = codeEvents()
    const suffixed = code.filter((n) => /_click$|_action$/.test(n))
    const docHasSuffix = DOC_EVENTS.filter((n) => /_click$|_action$/.test(n))

    test.info().annotations.push({
      type: '命名漂移',
      description: `代码中带后缀 ${suffixed.length} 个，文档中带后缀 ${docHasSuffix.length} 个`
    })
    expectPositive(suffixed.length, '带后缀事件数')
  })
})

test.describe('上报可靠性 @track @181', () => {
  test('RL-01 事件 id 唯一，不因重试重复上报 @P1', async ({ page }) => {
    const track = new Track(page)
    const market = new MarketPage(page)
    await market.goto()
    await market.requireFirstCard()
    // 等这一波上报稳定（连续 800ms 无新增），既不等固定 3s，也不会漏掉晚到的重试事件
    await track.waitForEventQuiet(800, 6000)

    const ids = track.events().map((e) => e.payload.event_id)
    expectPositive(ids.length, 'captured event 数')
    expectNoDuplicate(ids, 'event_id')
  })
})
