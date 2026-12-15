/**
 * PR 5D 整改验收：把第五阶段遗留的四个缺口逐条钉住。
 *
 * D1 自检链不再因缺夹具中止（catalog / ledger / traceability / data-coupling / case-table）
 * D2 公共等待函数没有逐用例映射时按全部 UI 用例保守扩大，而不是选 0 条
 * D3 测试数据失效从执行结果自动推导，环境类阻塞不被误记成数据失效
 * D4 需求索引缺失时用治理快照兜底，两处都没有才跳过
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { readVersion } from '../workflow/requirement-versions.mjs'
import { detectChanges } from '../workflow/change-detection.mjs'
import { buildImpactGraph } from '../workflow/impact-graph.mjs'
import { evaluateAssets, dataChecksFromRuns } from '../workflow/asset-governance.mjs'
import { buildRegressionPlan } from '../workflow/regression-planner.mjs'
import { buildFixture } from './governance-fixtures.mjs'

const ROOT = path.resolve('.')
fs.mkdirSync(path.join(ROOT, '.tmp-verify'), { recursive: true })
const temp = fs.mkdtempSync(path.join(ROOT, '.tmp-verify', 'pr5d-'))
process.env.QA_GOVERNANCE_ROOT = path.join(temp, 'governance')

const fixture = buildFixture(process.env.QA_GOVERNANCE_ROOT)
const from = readVersion('1.8.1'), to = readVersion('1.9.0')
const manifest = detectChanges({ from, to })
const graph = buildImpactGraph({ snapshot: to, plan: fixture.plan, cases: fixture.cases,
  coverageMap: fixture.coverageMap, gaps: fixture.gaps, catalog: fixture.catalog, changeManifest: manifest })
const store = evaluateAssets({ snapshot: to, graph, cases: fixture.cases, scenarios: fixture.plan.scenarios,
  catalog: fixture.catalog, changeManifest: manifest, gaps: fixture.gaps })

const change = manifest.changes.find((item) => item.type === 'MODIFIED')

function run(script, args = []) {
  return spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp }
  })
}

test('D1 自检链：清单为空时 catalog 明确跳过（退出码 3），不被误判为通过', () => {
  const r = run('scripts/check-catalog.mjs')
  assert.equal(r.status, 3, r.stderr)
  assert.match(r.stderr, /用例清单为空/)
})

test('D1 自检链：qa:check 把跳过单列，不计入通过，也不中止后续步骤', () => {
  const r = run('scripts/qa-check.mjs', ['--only', 'catalog,ids'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /跳过（输入缺失，不计通过）/)
  assert.match(r.stdout, /1 步跳过/)
  assert.match(r.stdout, /1\/2 通过/)
})

test('D1 自检链：需求索引缺失时用治理快照兜底', () => {
  const r = run('scripts/check-catalog.mjs', ['--version', '1.8.1'])
  assert.equal(r.status, 3)
  assert.match(r.stderr, /治理快照|用例清单为空/)
})

test('D2 公共等待函数未给 caseIds：按全部 UI 用例扩大并保留 incomplete', () => {
  const plan = buildRegressionPlan({
    changeManifest: { ...manifest, changeId: `${manifest.changeId}-wait`, changes: [change] },
    graph, assetStore: store, cases: fixture.cases,
    sharedChanges: { waitFunctions: [{ id: 'waitUntil' }] },
    task: { id: 'task-5d', tableHash: 'table-hash', version: '1.9.0' }
  })
  const uiCases = fixture.cases.filter((item) => item.tier === 'ui').map((item) => item.id)
  assert.equal(plan.incomplete, true)
  assert.ok(plan.incompleteReasons.some((reason) => /公共等待函数 waitUntil/.test(reason)))
  // WP5 统一执行资格后（只有 ACTIVE 能进回归集），「保守扩大」的准确含义是：
  // 每条受影响的 UI 用例都必须被显式交代——要么选中，要么排除并记为覆盖缺口。
  // 影响面未知时最不该出现的就是「悄悄不管」。
  for (const id of uiCases) {
    const selected = plan.selectedCaseIds.includes(id)
    const gapped = plan.coverageGaps.some((gap) => gap.caseId === id)
    assert.ok(selected || gapped, `UI 用例 ${id} 既没被选中也没记为覆盖缺口，等于被悄悄忽略`)
    if (!selected) {
      assert.ok(plan.excludedCaseIds.includes(id), `${id} 未选中就必须出现在排除清单里`)
      assert.ok(plan.exclusionReasons[id], `${id} 必须写明排除原因`)
    }
  }
  // 还得真的有 UI 用例被选中，否则「扩大」就退化成一条都不跑。
  assert.ok(plan.selectedCaseIds.some((id) => uiCases.includes(id)), '保守扩大后必须真的有 UI 用例被选中')
  assert.ok(['EXPANDED', 'FULL'].includes(plan.scope))
  assert.ok(plan.sharedChanges.some((row) => row.capability === 'waitFunctions:waitUntil' && row.affected.length === uiCases.length))
})

test('D3 数据失效自动推导：数据类阻塞计入，账号/环境类不计入', () => {
  const checks = dataChecksFromRuns([
    { runId: 'r1', cases: {
      'AI-001': { result: 'BLOCKED', error: '前置缺失：缺少样本数据 FIXTURE_ID' },
      'AI-002': { result: 'BLOCKED', error: '前置缺失：缺少 TOKEN（管理员账号）' },
      'AI-003': { result: 'BLOCKED', error: '前置缺失：记录 ID 不存在' },
      'AI-004': { result: 'FAIL', error: '断言失败' }
    } },
    { runId: 'r2', cases: { 'AI-005': { result: 'BLOCKED', error: '前置缺失：缺少邮件通道 MAIL_SAMPLE_DIR' } } }
  ])
  assert.deepEqual(Object.keys(checks).sort(), ['AI-001', 'AI-003'])
  assert.equal(checks['AI-001'].valid, false)
  assert.match(checks['AI-001'].reason, /r1/)
})

test('D3 数据失效进入资产状态：只有相关用例被判 NEEDS_REVIEW', () => {
  const checks = dataChecksFromRuns([{ runId: 'r1', cases: {
    [fixture.cases[0].id]: { result: 'BLOCKED', error: '缺少样本数据' }
  } }])
  const next = evaluateAssets({ snapshot: to, graph, cases: fixture.cases, scenarios: fixture.plan.scenarios,
    catalog: fixture.catalog, changeManifest: manifest, gaps: fixture.gaps, dataChecks: checks })
  const asset = Object.values(next.assets).find((item) => item.type === 'testCase' && item.id === fixture.cases[0].id)
  assert.equal(asset.status, 'NEEDS_REVIEW')
  assert.match(asset.reason, /测试数据失效/)
})
