import fs from 'node:fs'
import { CATALOG } from '../../config/case-catalog.mjs'

const cs = CATALOG.AI
const L = []
L.push("import { test } from '../../src/fixtures/ui'")
L.push("import { test as apiTest } from '../../src/fixtures/api'")
L.push("import { runAiCase, runAiUiCase } from '../../src/capabilities'")
L.push('')
L.push('/**')
L.push(' * AI 助手｜评审后用例 1–34 条（唯一范围）')
L.push(' *')
L.push(' * 范围来源：用户提供的评审后 AI 助手用例表，共 34 条：')
L.push(' * 首页与能力气泡 11 条 + 成果检索与推荐卡片 23 条。')
L.push(' * 成果集市、成果推广及其他 AI 模块全部不在本轮范围内。')
L.push(' */')
L.push('')
L.push("test.describe('AI 助手｜评审后 34 条 @181', () => {")
for (const c of cs) {
  const api = c.tier === 'api'
  const fn = api ? 'runAiCase' : 'runAiUiCase'
  const fixture = api ? 'apiTest' : 'test'
  const args = api ? '{ api }' : '{ ui }'
  const argName = api ? 'api' : 'ui'
  const tag = api ? '@api' : '@ui'
  L.push(`  ${fixture}('${c.id} ${c.title} @${c.prio} ${tag}', async (${args}) => {`)
  const req = c.req || (Array.isArray(c.reqs) ? c.reqs[0] : '')
  L.push(`    // @req ${req}`)
  L.push(`    await ${fn}(${argName}, '${c.id}')`)
  L.push('  })')
  L.push('')
}
L.push('})')
L.push('')
fs.writeFileSync(new URL('../../specs/ai/3.1.1-AI助手已实现范围.spec.ts', import.meta.url), L.join('\n'))
console.log('wrote', cs.length)
