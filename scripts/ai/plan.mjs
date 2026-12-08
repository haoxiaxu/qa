#!/usr/bin/env node
/**
 * ai:plan —— 需求覆盖缺口 → 「该写什么用例」的矩阵。
 *
 * 它不生成用例，只回答三个问题：
 *   1. 哪些需求还没有用例 / 只验了正常路径；
 *   2. 每条缺哪个验证维度（正常/边界/异常/权限/幂等/一致性/埋点/视觉）；
 *   3. 生成时必须遵守的约束是什么（断言类型、语料键、指纹格式）。
 *
 * 产出物（都在 reports/case-drafts/<批次>/ 下）：
 *   plan.json      机器可读的缺口矩阵
 *   plan.md        人看的清单（按优先级排序）
 *   requests.jsonl 一条需求一行，喂给外部 AI 的输入
 *   prompt.md      生成契约：格式、规则、可用的断言类型与语料键
 *
 * 用法：
 *   node scripts/ai/plan.mjs
 *   node scripts/ai/plan.mjs --limit 20 --priority 高
 *   node scripts/ai/plan.mjs --req REQ-342-01
 *   node scripts/ai/plan.mjs --module 成果管理
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  DIMENSIONS, inferDimensions, coverageMap, currentCases, loadIndex,
  newBatchDir, ORACLE_TYPES, MODULES, MODULE_PREFIXES, corpusKeys, INDEX_FILE
} from './lib.mjs'
import { moduleOfSection } from '../../config/modules.mjs'
import { UI_REFS, UI_ACTION_NAMES } from '../../config/ui-contract.mjs'
import { EXPECT_PREDICATES } from '../../config/expects.mjs'

const argv = process.argv.slice(2)
const argOf = (name, fallback = '') => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback
}
const limit = Number(argOf('limit', '0')) || 0
const onlyPriority = argOf('priority')
const onlyReq = argOf('req')
const onlyModule = argOf('module')
const includeWaived = argv.includes('--include-waived')

const index = loadIndex()
const cases = currentCases()
const covered = coverageMap(cases)
/** 已登记豁免的需求默认不生成：豁免就是「有人判断过不测」，AI 再生成等于推翻人工结论 */
let waivers = {}
try {
  waivers = JSON.parse(fs.readFileSync(path.join(path.dirname(INDEX_FILE), '..', 'requirement-waivers.json'), 'utf8')).waivers || {}
} catch {
  waivers = {}
}

/** 高优先级需求：至少要「正常 + 边界/异常之一」，其余只要求「正常」 */
function requiredDimensions(priority) {
  return priority === '高' ? ['positive', 'boundary', 'exception'] : ['positive', 'exception']
}

const rows = index.requirements.map((r) => {
  const linked = covered.get(r.id) || []
  const dims = new Set(linked.map((c) => c.dimension).filter(Boolean))
  const need = requiredDimensions(r.priority)
  // 高优先级：边界与异常至少要有一个；其余：只要有正常路径就算过关
  const missing = need.filter((d) => (d === 'boundary' || d === 'exception')
    ? !need.some((x) => (x === 'boundary' || x === 'exception') && dims.has(x))
    : !dims.has(d))
  // 模块归属按需求所属版本查：同名章节号在不同版本归属不同模块
  const mod = moduleOfSection(r.section, r.version)
  const status = !linked.length ? 'gap' : missing.length ? 'partial' : 'covered'
  return {
    id: r.id,
    version: r.version || '',
    section: r.section,
    sectionTitle: r.sectionTitle,
    priority: r.priority || '',
    kind: r.kind || '',
    text: r.text,
    // 需求章节没挂到任何模块 = 还没开模块，不能凭空生成用例（前缀与表分组都会对不上）
    module: mod ? mod.name : '',
    status,
    existing: linked.map((c) => ({ id: c.id, title: c.title, tier: c.tier, assertType: c.assert && c.assert.type })),
    coveredDimensions: [...dims],
    missingDimensions: missing
  }
})

let targets = rows.filter((r) => r.status !== 'covered' || (r.priority === '高' && r.status === 'partial'))
const unmapped = targets.filter((r) => !r.module).length
targets = targets.filter((r) => r.module)
const waivedGaps = targets.filter((r) => waivers[r.id]).length
// 明确点名的需求（--req）优先于豁免；否则默认跳过已登记豁免的
if (!includeWaived && !onlyReq) targets = targets.filter((r) => !waivers[r.id])
if (onlyReq) targets = targets.filter((r) => r.id === onlyReq)
if (onlyPriority) targets = targets.filter((r) => r.priority === onlyPriority)
if (onlyModule) {
  // 模块名 → 需求：章节标题/章节 desc/条目标题任意一处包含模块名即算归属
  const inModule = new Set(
    index.requirements
      .filter((r) => {
        // 章节按「版本 + 章节号」定位：同名章节在不同版本是不同的小节
        const s = index.sections.find((x) => x.section === r.section && (x.version || '') === (r.version || ''))
        const hay = `${r.sectionTitle} ${s ? `${s.title} ${s.desc}` : ''}`
        return hay.includes(onlyModule)
      })
      .map((r) => r.id)
  )
  targets = targets.filter((r) => inModule.has(r.id))
}
targets.sort((a, b) => {
  const w = { 高: 0, 中: 1, 低: 2 }
  const d = (w[a.priority] ?? 3) - (w[b.priority] ?? 3)
  return d !== 0 ? d : a.id.localeCompare(b.id)
})
if (limit > 0) targets = targets.slice(0, limit)

const dir = newBatchDir()
const stat = {
  total: rows.length,
  gap: rows.filter((r) => r.status === 'gap').length,
  partial: rows.filter((r) => r.status === 'partial').length,
  covered: rows.filter((r) => r.status === 'covered').length,
  waivedGaps,
  unmapped
}
const plan = { version: '1.8.1', generatedAt: new Date().toISOString(), source: path.relative(path.dirname(INDEX_FILE), INDEX_FILE).replace(/\\/g, '/'), stat, targets }
fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan, null, 2), 'utf8')

// requests.jsonl：一条需求一行，AI 的输入
const reqLines = targets.map((t) => JSON.stringify({
  req: t.id,
  module: t.module,
  section: t.section,
  sectionTitle: t.sectionTitle,
  priority: t.priority,
  text: t.text,
  existing: t.existing,
  missingDimensions: t.missingDimensions
}))
fs.writeFileSync(path.join(dir, 'requests.jsonl'), reqLines.join('\n') + (reqLines.length ? '\n' : ''), 'utf8')

// prompt.md：生成契约
const oracleRows = Object.entries(ORACLE_TYPES)
  .map(([name, d]) => `| \`${name}\` | ${d.tier} | ${(d.required || []).join(', ') || '—'} | ${d.summary} |`)
  .join('\n')
const prompt = `# 用例草稿生成契约（1.8.1）

你是测试用例生产者。输入是 \`requests.jsonl\`（每条需求一行），输出必须是**严格 JSONL**：
一行一条用例，不要 Markdown 代码块、不要解释文字、不要多余空行。

## 输出字段

\`\`\`json
{"schemaVersion":2,"module":"成果集市","title":"取消关闭弹窗且停留详情页",
 "reqs":["REQ-331-01"],"tier":"ui","prio":"P1","dimension":"positive",
 "preconditions":["已登录且进入成果集市"],
 "steps":[{"id":"S1","text":"打开意向确认弹窗","action":"open.applyDialog"},{"id":"S2","text":"点击取消","action":"click.cancel"}],"inputs":[],
 "expected":[{"id":"E1","text":"弹窗关闭","check":{"ref":"dialog.root","pred":"hidden"}},{"id":"E2","text":"停留成果详情","check":{"ref":"@page","pred":"urlContains","value":"/achievementfair/detail/"}}],
 "assert":{"type":"ui.expect"},
 "fingerprint":"REQ-331-01|positive|cancelIntent",
 "why":"取消后不得提交申请且仍停留详情"}
\`\`\`

## 硬规则

1. \`reqs\` 必须来自输入的 \`req\`；\`fingerprint\` 必须是 \`<需求编号>|<dimension>|<行为键>\`。
2. \`dimension\` 取 ${Object.keys(DIMENSIONS).join(' / ')}；只补输入里 \`missingDimensions\` 列出的维度。
3. \`assert.type\` 只能用下表已注册的类型；没有合适类型时写 \`assert.type\` + \`newOracle:{name,summary,required}\`，该条不参与合并，等解释器补齐。
4. 业务值一律用引用，不写死：问句/关键词用 \`$CORPUS.<key>\`，日期区间用 \`$PARAM.<key>\`，样本 ID 用 \`$SAMPLE.<key>\`。
   可用语料键：${corpusKeys().join('、')}
5. schemaVersion 固定为 2。steps/expected 必须是带 id/text 的对象数组。ui.expect 的每步有 action/可选 args，每条预期有 check；setup/checks 由模型编译，不要另写不一致的副本。具名解释器的每条预期使用 verifies 绑定 assert.type。
6. 一条用例只验一个行为；同一行为的不同输入用多条用例 + 不同 fingerprint，不要塞进一条。

## 声明式能力（只允许这些名字；扩展实现后再生成用例）
refs: ${UI_REFS.join(', ')}，另有 @page 供 URL 谓词使用。
actions: ${UI_ACTION_NAMES.join(', ')}。当前动作不接受 args。
predicates: ${Object.keys(EXPECT_PREDICATES).join(', ')}。
ui.expect 至少两条独立 check，URL 的 value 只写 pathname。

## 已注册断言类型

| type | 端层 | 必填字段 | 说明 |
|---|---|---|---|
${oracleRows}

## 评审重点

- 预期与断言是否对得上（标题说「跳转」，断言里必须有 URL；标题说「条数」，断言里必须有 count）。
- 是否真的覆盖了 \`missingDimensions\`，而不是把「正常路径」换个标题再写一遍。
- 是否可复现：步骤里有没有「视情况」「酌情」这类无法执行的词。
`
fs.writeFileSync(path.join(dir, 'prompt.md'), prompt, 'utf8')

// plan.md：人看的清单
const lines = []
lines.push('# 用例生成计划（1.8.1）')
lines.push('')
lines.push(`需求 ${stat.total} 条：无用例 ${stat.gap}，覆盖不足 ${stat.partial}，已覆盖 ${stat.covered}；已登记豁免 ${stat.waivedGaps} 条不生成，未开模块 ${stat.unmapped} 条无法生成。本次目标 ${targets.length} 条。`)
lines.push('')
if (!targets.length) {
  lines.push('没有需要补的需求。')
} else {
  lines.push('| 需求 | 模块 | 优先级 | 章节 | 缺口维度 | 已有关联 |')
  lines.push('|---|---|---|---|---|---|')
  for (const t of targets) {
    lines.push(`| ${t.id} | ${t.module} | ${t.priority || '—'} | ${t.section} ${t.sectionTitle} | ${t.missingDimensions.join('、') || '—'} | ${t.existing.map((e) => e.id).join('、') || '—'} |`)
  }
  lines.push('')
  lines.push('## 需求原文')
  lines.push('')
  for (const t of targets) {
    lines.push(`### ${t.id}（${t.section} ${t.sectionTitle}｜${t.priority || '—'}）`)
    lines.push('')
    lines.push(t.text)
    lines.push('')
  }
}
fs.writeFileSync(path.join(dir, 'plan.md'), lines.join('\n'), 'utf8')

console.log(`=== 用例生成计划 ===`)
console.log(`  需求 ${stat.total}｜无用例 ${stat.gap}｜覆盖不足 ${stat.partial}｜已覆盖 ${stat.covered}｜豁免跳过 ${stat.waivedGaps}｜未开模块 ${stat.unmapped}`)
console.log(`  本次目标 ${targets.length} 条（按优先级排序${limit ? `，截断 ${limit}` : ''}）`)
for (const t of targets.slice(0, 12)) {
  console.log(`  ${t.id.padEnd(11)} ${String(t.priority || '—').padEnd(2)} 缺口 ${t.missingDimensions.join('/') || '—'}`)
}
if (targets.length > 12) console.log(`  ……另有 ${targets.length - 12} 条`)
console.log(`\n产物目录：${path.relative(process.cwd(), dir).replace(/\\/g, '/')}`)
console.log('  下一步：把 requests.jsonl + prompt.md 交给 AI，产出 draft.jsonl，再跑 npm run ai:validate')
