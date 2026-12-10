/**
 * PR 5B 验收：资产生命周期治理。
 *
 * 覆盖：状态机与历史、失效识别、重复识别（等价/不等价）、复用建议与人工确认、
 * 健康度工作簿、七个指标，以及 5B 的九个验收场景。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createVersion, readVersion, assetsRoot } from '../workflow/requirement-versions.mjs'
import { detectChanges } from '../workflow/change-detection.mjs'
import { buildImpactGraph } from '../workflow/impact-graph.mjs'
import {
  evaluateAssets, detectDuplicates, reuseSuggestions, decideReuse, assetMetrics,
  regressionEligible, emptyAssetStore, setStatus, ASSET_STATUSES
} from '../workflow/asset-governance.mjs'
import { buildAssetReport, writeAssetArtifacts, signAssetReview } from '../workflow/asset-report.mjs'
import { resolvePython } from '../lib/python.mjs'
import { buildFixture } from './governance-fixtures.mjs'

const ROOT = path.resolve('.')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'asset5b-'))
process.env.QA_GOVERNANCE_ROOT = path.join(temp, 'governance')

const fixture = buildFixture(process.env.QA_GOVERNANCE_ROOT)
const from = readVersion('1.8.1')
const to = readVersion('1.9.0')
const manifest = detectChanges({ from, to })
const graph = () => buildImpactGraph({ snapshot: to, plan: fixture.plan, cases: fixture.cases,
  coverageMap: fixture.coverageMap, gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })

const oldCase = {
  id: 'AI-900', title: '活动报名批量导入', reqs: ['REQ-181-321-09'], tier: 'ui', prio: 'P2',
  steps: [{ id: 'S1', action: 'open.detail' }],
  expected: [{ id: 'E1', check: { ref: 'dialog.root', pred: 'visible' } }], assert: { type: 'ui.expect' }
}

function storeOf({ cases = fixture.cases, previousCases = [oldCase], scenarios = fixture.plan.scenarios,
  catalog = fixture.catalog, gaps = [], dataChecks = {}, previousStore = null, snapshot = to, graphValue = graph() } = {}) {
  return evaluateAssets({ snapshot, graph: graphValue, cases, scenarios, catalog, changeManifest: manifest,
    gaps, previousStore, previousCases, dataChecks })
}

test('B1 状态机：六种状态可用，任何状态变化必须有原因和时间，历史只追加', () => {
  const store = emptyAssetStore({ versionId: 'unit' })
  assert.throws(() => setStatus(store, { key: 'rule:R1', type: 'rule', status: 'OBSOLETE', reason: '' }), /必须写原因/)
  assert.throws(() => setStatus(store, { key: 'rule:R1', type: 'rule', status: 'UNKNOWN', reason: 'x' }), /未知资产状态/)
  setStatus(store, { key: 'rule:R1', type: 'rule', status: 'NEEDS_REVIEW', reason: '需求变化', at: '2026-12-10T00:00:00.000Z' })
  setStatus(store, { key: 'rule:R1', type: 'rule', status: 'OBSOLETE', reason: '需求删除', at: '2026-12-11T00:00:00.000Z' })
  assert.equal(store.assets['rule:R1'].status, 'OBSOLETE')
  assert.equal(store.history.length, 2)
  assert.deepEqual(store.history.map((item) => item.to), ['NEEDS_REVIEW', 'OBSOLETE'])
  assert.ok(ASSET_STATUSES.every((status) => typeof status === 'string'))
  const evaluated = storeOf({ gaps: [{ scenarioId: 'SCN-01', ruleIds: ['RULE-01'], kind: 'missingCapability', requiredCapability: '跨地市接口' }] })
  assert.equal(evaluated.assets['rule:RULE-01'].status, 'BLOCKED')
  assert.match(evaluated.assets['rule:RULE-01'].reason, /缺少能力/)
})

test('B2 失效识别：删需求、规则被替代、断言引用失效、页面能力变更、测试数据失效', () => {
  const store = storeOf()
  // 1 已删除需求对应的用例。
  assert.equal(store.assets['testCase:AI-900'].status, 'OBSOLETE')
  assert.match(store.assets['testCase:AI-900'].reason, /已不在当前版本/)
  // 2 旧规则被新需求条件替代。
  assert.equal(store.assets['rule:RULE-01'].status, 'NEEDS_REVIEW')
  assert.match(store.assets['rule:RULE-01'].reason, /需求内容变化/)
  // 3 断言引用失效（元素不在注册表）。
  const brokenCases = fixture.cases.map((testCase) => testCase.id === 'AI-003'
    ? { ...testCase, expected: [{ id: 'E1', check: { ref: 'dialog.removedField', pred: 'visible' } }] }
    : testCase)
  const brokenStore = storeOf({ cases: brokenCases })
  assert.equal(brokenStore.assets['testCase:AI-003'].status, 'UNMAPPED')
  assert.match(brokenStore.assets['testCase:AI-003'].reason, /未注册元素/)
  assert.equal(brokenStore.assets['assertion:AI-003:ui.expect'].status, 'UNMAPPED')
  // 4 Action 不存在。
  const actionCases = fixture.cases.map((testCase) => testCase.id === 'AI-004'
    ? { ...testCase, steps: [{ id: 'S1', action: 'open.removedAction' }] } : testCase)
  const actionStore = storeOf({ cases: actionCases })
  assert.equal(actionStore.assets['assertion:AI-004:ui.expect'].status, 'UNMAPPED')
  assert.match(actionStore.assets['assertion:AI-004:ui.expect'].reason, /未注册动作/)
  // 5 页面能力变更：目录里没有的页面对象不能继续 ACTIVE。
  const fullStore = storeOf()
  const changedCatalog = { ...fixture.catalog, pages: ['OutcomeDetail'] }
  const pageStore = storeOf({ catalog: changedCatalog, previousStore: fullStore })
  assert.equal(pageStore.assets['pageObject:IntentDialog'].status, 'UNMAPPED')
  // 6 图片证据过期：依赖证据的规则需要复核。
  assert.equal(store.assets['rule:RULE-09'].status, 'NEEDS_REVIEW')
  // 7 测试数据失效。
  const dataStore = storeOf({ dataChecks: { 'AI-002': { valid: false, reason: '意向记录已被清理' } } })
  assert.equal(dataStore.assets['testCase:AI-002'].status, 'NEEDS_REVIEW')
  assert.match(dataStore.assets['testCase:AI-002'].reason, /测试数据失效/)
})

test('B3 重复识别：真正重复给合并建议，相似但预期不同不得合并', () => {
  const duplicateCase = { ...structuredClone(fixture.cases[0]), id: 'AI-001D', title: '复制用例' }
  const cases = [...fixture.cases, duplicateCase]
  const coverageMap = structuredClone(fixture.coverageMap)
  coverageMap.cases['AI-001D'] = structuredClone(coverageMap.cases['AI-001'])
  const dupGraph = buildImpactGraph({ snapshot: to, plan: fixture.plan, cases, coverageMap,
    gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })
  const result = detectDuplicates({ rules: to.rules.rules, cases, coverageMap, scenarios: fixture.plan.scenarios })
  assert.ok(result.trueDuplicates.some((item) => item.b === 'AI-001D'))
  const store = storeOf({ cases, graphValue: dupGraph })
  assert.equal(store.assets['testCase:AI-001D'].status, 'DUPLICATE')
  assert.match(store.assets['testCase:AI-001D'].reason, /AI-001/)
  // 「技术类/服务类意向」情形：步骤相同、预期不同 → 只记相似，不判重复。
  const nearLeft = { ...structuredClone(fixture.cases[0]), id: 'AI-N1', reqs: ['REQ-190-321-16'],
    expected: [{ id: 'E1', check: { ref: 'dialog.root', pred: 'visible' } },
      { id: 'E2', check: { ref: '@page', pred: 'urlContains', value: '/tech/' } }] }
  const nearRight = { ...structuredClone(fixture.cases[0]), id: 'AI-N2', reqs: ['REQ-190-321-16'],
    expected: [{ id: 'E1', check: { ref: 'dialog.root', pred: 'visible' } },
      { id: 'E2', check: { ref: '@page', pred: 'urlContains', value: '/service/' } }] }
  const near = detectDuplicates({ rules: [], cases: [nearLeft, nearRight], scenarios: [] })
  const pair = near.nearDuplicates.find((item) => [item.a, item.b].sort().join('|') === 'AI-N1|AI-N2')
  assert.ok(pair)
  assert.equal(pair.equivalent, false)
  const nearStore = storeOf({ cases: [nearLeft, nearRight], previousCases: [] })
  assert.notEqual(nearStore.assets['testCase:AI-N1'].status, 'DUPLICATE')
  assert.notEqual(nearStore.assets['testCase:AI-N2'].status, 'DUPLICATE')
})

test('B4 复用：原资产不变，复用建新版本；OBSOLETE/跨模块不可复用；拒绝必须写原因', () => {
  const store = storeOf()
  const added = to.index.requirements.find((req) => req.id === 'REQ-190-321-19')
  const suggestions = reuseSuggestions({ newRequirements: [added], store, snapshot: to, graph: graph(), cases: fixture.cases })
  const suggestion = suggestions[0]
  assert.ok(suggestion.reusableRules.some((asset) => asset.assetId === 'RULE-12'))
  assert.ok(suggestion.reusableRules.every((asset) => asset.assetId !== 'RULE-01'))
  // 跨模块：同一段业务描述但模块不同，不允许复用页面定位。
  const crossModule = { ...added, id: 'REQ-190-X', module: 'AI 助手', text: to.index.requirements.find((req) => req.id === 'REQ-181-321-02').text }
  const cross = reuseSuggestions({ newRequirements: [crossModule], store, snapshot: to, graph: graph(), cases: fixture.cases })[0]
  assert.ok(cross.rejected.some((item) => /跨模块/.test(item.reason)))
  // 失效资产不可复用。
  const brokenCases = fixture.cases.map((testCase) => testCase.id === 'AI-002'
    ? { ...testCase, expected: [{ id: 'E1', check: { ref: 'dialog.gone', pred: 'visible' } }] } : testCase)
  const brokenStore = storeOf({ cases: brokenCases })
  const target = { ...to.index.requirements.find((req) => req.id === 'REQ-181-321-02'), id: 'REQ-190-Y', text: '创建成功后跳转到成果列表页' }
  const brokenReuse = reuseSuggestions({ newRequirements: [target], store: brokenStore, snapshot: to, graph: graph(), cases: brokenCases })[0]
  assert.ok(brokenReuse.rejected.some((item) => /UNMAPPED|OBSOLETE/.test(item.reason)))
  // 接受复用：原资产保持不变，产生新版本号并关联新需求。
  const original = store.assets['rule:RULE-12'].status
  const accepted = decideReuse(suggestion, { decision: '接受复用', opinion: '规则等价', at: '2026-12-10T00:00:00.000Z' })
  assert.equal(accepted.approval, 'approved')
  assert.ok(accepted.versions.every((version) => version.assetId === version.basedOn))
  assert.equal(store.assets['rule:RULE-12'].status, original)
  // 拒绝必须写原因。
  assert.throws(() => decideReuse(suggestion, { decision: '拒绝复用', opinion: '' }), /必须写原因/)
  const rejected = decideReuse(suggestion, { decision: '拒绝复用', opinion: '页面定位不适用' })
  assert.equal(rejected.approval, 'rejected')
  assert.deepEqual(rejected.versions, [])
})

test('B5/B6 健康度工作簿、人工签署与七个指标', () => {
  const store = storeOf({ gaps: [{ scenarioId: 'SCN-01', ruleIds: ['RULE-01'], kind: 'missingCapability', requiredCapability: '接口未就绪' }] })
  const added = to.index.requirements.find((req) => req.id === 'REQ-190-321-19')
  const suggestions = reuseSuggestions({ newRequirements: [added], store, snapshot: to, graph: graph(), cases: fixture.cases })
  const report = buildAssetReport({ store, graph: graph(), suggestions })
  const required = ['资产编号', '资产类型', '当前状态', '原始需求', '最近更新时间', '失效原因',
    '重复资产', '复用建议', '影响范围', '人工审核结论', '审核意见']
  for (const column of required) assert.ok(column in report.rows[0], `健康度表缺少列 ${column}`)
  const written = writeAssetArtifacts({ store, report, suggestions, graph: graph() })
  assert.ok(fs.existsSync(written.workbook))
  const rows = report.rows
  const decisions = Object.fromEntries(rows.map((row) => [row.资产编号,
    row.当前状态 === '正常有效' ? { decision: '确认有效', opinion: '关系完整' }
      : { decision: '确认失效', opinion: '已复核依赖关系' }]))
  // 复用 sheet 的结论按需求聚合：接受复用必须逐条可追溯。
  const p = resolvePython()
  const signFile = path.join(temp, 'asset-sign.json')
  fs.writeFileSync(signFile, JSON.stringify(decisions))
  const run = spawnSync(p.cmd, [...p.pre, 'scripts/tests/governance-fixture.py', 'sign', written.workbook, 'asset', JSON.stringify(decisions)],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  assert.equal(run.status, 0, run.stderr)
  const signed = signAssetReview({ workbook: written.workbook })
  assert.equal(signed.pending, 0)
  const metrics = assetMetrics({ store, graph: graph(), suggestions: suggestions.map((item) => (
    item.newRequirementId === added.id ? decideReuse(item, { decision: '接受复用', opinion: '规则等价' }) : item)) })
  assert.deepEqual(metrics.map((metric) => metric.id).sort(), ['activeAssetRate', 'approvedReuseRate',
    'assetTraceabilityRate', 'duplicateAssetRate', 'obsoleteAssetRate', 'reusableAssetRate', 'staleAssertionRate'].sort())
  const byId = Object.fromEntries(metrics.map((metric) => [metric.id, metric]))
  assert.equal(byId.approvedReuseRate.value, 1)
  assert.ok(byId.obsoleteAssetRate.value > 0)
  assert.ok(metrics.every((metric) => metric.formula && Number.isFinite(metric.numerator)))
  // 失效资产不能进入正式回归集。
  assert.ok(!regressionEligible(store).includes('AI-900'))
  assert.ok(regressionEligible(store).includes('AI-010'))
})
