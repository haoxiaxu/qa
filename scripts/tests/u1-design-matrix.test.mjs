import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { runPythonJson } from '../lib/python.mjs'
import { DESIGN_DIMENSIONS, DIMENSION_KEYS } from '../../config/design-dimensions.mjs'
import { buildDesignMatrix, applicabilityOf } from '../workflow/design-matrix.mjs'

const parent = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(parent, { recursive: true })
const temp = fs.mkdtempSync(path.join(parent, 'u1-'))
const ARTIFACTS = path.join(ROOT, 'scripts/workflow/artifacts.py')

const rule = (id, condition, expected, extra = {}) => ({ id, condition, expected, sourceQuote: expected,
  basis: 'requirement', status: 'confirmed', ...extra })
const scene = (id, ruleId, dimension, dimensions = []) => ({ id, rules: [ruleId], dimension, dimensions,
  title: id, reqs: ['REQ-1'], steps: ['步骤'], expected: ['预期'] })

test('维度口径固定为 11 类且键唯一', () => {
  assert.equal(DESIGN_DIMENSIONS.length, 11)
  assert.equal(new Set(DIMENSION_KEYS).size, 11)
  assert.deepEqual(DIMENSION_KEYS.slice(0, 3), ['normal', 'boundary', 'exception'])
})

test('规则 × 维度三种状态：已有场景 / 不适用必须显式声明 / 缺口', () => {
  const matrix = buildDesignMatrix({
    rules: [
      rule('RULE-1', '取消意向确认后停留详情', '弹窗关闭并停留详情',
        { notApplicableDimensions: ['boundary'], dimensionReasons: { boundary: '取消确认没有数值边界' } }),
      rule('RULE-2', '收藏成果后刷新页面', '仍显示已收藏'),
      rule('RULE-3', '列表每页显示 10 条', '可以翻页查看下一页')
    ],
    plan: { scenarios: [
      scene('SCENE-1', 'RULE-1', 'positive', ['normal']),
      scene('SCENE-2', 'RULE-2', 'positive', ['normal', 'persistence'])
    ] }
  })
  const cell = (ruleId, dim) => matrix.cells.find((item) => item.ruleId === ruleId && item.dimension === dim)
  assert.equal(cell('RULE-1', 'normal').status, 'HAS_SCENARIO')
  assert.equal(cell('RULE-1', 'boundary').status, 'NOT_APPLICABLE')
  assert.match(cell('RULE-1', 'boundary').reason, /没有数值边界/)
  assert.equal(cell('RULE-2', 'persistence').status, 'HAS_SCENARIO')
  assert.equal(cell('RULE-3', 'pagination').status, 'GAP')
  assert.match(cell('RULE-3', 'pagination').reason, /翻页|分页/)
  assert.equal(cell('RULE-3', 'normal').status, 'GAP')
  assert.equal(matrix.summary.total, 33)
  assert.equal(matrix.summary.hasScenario, 3)
  assert.ok(matrix.gaps.length > 0)
})

test('已确认规则缺少关键词：判待确认缺口，不替业务断言不适用', () => {
  // 规则没写「并发」不代表并发一定不适用：不能靠关键词缺席判 NOT_APPLICABLE。
  const ruleNoSignal = rule('RULE-12', '查看成果详情', '展示成果名称', { sideEffects: 'read' })
  const concurrency = applicabilityOf(ruleNoSignal, 'concurrency')
  assert.equal(concurrency.applicable, true)
  assert.match(concurrency.reason, /待确认/)
  const matrix = buildDesignMatrix({ rules: [ruleNoSignal], plan: { scenarios: [] } })
  assert.equal(matrix.cells.find((item) => item.dimension === 'concurrency').status, 'GAP')
  assert.match(matrix.cells.find((item) => item.dimension === 'concurrency').reason, /待确认/)
  // 显式声明不适用时才落 NOT_APPLICABLE。
  const declared = rule('RULE-13', '查看成果详情', '展示成果名称',
    { notApplicableDimensions: ['concurrency'], dimensionReasons: { concurrency: '单用户只读页面' } })
  assert.equal(applicabilityOf(declared, 'concurrency').applicable, false)
})

test('未确认规则的维度不落成不适用，只落成待确认缺口', () => {
  const pending = rule('RULE-9', '编辑成果名称', '保存成功', { status: 'toConfirm' })
  const result = applicabilityOf(pending, 'persistence')
  assert.equal(result.applicable, true)
  assert.match(result.reason, /待确认/)
  const matrix = buildDesignMatrix({ rules: [pending], plan: { scenarios: [] } })
  for (const cell of matrix.cells) {
    assert.notEqual(cell.status, 'NOT_APPLICABLE')
    assert.equal(cell.status, 'GAP')
  }
})

test('只读规则明确声明时不适用；写操作规则必须有持久化场景', () => {
  const readOnly = rule('RULE-10', '查看成果详情', '展示成果名称', { sideEffects: 'read' })
  assert.equal(applicabilityOf(readOnly, 'persistence').applicable, false)
  assert.match(applicabilityOf(readOnly, 'persistence').reason, /只读/)
  const write = rule('RULE-11', '编辑成果名称后保存', '保存成功', { sideEffects: 'write' })
  assert.equal(applicabilityOf(write, 'persistence').applicable, true)
  assert.equal(applicabilityOf(write, 'idempotency').applicable, true)
})

test('旧 dimension 映射到设计维度，但 dimensions 声明优先', () => {
  const matrix = buildDesignMatrix({
    rules: [rule('RULE-1', '收藏成果', '收藏成功')],
    plan: { scenarios: [scene('SCENE-1', 'RULE-1', 'positive', [])] }
  })
  assert.equal(matrix.cells.find((c) => c.ruleId === 'RULE-1' && c.dimension === 'normal').status, 'HAS_SCENARIO')
  const explicit = buildDesignMatrix({
    rules: [rule('RULE-2', '收藏成果', '收藏成功')],
    plan: { scenarios: [{ ...scene('SCENE-2', 'RULE-2', 'positive', []), dimensions: ['persistence'] }] }
  })
  assert.equal(explicit.cells.find((c) => c.ruleId === 'RULE-2' && c.dimension === 'persistence').status, 'HAS_SCENARIO')
  // dimensions 是增量：没有 positive 的旧 dimension 时，normal 不能被隐式算作已覆盖
  const noPositive = buildDesignMatrix({
    rules: [rule('RULE-3', '收藏成果', '收藏成功')],
    plan: { scenarios: [{ ...scene('SCENE-3', 'RULE-3', 'exception', []), dimensions: ['persistence'] }] }
  })
  assert.equal(noPositive.cells.find((c) => c.ruleId === 'RULE-3' && c.dimension === 'normal').status, 'GAP')
})

test('CLI：默认 advisory 通过，--strict 在缺口时失败', () => {
  const rulesFile = path.join(temp, 'rules.json')
  const planFile = path.join(temp, 'plan.json')
  const out = path.join(temp, 'design-matrix.json')
  fs.writeFileSync(rulesFile, JSON.stringify({ rules: [rule('RULE-1', '列表每页 10 条', '可翻页')] }))
  fs.writeFileSync(planFile, JSON.stringify({ scenarios: [] }))
  const cli = ['scripts/workflow/design-matrix.mjs', '--rules', rulesFile, '--plan', planFile, '--out', out]
  const normal = spawnSync(process.execPath, cli, { cwd: ROOT, encoding: 'utf8', windowsHide: true })
  assert.equal(normal.status, 0, normal.stderr)
  const doc = JSON.parse(fs.readFileSync(out, 'utf8'))
  assert.equal(doc.summary.gap > 0, true)
  const strict = spawnSync(process.execPath, [...cli, '--strict'], { cwd: ROOT, encoding: 'utf8', windowsHide: true })
  assert.equal(strict.status, 1)
  assert.match(strict.stderr, /strict/)
})

test('工作簿新增设计维度矩阵 Sheet，且不影响原审核页', () => {
  const matrix = buildDesignMatrix({
    rules: [rule('RULE-1', '取消意向确认', '停留详情')],
    plan: { scenarios: [scene('SCENE-1', 'RULE-1', 'positive', ['normal'])] }
  })
  const payload = path.join(temp, 'workbook-data.json')
  const xlsx = path.join(temp, 'review.xlsx')
  fs.writeFileSync(payload, JSON.stringify({ version: '1.8.2', requirements: [], exclusions: [], rules: [], gaps: [],
    rows: [], ruleTrace: [], imageEvidence: [], evidence: [], notes: [], designMatrix: matrix }))
  runPythonJson(ARTIFACTS, ['workbook', '--source', payload, '--target', xlsx])
  const probe = runPythonJson('-c', [`
import json, openpyxl, sys
wb = openpyxl.load_workbook(sys.argv[1], read_only=True)
ws = wb['设计维度矩阵']
rows = list(ws.iter_rows(values_only=True))
print(json.dumps({'sheets': wb.sheetnames, 'rows': len(rows), 'header': list(rows[0])[:5], 'first': list(rows[1])[:5]}, ensure_ascii=False))
`, xlsx])
  assert.ok(probe.sheets.includes('用例总表'))
  assert.ok(probe.sheets.includes('设计维度矩阵'))
  assert.deepEqual(probe.header, ['规则编号', '维度', '状态', '判定理由', '关联场景'])
  assert.equal(probe.rows, 12)
  assert.ok(probe.first[2] === '已有场景' || probe.first[2] === '不适用' || probe.first[2] === '缺口')
})

test('设计维度矩阵缺失时工作簿保持原样', () => {
  const payload = path.join(temp, 'plain-data.json')
  const xlsx = path.join(temp, 'plain.xlsx')
  fs.writeFileSync(payload, JSON.stringify({ version: '1.8.2', requirements: [], exclusions: [], rules: [], gaps: [],
    rows: [], ruleTrace: [], imageEvidence: [], evidence: [], notes: [] }))
  runPythonJson(ARTIFACTS, ['workbook', '--source', payload, '--target', xlsx])
  const probe = runPythonJson('-c', [`
import json, openpyxl, sys
wb = openpyxl.load_workbook(sys.argv[1], read_only=True)
print(json.dumps({'sheets': wb.sheetnames}))
`, xlsx])
  assert.ok(!probe.sheets.includes('设计维度矩阵'))
  assert.ok(probe.sheets.includes('用例总表'))
})
