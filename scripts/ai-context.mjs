/**
 * AI 协作上下文包：把「一条需求 + 现有用例 + 可复用页面对象/样本 + 环境约束」
 * 组装成一份 Markdown，交给外部 AI 生成/补全用例。
 *
 * 本工程**不内置模型**，只提供稳定契约：
 *   ai:context → AI 产出 spec 代码 → 人工/静态检查 → qa:run → ai:evidence
 *
 * 用法：
 *   node scripts/ai-context.mjs --req REQ-311-01
 *   node scripts/ai-context.mjs --req REQ-311-01 --out reports/ai/REQ-311-01.md
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expandCatalog } from './lib/catalog.mjs'
import { scanSpecs } from './lib/implemented.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--req') out.req = argv[++i]
    else if (k.startsWith('--req=')) out.req = k.slice('--req='.length)
    else if (k === '--out') out.out = argv[++i]
    else if (k.startsWith('--out=')) out.out = k.slice('--out='.length)
    else if (k === '--json') out.json = true
    else if (k === '--help' || k === '-h') out.help = true
    else throw new Error(`未知参数：${k}`)
  }
  return out
}

function envKeys() {
  const file = path.join(ROOT, '.env')
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => /^([A-Z0-9_]+)\s*=/.exec(l)?.[1])
    .filter(Boolean)
}

function pageObjects() {
  const file = path.join(ROOT, 'src', 'pages', 'index.ts')
  if (!fs.existsSync(file)) return []
  return [...fs.readFileSync(file, 'utf8').matchAll(/export\s+\{\s*([A-Za-z0-9_]+)\s*\}\s+from\s+'([^']+)'/g)].map(
    (m) => ({ name: m[1], file: m[2] })
  )
}

function build({ reqId }) {
  const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'requirements', 'index.json'), 'utf8'))
  const req = (index.requirements || []).find((r) => r.id === reqId)
  if (!req) throw new Error(`需求索引里找不到 ${reqId}；先跑 npm run req:index`)
  const all = expandCatalog()
  const cases = all.filter((c) => (c.reqs || []).includes(reqId))
  const scan = scanSpecs(path.join(ROOT, 'specs'))
  const located = new Map([...scan.cases.values()].map((c) => [c.id, c]))

  const lines = []
  lines.push(`# AI 用例上下文 · ${req.id}`)
  lines.push('')
  lines.push('## 需求原文')
  lines.push('')
  lines.push(`- 章节：${req.section} ${req.sectionTitle || ''}`)
  lines.push(`- 优先级：${req.priority || '-'}｜类型：${req.kind || '-'}`)
  lines.push('')
  lines.push(`> ${req.text}`)
  lines.push('')

  lines.push(`## 现有用例（${cases.length} 条）`)
  lines.push('')
  if (!cases.length) lines.push('无。需要在 config/case-catalog.mjs 先登记，再生成/补全 spec。')
  for (const c of cases) {
    const hit = located.get(c.id)
    const state = !hit ? '缺 spec' : hit.implemented ? '已实现' : '骨架/挂起'
    lines.push(`- ${c.id}｜${c.title}｜@${c.tier} @${c.prio}｜${state}`)
    if (hit) lines.push(`  - 位置：${path.relative(ROOT, hit.file).replace(/\\/g, '/')}:${hit.startLine}`)
    if (c.blocked) lines.push(`  - 挂起原因：${c.blocked}`)
    if (c.params) lines.push(`  - 参数化：${c.params.map((p) => p.key).join(' / ')}（${c.params.length} 组）`)
  }
  lines.push('')

  lines.push('## 可复用页面对象')
  lines.push('')
  for (const p of pageObjects()) {
    const rel = p.file.replace(/^\.\//, '')
    lines.push(`- ${p.name}（src/pages/${rel.endsWith('.ts') ? rel : `${rel}.ts`}）`)
  }
  lines.push('')

  lines.push('## 样本与提示词')
  lines.push('')
  lines.push('- `src/fixtures/samples.ts`：`SAMPLES`（成果/商机 ID 等）、`FIXTURES`（固定样本）、`PROMPTS`（提问文本）')
  lines.push('- 禁止在 spec 里写死 ID/时间/环境地址；用样本常量或 `paramStats` 提供的数据组')
  lines.push('')

  lines.push('## 环境与开关')
  lines.push('')
  const keys = envKeys()
  lines.push(`- .env 已配置键：${keys.length ? keys.join(', ') : '（无 .env）'}`)
  lines.push('- 只读模式默认排除 `@write`；写用例必须带 `@write` 并由 `--mode write` 审批')
  lines.push('- `PW_STATIC=1` 时只做 collection，不连环境')
  lines.push('')

  lines.push('## 产出约束（必须遵守）')
  lines.push('')
  lines.push('1. 只改用例体，不改编号与标题；编号来自 `config/case-ids.json`，改标题用 `npm run ids:rename`。')
  lines.push('2. 断言必须用 `must* / should* / sanity*` 或 `expect` 封装，禁止裸 `expect` 兜底。')
  lines.push('3. 挂起必须用 `blocked.notImplemented/missingSample/envBlocked`，不许 `test.skip` 静默跳过。')
  lines.push('4. 标题承诺与断言一致：跳转→URL，提交→@write/请求断言，条数→count，占比→数值。')
  lines.push('5. 失败指纹：`docs/known-failures-<版本>.json` 的 `match` 必须能命中真实错误消息。')
  lines.push('6. 完成后跑 `npm run qa:check`、`npm run specs:check`，再用 `npm run qa -- --grep <ID>` 实测。')
  lines.push('')

  return { req, cases, markdown: lines.join('\n') }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help || !args.req) {
    console.log('用法: node scripts/ai-context.mjs --req REQ-311-01 [--out <file.md>] [--json]')
    return args.help ? 0 : 2
  }
  const built = build({ reqId: args.req })
  if (args.json) {
    console.log(JSON.stringify({ req: built.req, cases: built.cases }, null, 2))
    return 0
  }
  if (args.out) {
    const file = path.resolve(ROOT, args.out)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, built.markdown, 'utf8')
    console.log(`已写入 ${path.relative(ROOT, file)}`)
  } else {
    console.log(built.markdown)
  }
  return 0
}

try {
  process.exit(main())
} catch (err) {
  console.error(`AI 上下文生成失败：${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
