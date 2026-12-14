import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { runPythonJson, runPython } from '../lib/python.mjs'
import { normalizeReport, actualsOf } from '../workflow/execution.mjs'

const root = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(root, { recursive: true })
const temp = () => fs.mkdtempSync(path.join(root, 'u6-'))

function reportWith(id, attachments, passed = true) {
  return { suites: [{ specs: [{ title: `${id} 用例标题`, ok: passed,
    tests: [{ status: 'expected', expectedStatus: 'passed',
      results: [{ status: passed ? 'passed' : 'failed', duration: 12, attachments }] }] }] }] }
}

test('Agent 实际值按预期逐条归一化，缺检查也保留 null 占位', () => {
  const dir = temp()
  const shot = path.join(dir, 'shot.png'); fs.writeFileSync(shot, 'png')
  const session = {
    caseId: 'AI-001', checks: [
      { expectedId: 'E1', toolCallId: 'check1', observed: true, passed: true,
        actual: '已收藏', evidence: shot, seq: 2, pageId: 1, predicate: 'textEquals', value: '已收藏' },
      { expectedId: 'E2', toolCallId: 'check2', observed: true, passed: true,
        actual: 6, evidence: shot, seq: 3, pageId: 1, predicate: 'count', value: 1 }
    ],
    review: { stepsAdequate: true, expected: [
      { expectedId: 'E1', adequate: true, checkIds: ['check1'] },
      { expectedId: 'E2', adequate: true, checkIds: ['check2'] }
    ] },
    actions: [{ name: 'click', ok: true, seq: 1, pageId: 1 }, { name: 'finish', ok: true, seq: 4, pageId: 1 }],
    errors: []
  }
  const sessionFile = path.join(dir, 'agent-session.json'); fs.writeFileSync(sessionFile, JSON.stringify(session))
  const resultFile = path.join(dir, 'agent-result.json')
  fs.writeFileSync(resultFile, JSON.stringify({ caseId: 'AI-001', result: 'PASS', evidence: [sessionFile] }))
  const cases = [{ id: 'AI-001', executionMode: 'agent',
    expected: [{ id: 'E1', text: '已收藏', verification: { kind: 'textEquals', value: '已收藏' } },
      { id: 'E2', text: '收藏数 +1', verification: { kind: 'count', value: 1 } }] }]
  const out = normalizeReport(reportWith('AI-001', [{ name: 'agent-result', path: resultFile }]), cases, 'RUN-1')
  assert.equal(out.cases['AI-001'].result, 'PASS')
  assert.deepEqual(out.cases['AI-001'].actual, [
    { expectedId: 'E1', expected: '已收藏', actual: '已收藏', passed: true },
    { expectedId: 'E2', expected: 1, actual: 6, passed: true }
  ])
})

test('Script 实际值从 actual-values 附件读取，不改断言结果', () => {
  const dir = temp()
  const actualFile = path.join(dir, 'actual.json')
  fs.writeFileSync(actualFile, JSON.stringify([{ expectedId: 'E1', expected: '已收藏', actual: '未收藏', passed: false }]))
  const cases = [{ id: 'AI-002', executionMode: 'script', assert: { type: 'ui.expect' }, expected: [{ id: 'E1', text: '已收藏' }] }]
  const out = normalizeReport(reportWith('AI-002', [{ name: 'actual-values', path: actualFile }], false), cases, 'RUN-1')
  assert.equal(out.cases['AI-002'].result, 'FAIL')
  assert.deepEqual(out.cases['AI-002'].actual, [{ expectedId: 'E1', expected: '已收藏', actual: '未收藏', passed: false }])
})

test('没有实际值附件时 normalized-results 不编造 actual', () => {
  const cases = [{ id: 'AI-003', executionMode: 'script', assert: { type: 'ui.expect' }, expected: [{ id: 'E1', text: 'x' }] }]
  const out = normalizeReport(reportWith('AI-003', []), cases, 'RUN-1')
  assert.equal(out.cases['AI-003'].actual, undefined)
})

test('回填：执行结果写期望/实际/结论，证据用任务内相对路径超链接', () => {
  const dir = temp()
  fs.mkdirSync(path.join(dir, 'runs/RUN-1'), { recursive: true })
  const shot1 = path.join(dir, 'runs/RUN-1/a.png'); fs.writeFileSync(shot1, 'a')
  const shot2 = path.join(dir, 'runs/RUN-1/b.png'); fs.writeFileSync(shot2, 'b')
  const xlsx = path.join(dir, 'review.xlsx')
  runPython('-c', [`
import openpyxl, sys
wb = openpyxl.Workbook(); ws = wb.active; ws.title = "用例总表"
ws.append(["用例编号", "执行状态", "执行结果", "备注", "审核结论"])
ws.append(["AI-001", None, None, "人工备注保留", "通过"])
ws.append(["AI-002", None, None, "", "通过"])
wb.save(sys.argv[1])
`, xlsx])
  const results = path.join(dir, 'results.json')
  fs.writeFileSync(results, JSON.stringify({ cases: {
    'AI-001': { result: 'FAIL', runId: 'RUN-1', at: '2026-12-13T10:00:00.000Z', durationMs: 88,
      actual: [{ expectedId: 'E1', expected: '已收藏', actual: '未收藏', passed: false }],
      attribution: { status: 'CLASSIFIED', classification: 'PRODUCT' },
      evidence: [shot1, shot2], error: '断言不符' },
    'AI-002': { result: 'PASS', runId: 'RUN-1', at: '2026-12-13T10:00:00.000Z', durationMs: 20,
      evidence: [path.join(dir, '..', 'outside.png')], error: '' }
  } }))
  runPython('scripts/case-table/backfill_xlsx.py', ['--xlsx', xlsx, '--results', results])
  const doc = runPythonJson('-c', [`
import json, openpyxl, sys
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb["用例总表"]
cols = {str(c.value): c.column for c in ws[1]}
out = []
for row in range(2, ws.max_row + 1):
    cell = ws.cell(row=row, column=cols["证据"])
    out.append({
      "id": ws.cell(row=row, column=cols["用例编号"]).value,
      "status": ws.cell(row=row, column=cols["执行状态"]).value,
      "result": ws.cell(row=row, column=cols["执行结果"]).value,
      "batch": ws.cell(row=row, column=cols["执行批次"]).value,
      "evidence": cell.value,
      "link": cell.hyperlink.target if cell.hyperlink else None,
      "note": ws.cell(row=row, column=cols["备注"]).value,
    })
print(json.dumps(out, ensure_ascii=False))
`, xlsx])
  const first = doc.find((row) => row.id === 'AI-001')
  assert.equal(first.status, 'FAIL')
  assert.match(first.result, /E1 期望：已收藏 实际：未收藏 结论：FAIL/)
  assert.match(first.result, /归因：PRODUCT（CLASSIFIED）/)
  assert.match(first.batch, /^RUN-1 2026-12-13 10:00:00$/)
  assert.equal(first.evidence, 'runs/RUN-1/a.png\nruns/RUN-1/b.png')
  assert.equal(first.link, 'runs/RUN-1')
  assert.equal(first.note, '人工备注保留')
  const second = doc.find((row) => row.id === 'AI-002')
  assert.match(second.result, /未记录实际值（结论：PASS）/)
  assert.equal(second.evidence, null, '任务目录外的证据不得写入')
  assert.equal(second.link, null)
})

test('一条预期对应多条检查：保留每条实际值，第一次失败不会被最后一次通过覆盖', () => {
  const testCase = { id: 'AI-002', expected: [{ id: 'E1', text: '列表显示已启用', verification: { kind: 'textEquals', value: '已启用' } }] }
  const aggregated = actualsOf(testCase, [
    { expectedId: 'E1', predicate: 'textEquals', actual: '已停用', passed: false },
    { expectedId: 'E1', predicate: 'visible', actual: true, passed: true }
  ])[0]
  assert.equal(aggregated.passed, false)
  assert.equal(aggregated.checkActuals.length, 2)
  assert.match(aggregated.actual, /已停用/)
  assert.equal(actualsOf(testCase, [{ expectedId: 'E1', predicate: 'textEquals', actual: '已停用', passed: false }])[0].actual, '已停用')
})
