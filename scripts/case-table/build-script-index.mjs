#!/usr/bin/env node
/**
 * 生成「用例编号 → 测试脚本位置 → 语义动作 → 是否调用 AI」索引。
 *
 * 用途：人工审核时不用在 17 个 spec 里逐个搜编号。
 * 编号只是展示键；脚本分支由 catalog 里的 action 决定。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CATALOG } from '../../config/case-catalog.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = path.join(ROOT, 'docs', '用例-脚本索引.md')

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
  )
}

const cases = Object.values(CATALOG).flat()
const locations = new Map()

for (const file of walk(path.join(ROOT, 'specs')).filter((f) => f.endsWith('.ts'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .forEach((line, i) => {
      const byCase = line.match(/run(?:Ai|AiUi|Market|Promotion)Case\([^,]+,\s*['"]([^'"]+)/)
      const byTitle = line.match(/\btest\(\s*['"]([A-Z]+-\d{3})\b/)
      const id = byCase?.[1] || byTitle?.[1]
      if (id && !locations.has(id)) locations.set(id, `${rel}:${i + 1}`)
    })
}

function usesAi(c) {
  const a = String(c.action || '')
  if (a === 'search.api' || a === 'market' || a === 'promotion') return '否'
  if (c.tier === 'ui' && (a.startsWith('home.') || a === 'ai.history')) return '否'
  if (a === 'search.ui' || a.startsWith('ai.')) return '是'
  return '待确认'
}

const rows = cases.map((c) => {
  const loc = locations.get(c.id) || '未找到'
  return `| ${c.id} | ${c.title} | \`${loc}\` | \`${c.action || '-'}\` | ${usesAi(c)} |`
})

const aiCount = rows.filter((r) => r.includes('| 是 |')).length
const noAiCount = rows.filter((r) => r.includes('| 否 |')).length

const content = `# 三页面用例脚本索引

- 用例总数：${cases.length}
- 调用 AI 生成：${aiCount} 条（同动作组共用同一提示词；成功结果复用）
- 不调用 AI：${noAiCount} 条（页面只读或直连检索接口）
- 断言入口：\`src/capabilities/case-oracle.ts\`
- 分支依据：\`config/case-catalog.mjs\` 的 \`action\`，不是自动化编号

| 用例 | 标题 | 脚本位置 | 语义动作 | 调用 AI |
|---|---|---|---|---|
${rows.join('\n')}
`

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, content, 'utf8')
console.log(`index: ${cases.length} cases -> ${path.relative(ROOT, OUT)}`)
console.log(`  AI: ${aiCount}, no-AI: ${noAiCount}, missing: ${rows.filter((r) => r.includes('未找到')).length}`)
