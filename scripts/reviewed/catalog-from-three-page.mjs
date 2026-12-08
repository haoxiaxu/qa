#!/usr/bin/env node
/**
 * 把审核后的三页面用例（config/three-page-cases）重建成编号规则的 case-catalog。
 *
 * 规则：<模块前缀>-<三位序号>，例如 AI-001 / MARKET-001 / PROMOTION-001。
 * 新表的 AI-SEARCH-01 这类多段编号只用于人工阅读，不再进入自动化编号体系；
 * 映射写入 config/reviewed-id-map.json，方便回溯审核表。
 *
 * 用法：
 *   node scripts/reviewed/catalog-from-three-page.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { THREE_PAGE_CASES } from '../../config/three-page-cases/index.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT_CATALOG = path.join(ROOT, 'config', 'case-catalog.mjs')
const OUT_MAP = path.join(ROOT, 'config', 'reviewed-id-map.json')

const PREFIX_BY_SOURCE = [
  { test: (id) => id.startsWith('AI-'), prefix: 'AI' },
  { test: (id) => id.startsWith('MK-'), prefix: 'MARKET' },
  { test: (id) => id.startsWith('PR-'), prefix: 'PROMOTION' }
]

const REQ_MAP = {
  '1.7-3.4': ['REQ-1734-01'],
  '1.7-3.4.1': ['REQ-1734-02']
}

function prefixOf(id) {
  const hit = PREFIX_BY_SOURCE.find((x) => x.test(id))
  if (!hit) throw new Error(`无法识别用例模块：${id}`)
  return hit.prefix
}

function reqsOf(c) {
  if (REQ_MAP[c.req]) return REQ_MAP[c.req]
  return String(c.req || '')
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function tierOf(c) {
  if (c.tier === '接口') return 'api'
  if (c.tier === '界面') return 'ui'
  throw new Error(`${c.id}: 未知端层 ${c.tier}`)
}

/**
 * 语义动作：给断言层用，不依赖自动化编号。
 *
 * 编号是按表格行序生成的，新增/删除用例会让 AI-0xx 整体位移；动作只认
 * 「需求章节 + 标题语义」，编号怎么变都不影响脚本分支。
 */
function actionOf(c) {
  const t = c.title
  const section = c.section
  if (c.id.startsWith('MK-')) return 'market'
  if (c.id.startsWith('PR-')) return 'promotion'

  if (section === '3.1.1') {
    if (/首页主视觉/.test(t)) return 'home.visual'
    if (/首页引导文案/.test(t)) return 'home.copy'
    if (/输入区控件/.test(t)) return 'home.controls'
    if (/成果查重气泡/.test(t)) return 'home.duplication'
    if (/智能数据分析气泡/.test(t)) return 'home.analysis'
    if (/图像生成气泡/.test(t)) return 'home.image'
    if (/编辑预置提示词/.test(t)) return 'home.editSend'
    if (/取消预置提示词/.test(t)) return 'home.clearPreset'
    if (/顶部资讯/.test(t)) return 'home.news'
    if (/空输入/.test(t)) return 'home.emptySend'
    if (/近期对话/.test(t)) return 'home.historyMenu'
    if (/直接发送/.test(t)) return 'home.sendPreset'
    if (/非推荐问法/.test(t)) return 'ai.intent'
    if (tierOf(c) === 'api' && /检索|排序|特殊字符/.test(t)) return 'search.api'
    if (/检索零结果/.test(t)) return 'search.ui'
    if (/点击卡片/.test(t)) return 'search.clickCard'
    if (/卡片字段/.test(t)) return 'search.cardFields'
    if (/简介截断/.test(t)) return 'search.cardTruncate'
    if (/收藏数实时/.test(t)) return 'search.favoriteRealtime'
    if (/首屏默认/.test(t)) return 'search.defaultCount'
    if (/原卡片保留/.test(t)) return 'search.keepCards'
    if (/查看更多/.test(t)) return 'search.loadMore'
    if (/到底提示/.test(t)) return 'search.end'
    if (/取消收藏/.test(t)) return 'search.unfavorite'
    if (/收藏状态/.test(t)) return 'search.favorite'
    if (/推荐型提问/.test(t)) return 'search.ui'
    return 'ai.core'
  }

  if (section === '3.1.2') {
    if (/非知识/.test(t)) return 'ai.intent'
    if (/反馈/.test(t)) return 'ai.feedback'
    if (/权限/.test(t)) return 'ai.permission'
    return 'ai.knowledge'
  }
  if (section === '3.1.3') return /非画像/.test(t) ? 'ai.intent' : 'ai.value'
  if (section === '3.1.4') return 'ai.econ'
  if (section === '3.1.5') return /无依据\/非潜力/.test(t) ? 'ai.intent' : 'ai.potential'
  if (section === '3.1.6') return 'ai.funnel'
  if (section === '3.1.7') return /非复盘/.test(t) ? 'ai.intent' : 'ai.promotion'
  if (section === '3.1.8') return 'ai.sentiment'
  if (section === '3.1.9') return 'ai.user'
  if (section === '3.1.10') return /非简报/.test(t) ? 'ai.intent' : 'ai.brief'
  if (section === '3.1.11') return 'ai.report'
  if (section === '3.1.12') {
    if (tierOf(c) === 'api' && /检索|排序/.test(t)) return 'search.api'
    return 'ai.duplication'
  }
  if (section === '3.1.13') return /预览|权限与编辑删除/.test(t) ? 'ai.draftUi' : 'ai.draft'
  if (section === '3.1.14') return 'ai.history'
  throw new Error(`${c.id}: 未定义语义动作（section=${section}）`)
}

const groups = new Map()
for (const c of THREE_PAGE_CASES) {
  const prefix = prefixOf(c.id)
  if (!groups.has(prefix)) groups.set(prefix, [])
  groups.get(prefix).push(c)
}

// 用例表按「模块 → 需求章节」分组；编号必须跟表格行序一致，否则 table:check 会报
// “编号顺序与清单不一致”。推广页的 3.4 与 3.4.1 在源数据里交错，这里按章节稳定排序。
const SECTION_ORDER = new Map([
  ['3.1.1', 1], ['3.1.2', 2], ['3.1.3', 3], ['3.1.4', 4], ['3.1.5', 5],
  ['3.1.6', 6], ['3.1.7', 7], ['3.1.8', 8], ['3.1.9', 9], ['3.1.10', 10],
  ['3.1.11', 11], ['3.1.12', 12], ['3.1.13', 13], ['3.1.14', 14],
  ['3.3.1', 20], ['1.7-3.4', 30], ['1.7-3.4.1', 31]
])
for (const [, cases] of groups) {
  cases.sort((a, b) => (SECTION_ORDER.get(a.section) ?? 99) - (SECTION_ORDER.get(b.section) ?? 99))
}

const idMap = {}
const lines = []
lines.push('/**')
lines.push(' * 用例清单 —— 由 scripts/reviewed/catalog-from-three-page.mjs 从审核表生成。')
lines.push(' *')
lines.push(' * 编号恢复旧规则：<模块前缀>-<三位序号>。')
lines.push(' * 不要手改编号；要改内容改 config/three-page-cases，再重新生成本文件。')
lines.push(' */')
lines.push('')
lines.push('const c = (id, title, reqs, opts = {}) => ({')
lines.push('  id,')
lines.push('  title,')
lines.push('  reqs: [].concat(reqs),')
lines.push('  tier: opts.tier || "ui",')
lines.push('  prio: opts.prio || "P1",')
lines.push('  ...(opts.table ? { table: opts.table } : {}),')
lines.push('  ...(opts.action ? { action: opts.action } : {}),')
lines.push('  ...(opts.why ? { why: opts.why } : {}),')
lines.push('  ...(opts.data ? { data: opts.data } : {})')
lines.push('})')
lines.push('')
lines.push('export const CATALOG = {')

const previousIds = fs.existsSync(OUT_MAP)
  ? JSON.parse(fs.readFileSync(OUT_MAP, 'utf8')).map || {}
  : {}
const nextSeq = new Map()
const usedIds = new Set()

/** 已有编号保持不变，新增用例取该前缀下一个未占用序号；删除用例只留空号，不整体前移。 */
function idOf(c) {
  const prev = previousIds[c.id]
  if (prev && !usedIds.has(prev)) {
    usedIds.add(prev)
    return prev
  }
  const prefix = prefixOf(c.id)
  let n = nextSeq.get(prefix)
  if (n === undefined) {
    let max = 0
    for (const id of usedIds) {
      const m = id.match(new RegExp(`^${prefix}-(\\d{3})$`))
      if (m) max = Math.max(max, Number(m[1]))
    }
    n = max + 1
  }
  while (usedIds.has(`${prefix}-${String(n).padStart(3, '0')}`)) n++
  const id = `${prefix}-${String(n).padStart(3, '0')}`
  usedIds.add(id)
  nextSeq.set(prefix, n + 1)
  return id
}

for (const [prefix, cases] of groups) {
  lines.push(`  ${prefix}: [`)
  cases.forEach((c) => {
    const id = idOf(c)
    idMap[c.id] = id
    const table = {
      steps: c.steps,
      inputs: c.inputs,
      expected: c.expected
    }
    lines.push(
      `    c(${JSON.stringify(id)}, ${JSON.stringify(c.title)}, ${JSON.stringify(reqsOf(c))}, ` +
        `{ tier: ${JSON.stringify(tierOf(c))}, prio: ${JSON.stringify(c.prio)}, ` +
        `action: ${JSON.stringify(actionOf(c))}, ` +
        `table: ${JSON.stringify(table)}, why: ${JSON.stringify(c.reqSummary)} }),`
    )
  })
  lines.push('  ],')
}
lines.push('}')
lines.push('')

fs.writeFileSync(OUT_CATALOG, lines.join('\n'), 'utf8')
fs.writeFileSync(
  OUT_MAP,
  JSON.stringify(
    {
      $comment: '审核表编号 → 自动化编号。审核表继续用于人工阅读，自动化只认右侧编号。',
      map: idMap
    },
    null,
    2
  ) + '\n',
  'utf8'
)

console.log(`catalog: ${THREE_PAGE_CASES.length} 条 -> ${path.relative(ROOT, OUT_CATALOG)}`)
for (const [prefix, cases] of groups) console.log(`  ${prefix}: ${cases.length}`)
console.log(`id map: ${path.relative(ROOT, OUT_MAP)}`)
