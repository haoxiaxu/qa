/**
 * WP5.1 验收：正式需求基线审批凭据、approve-only 暂停点、回归可执行用例门禁、
 * 回归计划指纹与缺口审批门禁、图片证据完整性、快照/任务身份统一。
 *
 * 全部使用临时目录与夹具，不触碰正式 reports/workflows 与 docs/requirement-governance。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { RUNTIME_ROOT as ROOT } from '../lib/qa-runtime.mjs'
import { read, write, digest } from '../workflow/model.mjs'
import {
  snapshotFromTask, createVersion, readVersion, baselineCompleteness
} from '../workflow/requirement-versions.mjs'
import { PROJECT_CONFIG } from '../../config/project-settings.mjs'
import { graphHashOf } from '../workflow/impact-graph.mjs'
import {
  loadTaskAssets, casesSourceNote, assertFormalExecutableCases, assertPlanCasesExecutable
} from '../workflow/governance-load.mjs'
import {
  buildBaselinePlan, buildPlanReport, writeRegressionArtifacts, reviewRegressionPlan,
  loadRegressionPlan, assertPlanExecutable, regressionPlanHash, PLAN_HASH_VERSION
} from '../workflow/regression-planner.mjs'
import { startWorkflow, continueWorkflow, taskDirectory } from '../workflow/engine.mjs'
import { parseArgs } from '../workflow/cli.mjs'
import { runPythonJson, resolvePython } from '../lib/python.mjs'
import { buildFixture, fixtureApproval } from './governance-fixtures.mjs'

const parent = path.join(ROOT, '.tmp-verify')
fs.mkdirSync(parent, { recursive: true })
const temp = fs.mkdtempSync(path.join(parent, 'wp51-'))
process.env.QA_TASK_ROOT = path.join(temp, 'workflows')
const GOV = path.join(temp, 'governance')
process.env.QA_GOVERNANCE_ROOT = GOV
const fixture = buildFixture(GOV)
const snap181 = readVersion('1.8.1')

const json = (name, value) => { fs.mkdirSync(path.dirname(name), { recursive: true }); fs.writeFileSync(name, JSON.stringify(value, null, 2)) }

/** 建立模拟任务目录：document/index/rules/evidence 齐全，approval 绑定真实文件哈希。 */
function makeTaskFixture(name, options = {}) {
  const {
    state = 'APPROVED', withApproval = true, version = '1.8.1', modules = ['MARKET'],
    baseUrl = 'http://127.0.0.1:12345', document = null, evidence = [], rules = null,
    removeApproved = false, tamperApproved = false, tamperInput = false, secret = false
  } = options
  const dir = path.join(temp, 'task-fixtures', name)
  fs.mkdirSync(dir, { recursive: true })
  const blocks = document?.blocks || [
    { id: 'B0001', section: '3.1', text: '点击提交后，系统校验必填项并弹出结果提示。', imageRefs: [] },
    { id: 'B0002', section: '3.1', text: '结果提示中必须显示审核状态与审核人。', imageRefs: [] }
  ]
  const requirements = options.requirements || blocks.map((block, i) => ({
    id: `REQ-181-31-0${i + 1}`, section: '3.1', module: 'MARKET', priority: '中', text: block.text, blockId: block.id
  }))
  const ruleList = rules || requirements.map((req, i) => ({
    id: `RULE-181-0${i + 1}`, requirementId: req.id, sourceBlock: req.blockId, sourceQuote: req.text,
    condition: '条件', expected: '预期', basis: 'requirement', status: 'confirmed'
  }))
  json(path.join(dir, 'document.json'), { schemaVersion: 1, blocks })
  json(path.join(dir, 'index.json'), { schemaVersion: 1, version, requirements, exclusions: [], notes: [] })
  json(path.join(dir, 'rules.json'), { schemaVersion: 1, rules: ruleList })
  json(path.join(dir, 'evidence.json'), { schemaVersion: 1, items: evidence })
  json(path.join(dir, 'plan.json'), { schemaVersion: 1, scenarios: [] })
  const sourceName = '需求1.8.1.txt'
  const sourceText = `需求原文 ${name}`
  fs.writeFileSync(path.join(dir, sourceName), sourceText)
  const inputFiles = ['document.json', 'index.json', 'rules.json', 'evidence.json', 'plan.json']
  const inputs = Object.fromEntries(inputFiles.map((file) => [file, digest(fs.readFileSync(path.join(dir, file))) ]))
  const approvedFile = path.join(dir, 'approved.xlsx')
  fs.writeFileSync(approvedFile, Buffer.from(`approved-table-bytes:${name}`))
  const tableHash = digest(fs.readFileSync(approvedFile))
  const approval = {
    at: '2026-12-10T08:00:00.000Z', revision: 1, tableHash, inputs,
    runtimeHash: digest(`runtime:${name}`),
    targetHash: digest({ version, modules, baseUrl }),
    projectHash: projectDigest(),
    models: [{ id: 'MODEL-SECRET-001', title: 'MODEL-SECRET-TITLE' }],
    excluded: [], gaps: [], exclusions: []
  }
  if (secret) { approval.token = 'SECRET-TOKEN-DO-NOT-COPY'; approval.apiKey = 'sk-secret-do-not-copy' }
  const task = {
    schemaVersion: 1, id: name, state, version, modules, baseUrl,
    sourceName, sourceFile: sourceName, sourceHash: digest(sourceText),
    revision: 1, runs: [], maxRepairs: 0, approval: withApproval ? approval : null
  }
  json(path.join(dir, 'task.json'), task)
  if (removeApproved) fs.rmSync(approvedFile)
  if (tamperApproved) fs.appendFileSync(approvedFile, ' tampered-after-approval')
  if (tamperInput) fs.appendFileSync(path.join(dir, 'document.json'), '\n')
  return { dir, task, approval, approvedFile, tableHash }
}

let cachedProjectDigest = ''
function projectDigest() {
  if (!cachedProjectDigest) cachedProjectDigest = digest(PROJECT_CONFIG)
  return cachedProjectDigest
}

function snapshotOfFixture(name, fixtureValue, version = '2.0.0', label = '') {
  const input = snapshotFromTask(fixtureValue.dir, { version, label: label || name })
  const created = createVersion(input, { root: GOV })
  return { input, created, versionId: created.manifest.versionId }
}

test('WP5.1-T1 有效人工审批凭据：APPROVED 与正常终态都能成为正式基线', () => {
  for (const state of ['APPROVED', 'COMPLETED', 'COMPLETED_WITH_FAILURES', 'COMPLETED_WITH_GAPS']) {
    const fx = makeTaskFixture(`valid-${state.toLowerCase()}`, { state, secret: true })
    const input = snapshotFromTask(fx.dir, { version: '2.0.0', label: `valid-${state.toLowerCase()}` })
    assert.equal(input.approvalHash, digest(read(path.join(fx.dir, 'task.json')).approval), 'approvalHash 必须由 digest(task.approval) 生成')
    assert.equal(input.approvalRevision, 1)
    assert.equal(input.approvalAt, '2026-12-10T08:00:00.000Z')
    assert.equal(input.approvedTableHash, fx.tableHash)
    assert.equal(input.approvalRuntimeHash, fx.approval.runtimeHash)
    assert.equal(input.approvalProjectHash, fx.approval.projectHash)
    assert.equal(input.approvalVerified, true)
    assert.deepEqual(input.approvalProblems, [])
    const created = createVersion(input, { root: GOV })
    const manifestText = JSON.stringify(created.manifest)
    assert.ok(!manifestText.includes('SECRET-TOKEN-DO-NOT-COPY'), '快照不得写入 Token/密钥')
    assert.ok(!manifestText.includes('sk-secret-do-not-copy'), '快照不得写入密钥')
    assert.ok(!manifestText.includes('MODEL-SECRET-TITLE'), '快照不得复制完整审批模型内容')
    assert.equal(created.manifest.taskState, state)
    const result = baselineCompleteness(created.manifest.versionId)
    assert.equal(result.baselineComplete, true, `${state} 且审批有效应通过正式基线检查：${JSON.stringify(result.gaps)}`)
    assert.deepEqual(result.gaps, [])
    assert.equal(result.approval.approved, true)
  }
})

test('WP5.1-T1 REVISING 且 approval=null 不能伪装为已批准；历史任务保留诊断快照', () => {
  const revising = makeTaskFixture('revising-no-approval', { state: 'REVISING', withApproval: false })
  const input = snapshotFromTask(revising.dir, { version: '2.0.0', label: 'revising' })
  assert.equal(input.approvalHash, '')
  assert.equal(input.approvalVerified, false)
  assert.ok(input.approvalProblems.some((item) => /人工审批记录/.test(item)))
  const created = createVersion(input, { root: GOV })
  assert.equal(created.created, true, '无审批的历史/诊断任务仍允许生成快照')
  const result = baselineCompleteness(created.manifest.versionId)
  assert.equal(result.snapshotComplete, true, '快照文件本身应完整可读')
  assert.equal(result.baselineComplete, false)
  assert.ok(result.gaps.some((gap) => gap.code === 'NOT_HUMAN_APPROVED'))
  assert.equal(result.approval.approved, false)
  // 旧版本读取兼容：无 approval 字段的旧 manifest 仍可 readVersion。
  const stored = readVersion(created.manifest.versionId)
  assert.equal(stored.manifest.versionId, created.manifest.versionId)

  // 历史快照（旧字段形状，没有任何审批凭据）也不报错、只是不能成为正式基线。
  const legacy = createVersion({
    version: '2.8.0', versionId: '2.8.0', documentFormat: 'txt', sourceDocumentHash: 'h-legacy', complete: true,
    taskId: 'task-legacy', taskState: 'APPROVED', document: { blocks: [{ id: 'B0001', text: '历史需求', section: '3.1' }] },
    index: { requirements: [{ id: 'REQ-280-01', text: '历史需求', blockId: 'B0001', module: 'MARKET' }] },
    rules: { rules: [{ id: 'RULE-280-01', requirementId: 'REQ-280-01', sourceBlock: 'B0001', status: 'confirmed' }] },
    evidence: { items: [] }
  }, { root: GOV })
  const legacyResult = baselineCompleteness(legacy.manifest.versionId)
  assert.equal(legacyResult.snapshotComplete, true)
  assert.equal(legacyResult.baselineComplete, false)
  assert.ok(legacyResult.gaps.some((gap) => gap.code === 'NOT_HUMAN_APPROVED'))
})

test('WP5.1-T1 缺少 approved.xlsx / 哈希不一致 / 审批输入被改动 均不通过', () => {
  const missing = makeTaskFixture('missing-approved', { removeApproved: true })
  const missingInput = snapshotFromTask(missing.dir, { version: '2.0.0', label: 'missing-approved' })
  assert.equal(missingInput.approvalVerified, false)
  assert.ok(missingInput.approvalProblems.some((item) => /approved\.xlsx/.test(item)))
  const missingCreated = createVersion(missingInput, { root: GOV })
  const missingResult = baselineCompleteness(missingCreated.manifest.versionId)
  assert.equal(missingResult.baselineComplete, false)
  const missingGap = missingResult.gaps.find((gap) => gap.code === 'NOT_HUMAN_APPROVED')
  assert.ok(missingGap, '缺少 approved.xlsx 必须报 NOT_HUMAN_APPROVED')
  assert.match(missingGap.message, /approved\.xlsx/)

  const tampered = makeTaskFixture('tampered-approved', { tamperApproved: true })
  const tamperedInput = snapshotFromTask(tampered.dir, { version: '2.0.0', label: 'tampered-approved' })
  assert.equal(tamperedInput.approvalVerified, false)
  assert.ok(tamperedInput.approvalProblems.some((item) => /哈希与审批记录不一致/.test(item)))
  const tamperedCreated = createVersion(tamperedInput, { root: GOV })
  const tamperedResult = baselineCompleteness(tamperedCreated.manifest.versionId)
  assert.equal(tamperedResult.baselineComplete, false)
  assert.ok(tamperedResult.gaps.some((gap) => gap.code === 'NOT_HUMAN_APPROVED' && /哈希与审批记录不一致/.test(gap.message)))

  const changedInput = makeTaskFixture('changed-input', { tamperInput: true })
  const changedInputSnap = snapshotFromTask(changedInput.dir, { version: '2.0.0', label: 'changed-input' })
  assert.equal(changedInputSnap.approvalVerified, false)
  assert.ok(changedInputSnap.approvalProblems.some((item) => /审批输入文件在审批后被改动：document\.json/.test(item)))
  const changedCreated = createVersion(changedInputSnap, { root: GOV })
  const changedResult = baselineCompleteness(changedCreated.manifest.versionId)
  assert.equal(changedResult.baselineComplete, false)
  assert.ok(changedResult.gaps.some((gap) => gap.code === 'NOT_HUMAN_APPROVED'))
})

test('WP5.1-T5 图片证据部分缺失可识别；缺失/重复/未知块/未解析/缺 relationId 分别列出', () => {
  const partialDoc = { blocks: [
    { id: 'B0001', section: '3.1', text: '第一张图说明提交按钮。', imageRefs: [{ relationId: 'rId1', name: 'submit.png' }] },
    { id: 'B0002', section: '3.1', text: '第二张图说明提示弹窗。', imageRefs: [{ relationId: 'rId2', name: 'dialog.png' }] }
  ] }
  const partialEvidence = [{ evidenceId: 'EV-1', blockId: 'B0001', type: 'image', relationId: 'rId1',
    sourceFile: 'submit.png', status: 'analyzed', ocrText: '提交', visualDescription: '按钮' }]
  const partial = makeTaskFixture('img-partial', { document: partialDoc, evidence: partialEvidence })
  const partialSnap = snapshotOfFixture('img-partial', partial)
  const partialResult = baselineCompleteness(partialSnap.versionId)
  assert.equal(partialResult.baselineComplete, false)
  const missing = partialResult.gaps.find((gap) => gap.code === 'EVIDENCE_MISSING')
  assert.ok(missing, '部分预期图片缺证据必须报 EVIDENCE_MISSING')
  assert.equal(missing.count, 1)
  assert.equal(partialResult.counts.evidenceMissing, 1)
  assert.match(missing.message, /B0002\/rId2/)
  assert.ok(!partialResult.gaps.some((gap) => gap.code === 'NO_EVIDENCE'), '已有部分证据不应报 NO_EVIDENCE')
  assert.ok(!partialResult.gaps.some((gap) => gap.code === 'EVIDENCE_UNRESOLVED'))
  assert.equal(partialResult.approval.approved, true, '本用例只验证图片证据缺口，审批凭据应有效')

  const completeEvidence = [...partialEvidence, { evidenceId: 'EV-2', blockId: 'B0002', type: 'image', relationId: 'rId2',
    sourceFile: 'dialog.png', status: 'analyzed', ocrText: '弹窗', visualDescription: '弹窗' }]
  const complete = makeTaskFixture('img-complete', { document: partialDoc, evidence: completeEvidence })
  const completeSnap = snapshotOfFixture('img-complete', complete)
  const completeResult = baselineCompleteness(completeSnap.versionId)
  assert.equal(completeResult.baselineComplete, true, `完整图片证据应通过：${JSON.stringify(completeResult.gaps)}`)
  assert.deepEqual(completeResult.gaps, [])

  // 其余完整性异常一次覆盖：
  const anomalousDoc = { blocks: [
    { id: 'B0001', section: '3.1', text: '有图原文一。', imageRefs: [
      { relationId: 'rId1', name: 'a.png' }, { relationId: 'rId1', name: 'dup.png' }, { relationId: '', name: 'norel.png' }
    ] },
    { id: 'B0002', section: '3.1', text: '有图原文二。', imageRefs: [{ relationId: 'rId2', name: 'b.png' }] }
  ] }
  const anomalousEvidence = [
    { evidenceId: 'EV-1', blockId: 'B0001', type: 'image', relationId: 'rId1', status: 'analyzed' },
    { evidenceId: 'EV-1', blockId: 'B0001', type: 'image', relationId: 'rId1', status: 'analyzed' },
    { evidenceId: 'EV-2', blockId: 'B9999', type: 'image', relationId: 'rId2', status: 'analyzed' },
    { evidenceId: 'EV-3', blockId: 'B0002', type: 'image', relationId: '', status: 'unresolved' },
    // 不同 evidenceId 指向同一 (blockId, relationId)：证据侧 relationId 重复也要报。
    { evidenceId: 'EV-4', blockId: 'B0001', type: 'image', relationId: 'rId1', status: 'analyzed' }
  ]
  const anomalous = makeTaskFixture('img-anomalous', { document: anomalousDoc, evidence: anomalousEvidence })
  const anomalousSnap = snapshotOfFixture('img-anomalous', anomalous)
  const anomalousResult = baselineCompleteness(anomalousSnap.versionId)
  const codes = anomalousResult.gaps.map((gap) => gap.code)
  for (const code of ['EVIDENCE_DUPLICATE_ID', 'EVIDENCE_UNKNOWN_BLOCK', 'EVIDENCE_RELATION_MISSING',
    'EVIDENCE_RELATION_DUPLICATE', 'EVIDENCE_MISSING', 'EVIDENCE_UNRESOLVED']) {
    assert.ok(codes.includes(code), `应报 ${code}，实际：${codes.join('、')}`)
  }
  assert.match(anomalousResult.gaps.find((gap) => gap.code === 'EVIDENCE_DUPLICATE_ID').message, /EV-1/)
  assert.match(anomalousResult.gaps.find((gap) => gap.code === 'EVIDENCE_UNKNOWN_BLOCK').message, /B9999/)
  assert.match(anomalousResult.gaps.find((gap) => gap.code === 'EVIDENCE_MISSING').message, /B0002\/rId2/)
  assert.match(anomalousResult.gaps.find((gap) => gap.code === 'EVIDENCE_RELATION_DUPLICATE').message, /B0001\/rId1（3 次）/)

  // 纯文字文档不能误报图片证据缺失。
  const textOnly = makeTaskFixture('img-text-only', { evidence: [] })
  const textSnap = snapshotOfFixture('img-text-only', textOnly)
  const textResult = baselineCompleteness(textSnap.versionId)
  assert.equal(textResult.baselineComplete, true)
  assert.ok(!textResult.gaps.some((gap) => gap.code === 'EVIDENCE_MISSING'))
  assert.ok(!textResult.gaps.some((gap) => gap.code === 'NO_EVIDENCE'))
})

test('WP5.1-T3 资产诊断报告完整，设计稿与空可执行清单不能进入正式回归计划', () => {
  const draftDir = path.join(temp, 'asset-diagnostic-draft')
  const draft = { id: 'AI-DRAFT-1', title: '设计稿', reqs: ['REQ-1'], steps: [], expected: [] }
  json(path.join(draftDir, 'task.json'), { id: 'asset-draft', version: '1.8.1' })
  json(path.join(draftDir, 'models.json'), { models: [draft, { ...draft, id: 'AI-DRAFT-2' }] })
  const diagnostics = loadTaskAssets(draftDir)
  assert.equal(diagnostics.casesSource, 'models.json')
  assert.equal(diagnostics.designCases.length, 2)
  assert.equal(diagnostics.executableCases.length, 0)
  assert.deepEqual(diagnostics.nonExecutableCaseIds, ['AI-DRAFT-1', 'AI-DRAFT-2'])
  assert.equal(diagnostics.casesDiverged, false)
  assert.match(casesSourceNote(diagnostics), /警告/)
  assert.match(casesSourceNote(diagnostics), /不能当作可执行回归范围/)
  assert.throws(() => assertFormalExecutableCases(diagnostics), /models-executable\.json/)

  // models-executable.json 存在但为空：诊断回退必须显式标记，正式计划直接拒绝。
  json(path.join(draftDir, 'models-executable.json'), { models: [] })
  const emptyDiagnostics = loadTaskAssets(draftDir)
  assert.equal(emptyDiagnostics.executableCasesEmpty, true)
  assert.equal(emptyDiagnostics.executableFileExists, true)
  assert.equal(emptyDiagnostics.casesSource, 'models.json')
  assert.equal(emptyDiagnostics.cases.length, 2)
  assert.equal(emptyDiagnostics.executableCases.length, 0)
  assert.deepEqual(emptyDiagnostics.nonExecutableCaseIds, ['AI-DRAFT-1', 'AI-DRAFT-2'])
  assert.match(casesSourceNote(emptyDiagnostics), /存在但为空/)
  assert.throws(() => assertFormalExecutableCases(emptyDiagnostics), /存在但为空|禁止回退/)

  const executable = { ...fixture.cases[0], id: 'AI-EXEC-1' }
  json(path.join(draftDir, 'models-executable.json'), { models: [executable] })
  const ok = loadTaskAssets(draftDir)
  assert.equal(ok.casesSource, 'models-executable.json')
  assert.equal(ok.executableCasesEmpty, false)
  assert.equal(ok.cases.length, 1)
  assert.deepEqual(ok.nonExecutableCaseIds, ['AI-DRAFT-1', 'AI-DRAFT-2'])
  assert.equal(ok.casesDiverged, true)
  assertFormalExecutableCases(ok)
  assert.throws(() => assertPlanCasesExecutable({ selectedCaseIds: ['AI-DRAFT-1'] }, ok,
    { approvedCaseIds: new Set(['AI-DRAFT-1']), label: '正式回归计划' }), /没有可执行资产/)
  assert.throws(() => assertPlanCasesExecutable({ selectedCaseIds: ['AI-EXEC-1'] }, ok,
    { approvedCaseIds: new Set(), label: '正式回归计划' }), /不在 approved\.xlsx/)
})

/** 生成一条可执行的富计划：缺口、未覆盖需求、不完整原因、待复核全部非空。 */
function richPlan(planId = 'REG-BASELINE-1.8.1') {
  const graph = {
    versionId: '1.8.1', nodes: [], edges: [],
    broken: [{ code: 'MISSING_EVIDENCE', severity: 'blocks', message: '模拟断裂', source: { id: 'B0010' } }],
    degraded: { legacyCoverageMap: true, scenarioFromPlan: false, reasons: ['夹具降级原因'] },
    counts: { nodes: 0, edges: 0, broken: 1 }
  }
  graph.graphHash = graphHashOf(graph)
  const store = { versionId: '1.8.1', assets: {
    [`testCase:${fixture.cases[0].id}`]: { status: 'ACTIVE', reason: '夹具' },
    [`testCase:${fixture.cases[1].id}`]: { status: 'NEEDS_REVIEW', reason: '夹具待复核' }
  } }
  const plan = buildBaselinePlan({
    snapshot: snap181, graph, assetStore: store, cases: fixture.cases,
    task: { id: 'task-fp', tableHash: 'table-fp', version: '1.8.1' },
    completeness: baselineCompleteness('1.8.1')
  })
  plan.planId = planId
  return plan
}

test('WP5.1-T4 计划指纹覆盖全部审批字段，逐项篡改均使原审批失效', () => {
  const plan = richPlan()
  assert.equal(plan.planHashVersion, PLAN_HASH_VERSION)
  assert.equal(plan.schemaVersion, 2)
  // 先确认富计划确实包含所有待测非空字段。
  assert.ok(plan.selectedCaseIds.length && plan.excludedCaseIds.length && plan.exclusionReasons && Object.keys(plan.selection).length)
  assert.ok(plan.risk.level && plan.risk.basis.length && plan.scope)
  assert.ok(plan.pendingReviewCaseIds.length && plan.coverageGaps.length && plan.uncoveredRequirements.length)
  assert.equal(plan.incomplete, true)
  assert.ok(plan.incompleteReasons.length && plan.graphHash && plan.tableHash && plan.baseline?.completeness)

  // 对象键顺序不同、集合数组顺序不同都不应改变指纹。
  const same = structuredClone(plan)
  same.risk = { basis: [...same.risk.basis].reverse(), level: same.risk.level, score: same.risk.score }
  same.exclusionReasons = Object.fromEntries(Object.entries(same.exclusionReasons).reverse())
  same.selection = Object.fromEntries(Object.entries(same.selection).reverse())
  same.selectedCaseIds = [...same.selectedCaseIds].reverse()
  same.excludedCaseIds = [...same.excludedCaseIds].reverse()
  same.pendingReviewCaseIds = [...same.pendingReviewCaseIds].reverse()
  same.coverageGaps = [...same.coverageGaps].reverse()
  same.uncoveredRequirements = [...same.uncoveredRequirements].reverse()
  same.incompleteReasons = [...same.incompleteReasons].reverse()
  assert.equal(regressionPlanHash(same), regressionPlanHash(plan), '对象键/集合顺序不应造成无意义的指纹差异')
  // 多元素对象数组（coverageGaps 11 条、uncoveredRequirements 4 条）乱序后指纹仍须一致：
  // 只排字符串数组不够，对象数组必须按规范化 JSON 排序。
  assert.ok(plan.coverageGaps.length > 1 && plan.uncoveredRequirements.length > 1, '夹具缺口必须多于一项才能测出对象数组排序')
  const multi = structuredClone(plan)
  multi.coverageGaps = [...plan.coverageGaps, { caseId: 'AI-000', status: 'OBSOLETE', reason: '第二条缺口' }]
  const multiShuffled = structuredClone(multi)
  multiShuffled.coverageGaps = [multi.coverageGaps[1], multi.coverageGaps[0], ...multi.coverageGaps.slice(2).reverse()]
  multiShuffled.uncoveredRequirements = [...multi.uncoveredRequirements].reverse()
  assert.equal(regressionPlanHash(multiShuffled), regressionPlanHash(multi), '多元素缺口数组乱序不得改变指纹')

  const written = writeRegressionArtifacts({ plan, report: buildPlanReport(plan) })
  signPlan(written.workbook, plan.planId, '批准', '本轮按缺口说明处理')
  reviewRegressionPlan({ planId: plan.planId, role: 'QA-负责人', note: '本轮先跑 AI-001，其余待复核用例下周补测' })
  const approved = loadRegressionPlan(plan.planId)
  assert.equal(approved.approval.status, 'approved')
  assert.doesNotThrow(() => assertPlanExecutable(approved))

  const mutations = {
    planId: (p) => { p.planId = 'REG-TAMPER-PLANID' },
    mode: (p) => { p.mode = 'change' },
    baselineVersionId: (p) => { p.baselineVersionId = '1.8.1+tamper' },
    taskId: (p) => { p.taskId = 'task-tampered' },
    changeId: (p) => { p.changeId = 'CHG-TAMPER' },
    scope: (p) => { p.scope = 'TARGETED' },
    'risk.level': (p) => { p.risk.level = 'P1' },
    'risk.basis': (p) => { p.risk.basis = [...p.risk.basis, '篡改依据'] },
    selectedCaseIds: (p) => { p.selectedCaseIds = [...p.selectedCaseIds, 'AI-TAMPER-1'] },
    excludedCaseIds: (p) => { p.excludedCaseIds = p.excludedCaseIds.slice(1) },
    exclusionReasons: (p) => { const key = Object.keys(p.exclusionReasons)[0]; p.exclusionReasons[key] = '被篡改的排除原因' },
    selection: (p) => { const key = Object.keys(p.selection)[0]; p.selection[key] = [...p.selection[key], '被篡改的选择原因'] },
    pendingReviewCaseIds: (p) => { p.pendingReviewCaseIds = [...p.pendingReviewCaseIds, 'AI-TAMPER-2'] },
    coverageGaps: (p) => { p.coverageGaps = [...p.coverageGaps, { caseId: 'AI-TAMPER-3', status: 'UNMAPPED', reason: '篡改' }] },
    uncoveredRequirements: (p) => { p.uncoveredRequirements = [...p.uncoveredRequirements, { requirementId: 'REQ-TAMPER', module: 'MARKET', text: '篡改需求' }] },
    incomplete: (p) => { p.incomplete = false },
    incompleteReasons: (p) => { p.incompleteReasons = [...p.incompleteReasons, '被篡改的不完整原因'] },
    graphHash: (p) => { p.graphHash = '0'.repeat(64) },
    tableHash: (p) => { p.tableHash = '1'.repeat(64) },
    'baseline.completeness': (p) => { p.baseline.completeness.counts.requirements += 1 },
    'baseline.completeness.gaps': (p) => { p.baseline.completeness.gaps = [{ code: 'NO_RULES', count: 1, message: '篡改' }] },
    'baseline.versionId': (p) => { p.baseline.versionId = '9.9.9' }
  }
  for (const [name, mutate] of Object.entries(mutations)) {
    const tampered = structuredClone(approved)
    mutate(tampered)
    assert.throws(() => assertPlanExecutable(tampered), /在审批后被修改，审批已失效/, `篡改 ${name} 后原审批必须失效`)
  }

  // 旧版审批指纹不得静默沿用。
  const legacy = structuredClone(approved)
  delete legacy.planHashVersion
  assert.throws(() => assertPlanExecutable(legacy), /旧版审批指纹|不兼容/)
  const wrongVersion = structuredClone(approved)
  wrongVersion.planHashVersion = 1
  assert.throws(() => assertPlanExecutable(wrongVersion), /旧版审批指纹|不兼容/)
})

test('WP5.1-T4 缺口计划未经明确审批意见不能批准；拒绝/待确认保持原语义', () => {
  const plan = richPlan()
  const written = writeRegressionArtifacts({ plan, report: buildPlanReport(plan) })
  signPlan(written.workbook, plan.planId, '批准', '')
  // 不完整 + 未覆盖需求 + 覆盖缺口 + 待复核：缺少审批意见时逐项拦下。
  assert.throws(() => reviewRegressionPlan({ planId: plan.planId, role: 'QA-负责人', note: '' }),
    (error) => {
      assert.match(error.message, /追溯不完整/)
      assert.match(error.message, /没有测试覆盖/)
      assert.match(error.message, /待复核用例/)
      assert.match(error.message, /覆盖缺口/)
      assert.match(error.message, /审批意见/)
      return true
    })
  assert.throws(() => reviewRegressionPlan({ planId: plan.planId, role: 'QA-负责人', note: '   ' }), /审批意见/)
  // 只要逐项补齐缺失字段，每一项单独存在时也必须要求填写意见。
  const variants = [
    ['REG-WP51-INCOMPLETE', (p) => { p.incomplete = true; p.incompleteReasons = ['追溯不完整']; p.uncoveredRequirements = []; p.coverageGaps = []; p.pendingReviewCaseIds = [] }, /追溯不完整/],
    ['REG-WP51-UNCOVERED', (p) => { p.incomplete = false; p.incompleteReasons = []; p.uncoveredRequirements = [{ requirementId: 'REQ-1', module: 'MARKET', text: '未覆盖' }]; p.coverageGaps = []; p.pendingReviewCaseIds = [] }, /没有测试覆盖/],
    ['REG-WP51-COVERAGE', (p) => { p.incomplete = false; p.incompleteReasons = []; p.uncoveredRequirements = []; p.coverageGaps = [{ caseId: 'AI-002', status: 'NEEDS_REVIEW', reason: '未复核' }]; p.pendingReviewCaseIds = [] }, /覆盖缺口/],
    ['REG-WP51-PENDING', (p) => { p.incomplete = false; p.incompleteReasons = []; p.uncoveredRequirements = []; p.coverageGaps = []; p.pendingReviewCaseIds = ['AI-002'] }, /待复核用例/]
  ]
  for (const [planId, shape, pattern] of variants) {
    const variant = structuredClone(plan)
    shape(variant)
    variant.planId = planId
    variant.baseline.versionId = '1.8.1'
    variant.approval = { status: 'pending', role: '', note: '', at: '', revision: 0, planHash: '' }
    const artifacts = writeRegressionArtifacts({ plan: variant, report: buildPlanReport(variant) })
    signPlan(artifacts.workbook, planId, '批准', '')
    assert.throws(() => reviewRegressionPlan({ planId, role: 'QA-负责人', note: '' }), pattern, `${planId} 缺少审批意见应被拒绝`)
    const ok = reviewRegressionPlan({ planId, role: 'QA-负责人', note: '本轮缺口已确认处理方式' })
    assert.equal(ok.status, 'approved')
  }

  // 待确认/拒绝不因为缺口门禁改变原有语义：填了意见的待确认仍落 pending。
  const pendingVariant = structuredClone(plan)
  pendingVariant.planId = 'REG-WP51-PENDING-OK'
  const artifacts = writeRegressionArtifacts({ plan: pendingVariant, report: buildPlanReport(pendingVariant) })
  signPlan(artifacts.workbook, pendingVariant.planId, '待确认', '先补基础数据再批准')
  const pending = reviewRegressionPlan({ planId: pendingVariant.planId, role: 'QA-负责人', note: '待确认' })
  assert.equal(pending.status, 'pending')
})

function planWorkbookPayload(rows) {
  return { version: '1.8.1', requirements: [], rows, notes: [], exclusions: [] }
}

/** 构造可执行用例 + approved.xlsx 的正式任务目录（用于 regression:plan CLI）。 */
function makeFormalPlanTaskDir(name, { taskId = 'fixture-181', cases = fixture.cases, approvedIds = null, models = null } = {}) {
  const dir = path.join(temp, 'formal-task', name)
  fs.mkdirSync(dir, { recursive: true })
  const approvedFile = path.join(dir, 'approved.xlsx')
  const approvedSet = approvedIds || cases.map((item) => item.id)
  const rows = cases.filter((item) => approvedSet.includes(item.id)).map((item) => ({
    用例编号: item.id, 用例标题: item.title, 所属模块: '成果集市', 需求出处: (item.reqs || []).join('、'),
    模型定义: JSON.stringify(item), 审核结论: '通过', 审核意见: ''
  }))
  const payloadFile = path.join(dir, 'approved-payload.json')
  json(payloadFile, planWorkbookPayload(rows))
  runPythonJson(path.join(ROOT, 'scripts/workflow/artifacts.py'), ['workbook', '--source', payloadFile, '--target', approvedFile])
  fs.rmSync(payloadFile)
  json(path.join(dir, 'task.json'), {
    schemaVersion: 1, id: taskId, state: 'APPROVED', version: '1.8.1', modules: ['MARKET'],
    baseUrl: 'http://127.0.0.1:12345', sourceHash: 'hash-181', revision: 1, runs: [],
    approval: { at: '2026-12-10T08:00:00.000Z', revision: 1, tableHash: digest(fs.readFileSync(approvedFile)),
      inputs: {}, runtimeHash: digest('runtime'), projectHash: digest('project'), targetHash: digest('target') }
  })
  json(path.join(dir, 'models.json'), { models: models || cases })
  json(path.join(dir, 'models-executable.json'), { models: cases })
  json(path.join(dir, 'plan.json'), fixture.plan)
  json(path.join(dir, 'coverage-map.json'), fixture.coverageMap)
  json(path.join(dir, 'capability-gaps.json'), { gaps: fixture.gaps })
  return { dir, approvedFile }
}

test('WP5.1-T6 同一任务身份是正式基线计划前置条件；CLI 拒绝跨任务、设计稿、空清单与未批准用例', () => {
  const cliGov = path.join(temp, 'cli-governance')
  buildFixture(cliGov)
  const store = {
    versionId: '1.8.1',
    assets: Object.fromEntries(fixture.cases.map((item) => [`testCase:${item.id}`, { status: 'ACTIVE', reason: '夹具' }]))
  }
  json(path.join(cliGov, 'assets', 'asset-status.json'), store)

  const runCli = (taskDir) => spawnSync(process.execPath,
    ['scripts/workflow/regression-cli.mjs', 'plan', '--baseline', '1.8.1', '--task', taskDir],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, QA_GOVERNANCE_ROOT: cliGov, TEMP: temp, TMP: temp, TMPDIR: temp } })

  // 正向：同一任务（taskId=fixture-181）+ 可执行清单 + approved.xlsx 审批清单 → 成功。
  const okTask = makeFormalPlanTaskDir('same-task')
  const okRun = runCli(okTask.dir)
  assert.equal(okRun.status, 0, okRun.stderr)
  const okOut = JSON.parse(okRun.stdout)
  assert.equal(okOut.mode, 'baseline')
  assert.equal(okOut.casesSource, 'models-executable.json')
  assert.ok(okOut.selected > 0)

  // 快照来源任务与用例任务不一致：直接拒绝，不再只是警告。
  const mismatchTask = makeFormalPlanTaskDir('mismatch-task', { taskId: 'other-task-999' })
  const mismatchRun = runCli(mismatchTask.dir)
  assert.equal(mismatchRun.status, 1)
  assert.match(mismatchRun.stderr, /不一致/)
  assert.match(mismatchRun.stderr, /同一任务/)

  // 只有 models.json 设计稿：不能生成正式回归计划。
  const draftTask = makeFormalPlanTaskDir('draft-task')
  fs.rmSync(path.join(draftTask.dir, 'models-executable.json'))
  const draftRun = runCli(draftTask.dir)
  assert.equal(draftRun.status, 1)
  assert.match(draftRun.stderr, /models-executable\.json/)

  // 可执行清单存在但为空：不能回退设计稿。
  const emptyTask = makeFormalPlanTaskDir('empty-exec-task')
  json(path.join(emptyTask.dir, 'models-executable.json'), { models: [] })
  const emptyRun = runCli(emptyTask.dir)
  assert.equal(emptyRun.status, 1)
  assert.match(emptyRun.stderr, /存在但为空|禁止回退/)

  // 计划选中用例不在 approved.xlsx 审批清单：拒绝生成（批准后也无法执行）。
  const extraCase = { ...fixture.cases[0], id: 'AI-EXTRA-1', title: '未获批准的可执行用例',
    fingerprint: 'AI-EXTRA-1|positive|extra', reqs: fixture.cases[0].reqs }
  const unapprovedTask = makeFormalPlanTaskDir('unapproved-case', {
    cases: [...fixture.cases, extraCase],
    // 审批表只冻结原有 12 条：AI-EXTRA-1 虽在可执行清单里，但从未获人工批准。
    approvedIds: fixture.cases.map((item) => item.id)
  })
  const unapprovedStore = structuredClone(store)
  unapprovedStore.assets[`testCase:${extraCase.id}`] = { status: 'ACTIVE', reason: '夹具' }
  json(path.join(cliGov, 'assets', 'asset-status.json'), unapprovedStore)
  const unapprovedRun = runCli(unapprovedTask.dir)
  assert.equal(unapprovedRun.status, 1)
  assert.match(unapprovedRun.stderr, /不在 approved\.xlsx/)
  json(path.join(cliGov, 'assets', 'asset-status.json'), store)
})

/** 工作流单元替身（与 workflow.test.mjs 同形状，验证 approve-only 暂停与回归执行）。 */
const model = (req) => ({ schemaVersion: 2, module: '成果集市', title: '取消意向确认后停留详情', reqs: [req],
  tier: 'ui', prio: 'P1', dimension: 'positive', fingerprint: `${req}|positive|cancelIntent`, preconditions: ['已登录'], inputs: [],
  steps: [{ id: 'S1', text: '打开意向确认', action: 'open.applyDialog' }, { id: 'S2', text: '取消', action: 'click.cancel' }],
  expected: [{ id: 'E1', text: '弹窗关闭', check: { ref: 'dialog.root', pred: 'hidden' } },
    { id: 'E2', text: '停留详情', check: { ref: '@page', pred: 'urlContains', value: '/achievementfair/detail/' } }], assert: { type: 'ui.expect' } })
function fakeAgent(calls) {
  return async (args) => {
    const dir = path.resolve(args.taskDir, '../..')
    calls.push(args.role)
    if (args.instructions.includes('输出 scope.json')) {
      const document = read(path.join(dir, 'document.json'))
      write(path.join(dir, 'scope.json'), { blocks: document.blocks.map((b, i) => ({ id: b.id, module: i ? 'MARKET' : null, reason: '章节标题' })) })
    } else if (args.instructions.includes('输出 plan.json')) {
      const index = read(path.join(dir, 'index.json'))
      write(path.join(dir, 'plan.json'), { schemaVersion: 1, scenarios: index.requirements.map((r, i) => ({ id: `SCENE-${String(i + 1).padStart(3, '0')}`, title: '取消确认',
        reqs: [r.id], dimension: 'positive', steps: ['打开', '取消'], expected: ['弹窗关闭'], observed: ['测试模拟观察，仅用于工作流单元测试'] })), discrepancies: [] })
    } else if (args.role === 'generator') {
      const batchDir = path.join(dir, 'generate')
      for (const f of fs.readdirSync(batchDir).filter((x) => x.endsWith('.input.json'))) {
        const n = f.match(/batch-(\d+)\.input\.json/)[1]
        const out = path.join(batchDir, `batch-${n}.jsonl`)
        if (fs.existsSync(out)) continue
        const input = read(path.join(batchDir, f))
        const lines = input.scenarios.map((s, i) => {
          const req = s.reqs[0]
          return JSON.stringify({ ...model(req), title: `取消意向确认后停留详情${n}${i}`, fingerprint: `${req}|positive|cancelIntent${n}${i}` })
        })
        fs.writeFileSync(out, lines.join('\n') + '\n')
      }
    }
  }
}
function fakeExecute(calls, executedIds) {
  return async ({ task, dir, cases }) => {
    calls.push('execute')
    executedIds.push(...cases.map((item) => item.id))
    const runId = `unit-${task.runs.length + 1}`, runDir = `runs/${runId}`
    const results = { runId, errors: [], cases: Object.fromEntries(cases.map((c) => [c.id, {
      result: 'PASS', runId, durationMs: 5, evidence: [], error: '', at: new Date().toISOString() }])) }
    write(path.join(dir, runDir, 'results.json'), { unitTestOnly: true })
    write(path.join(dir, runDir, 'normalized-results.json'), results)
    return { runId, runDir, results }
  }
}
function confirmExclusions(file, decision = '确认排除') {
  const p = resolvePython()
  const r = spawnSync(p.cmd, [...p.pre, 'scripts/tests/workbook-fixture.py', file, 'confirm-exclusions', decision],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  assert.equal(r.status, 0, r.stderr)
}
function signPlan(workbook, planId, decision, opinion = '') {
  const p = resolvePython()
  const r = spawnSync(p.cmd, [...p.pre, 'scripts/tests/governance-fixture.py', 'sign', workbook, 'plan',
    JSON.stringify({ [planId]: { decision, opinion } })],
  { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  assert.equal(r.status, 0, r.stderr)
}
const reviewWorkbook = (dir) => runPythonJson(path.join(ROOT, 'scripts/workflow/artifacts.py'), ['review', '--source', path.join(dir, 'review.xlsx')])

test('WP5.1-T2 --approve-only 只冻结审批不执行；之后可按已批准回归计划执行；终态保护明确报错', async () => {
  // CLI 参数门禁：approve-only 必须同时 --approved，不能与 --regression 混用。
  assert.throws(() => parseArgs(['continue', '--task', 'T1', '--approve-only']), /--approved/)
  assert.throws(() => parseArgs(['continue', '--task', 'T1', '--approved', '--approve-only', '--regression', 'REG-1']), /不能与 --regression/)
  assert.equal(parseArgs(['continue', '--task', 'T1', '--approved', '--approve-only']).approveOnly, true)

  const workflowDoc = path.join(temp, '需求1.8.txt')
  fs.writeFileSync(workflowDoc, '3.2 成果集市\n点击我要应用后支持取消意向确认\n')
  const options = () => ({ doc: workflowDoc, modules: '成果集市', url: 'http://127.0.0.1:12345', repair: false, explore: true })
  const calls = [], executedIds = []
  const deps = { agent: fakeAgent(calls), execute: fakeExecute(calls, executedIds) }
  const task = await startWorkflow(options(), deps)
  const dir = taskDirectory(task.id)
  assert.equal(task.state, 'AWAITING_REVIEW')

  // 未确认排除项时 approve-only 不得绕过人工审核校验。
  await assert.rejects(continueWorkflow({ task: task.id, approved: true, approveOnly: true }, deps), /确认|排除/)
  assert.equal(calls.includes('execute'), false)
  assert.equal(executedIds.length, 0)

  confirmExclusions(path.join(dir, 'review.xlsx'))
  const approved = await continueWorkflow({ task: task.id, approved: true, approveOnly: true }, deps)
  assert.equal(approved.state, 'APPROVED')
  assert.equal(approved.runs.length, 0, 'approve-only 不得创建执行批次')
  assert.equal(calls.includes('execute'), false, 'approve-only 不得调用浏览器执行')
  assert.equal(executedIds.length, 0)
  assert.ok(fs.existsSync(path.join(dir, 'approved.xlsx')))
  assert.ok(approved.approval && approved.approval.tableHash === digest(fs.readFileSync(path.join(dir, 'approved.xlsx'))))
  assert.equal(reviewWorkbook(dir).rows[0].执行状态, '未执行')
  assert.ok(!fs.existsSync(path.join(dir, 'runs')) || fs.readdirSync(path.join(dir, 'runs')).length === 0)

  // 已 APPROVED 再次 approve-only：安全确认，不重复审批也不执行。
  const again = await continueWorkflow({ task: task.id, approved: true, approveOnly: true }, deps)
  assert.equal(again.state, 'APPROVED')
  assert.equal(again.approval.tableHash, approved.approval.tableHash)
  assert.equal(again.runs.length, 0)
  assert.equal(calls.includes('execute'), false)

  // 为已批准任务构建并批准一份基线回归计划，再走 --regression 正常执行。
  const index = read(path.join(dir, 'index.json'))
  const approvedModels = approved.approval.models
  assert.ok(approvedModels.length > 0)
  const graph = { versionId: approved.version, nodes: [], edges: [], broken: [],
    degraded: { reasons: [] }, counts: { nodes: 0, edges: 0, broken: 0 } }
  graph.graphHash = graphHashOf(graph)
  const snapshot = {
    manifest: { versionId: approved.version, version: approved.version, taskId: approved.id, sourceDocumentHash: approved.sourceHash },
    index, document: read(path.join(dir, 'document.json')), rules: { rules: [] }, evidence: { items: [] }
  }
  const assetStore = { versionId: approved.version, assets: Object.fromEntries(
    approvedModels.map((item) => [`testCase:${item.id}`, { status: 'ACTIVE', reason: '工作流夹具' }])) }
  const completeness = { versionId: approved.version, baselineComplete: true, snapshotComplete: true,
    counts: { requirements: index.requirements.length }, gaps: [], approval: { approved: true, problems: [] } }
  const plan = buildBaselinePlan({ snapshot, graph, assetStore, cases: approvedModels,
    task: { id: approved.id, tableHash: approved.approval.tableHash, version: approved.version }, completeness })
  const written = writeRegressionArtifacts({ plan, report: buildPlanReport(plan) })
  signPlan(written.workbook, plan.planId, '批准', '同意执行本次基线回归')
  const reviewed = reviewRegressionPlan({ planId: plan.planId, role: 'QA-值班', note: '同意执行本次基线回归' })
  assert.equal(reviewed.status, 'approved')

  const completed = await continueWorkflow({ task: task.id, regression: plan.planId }, deps)
  assert.equal(completed.state, 'COMPLETED')
  assert.equal(completed.runs.length, 1)
  assert.equal(calls.filter((item) => item === 'execute').length, 1)
  assert.deepEqual([...executedIds].sort(), [...plan.selectedCaseIds].sort(), '只执行计划内用例')
  assert.equal(reviewWorkbook(dir).rows[0].执行状态, 'PASS')
  assert.ok(fs.existsSync(path.join(dir, 'runs', 'unit-1', 'normalized-results.json')))
  const history = path.join(GOV, 'regressions', plan.planId, 'regression-history.json')
  assert.ok(fs.existsSync(history), '必须记录回归执行历史')
  const historyValue = read(history)
  assert.equal(historyValue.entries.length, 1)
  assert.equal(historyValue.entries[0].runId, 'unit-1')

  // 终态保护：COMPLETED 再次要求回归不能静默返回，也不得清空历史 runs。
  const before = read(path.join(dir, 'task.json'))
  await assert.rejects(continueWorkflow({ task: task.id, regression: plan.planId }, deps),
    (error) => {
      assert.match(error.message, /COMPLETED/)
      assert.match(error.message, /不能执行回归计划/)
      assert.match(error.message, /重新建立可执行任务/)
      return true
    })
  const after = read(path.join(dir, 'task.json'))
  assert.equal(after.state, before.state)
  assert.equal(after.runs.length, 1, '历史执行批次不得被清空')
  assert.equal(calls.filter((item) => item === 'execute').length, 1)

  // approve-only 在终态同样明确拒绝，不篡改状态。
  await assert.rejects(continueWorkflow({ task: task.id, approved: true, approveOnly: true }, deps), /不支持 --approve-only/)
  assert.equal(read(path.join(dir, 'task.json')).state, before.state)
  assert.equal(read(path.join(dir, 'task.json')).runs.length, 1)
})