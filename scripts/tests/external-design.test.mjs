import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from '../workflow/cli.mjs'
import { startWorkflow, continueWorkflow, taskDirectory } from '../workflow/engine.mjs'
import { read, write } from '../workflow/model.mjs'
import { loadCaseFile } from '../lib/case-source.mjs'

test('外部设计从需求到 Excel，遗漏排序会要求补齐，审批前不执行', async () => {
  fs.mkdirSync('.tmp-verify', { recursive: true })
  const root = fs.mkdtempSync(path.resolve('.tmp-verify/external-'))
  process.env.QA_TASK_ROOT = root
  const doc = path.join(root, '推荐卡片1.8.txt')
  const sourceQuote = '支持按相关度/评分/收藏数排序，默认展示前4条，点击【查看更多】加载下一批。'
  fs.writeFileSync(doc, sourceQuote)
  const task = await startWorkflow(parseArgs(['start', '--doc', doc, '--modules', 'AI助手', '--url', 'http://127.0.0.1:1', '--external-design']))
  const dir = taskDirectory(task.id), folder = path.join(dir, 'external-design')
  const respond = async (stage, answer) => {
    const pending = read(path.join(folder, 'pending.json'))
    assert.ok(pending.length)
    for (const { request, response } of pending) {
      assert.ok(request.startsWith(stage), request)
      assert.ok(fs.readFileSync(path.join(folder, request), 'utf8').includes(response))
      write(path.join(folder, response), answer(request))
    }
    return continueWorkflow({ task: task.id })
  }
  assert.equal(task.state, 'AWAITING_DESIGN')
  await respond('scope-', () => ({ blocks: [{ id: 'B0001', module: 'AI', priority: '高' }] }))
  const keys = ['相关度', '评分', '收藏数']
  const items = [
    ...keys.map((key) => [`切换到按${key}排序`, `卡片顺序与该样本按${key}排序的基准清单一致`]),
    ['首次返回推荐列表', '首屏最多展示4条'],
    ['点击查看更多', '加载下一批成果卡片']
  ]
  await respond('rules-', () => ({ rules: items.map(([condition, expected]) => ({
    sourceBlock: 'B0001', sourceQuote, condition, expected, status: 'confirmed', basis: 'requirement', imageDependent: false
  })) }))
  const { rules } = read(path.join(dir, 'rules.json'))
  const req = rules[0].requirementId
  const inputs = ['问句：推荐智能制造领域的成果']
  const scenes = [0, 1, 2, 3, 3, 3, 4].map((k, i) => {
    const boundary = k === 3
    const sample = boundary ? `该问句恰好命中${i}条成果` : k === 4 ? '该问句命中多于首屏容量的成果' : '有排序基准清单，各字段排序结果不同且无并列值'
    const expected = boundary ? `本轮首屏展示${Math.min(4, i)}条成果卡片` : items[k][1]
    return { reqs: [req], rules: [rules[k].id], title: boundary ? `${sample}时${expected}` : items[k][0],
      dimension: boundary ? 'boundary' : 'positive', conditions: { sample },
      steps: ['在智能数据分析新会话发送指定问句，等待本轮回答完成', boundary ? '核对本轮回答首屏的成果卡片数量' : items[k][0]],
      expected: [expected], observed: ['未验证：离线设计'], checks: [{ ruleId: rules[k].id, check: boundary ? 'agent.verify' : 'manual.verify', status: '可执行' }] }
  })
  await respond('plan-', () => ({ schemaVersion: 1, scenarios: scenes.slice(1) }))
  await respond('plan-1-a2', () => ({ schemaVersion: 1, scenarios: scenes }))
  const ready = await respond('batch-', (file) => {
    const batch = file.match(/^batch-\d+/)[0]
    const { scenarios } = read(path.join(dir, 'generate', batch + '.input.json'))
    return { gaps: [], cases: scenarios.map((s) => {
      const count = s.dimension === 'boundary'
      return { schemaVersion: 3, scenarioId: s.id, module: 'AI 助手', reqs: [req], title: s.title, dimension: s.dimension,
        fingerprint: `${req}|${s.dimension}|cards${s.id.slice(-3)}`, tier: 'ui', prio: 'P1', sideEffects: 'write', identity: 'viewer',
        executionMode: count ? 'agent' : 'manual', ...(!count ? { manualReason: '逐条比对样本清单与卡片编号' } : {}),
        preconditions: ['已登录具备查询权限的测试账号', s.conditions.sample], inputs,
        steps: s.steps.map((text, i) => ({ id: 'S' + (i + 1), text })),
        expected: [{ id: 'E1', text: s.expected[0], ruleId: s.rules[0], ...(count ? {
          verification: { kind: 'count', targetHint: '本轮回答首屏可见的成果卡片', value: Number(s.expected[0].match(/\d+/)[0]) }
        } : {}) }] }
    }) }
  })
  assert.equal(ready.state, 'AWAITING_REVIEW')
  assert.deepEqual(ready.runs, [])
  assert.deepEqual(read(path.join(folder, 'pending.json')), [])
  const { cases } = loadCaseFile({ file: path.join(dir, 'review.xlsx'), refresh: true })
  assert.equal(cases.length, 7)
  assert.equal(cases.filter((c) => c.executionMode === 'manual').length, 4)
})
