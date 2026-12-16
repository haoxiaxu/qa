import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { RUNTIME_ROOT as ROOT, runtimeEnvironment } from '../lib/qa-runtime.mjs'
import { runPython } from '../lib/python.mjs'
import { definitionHash } from '../lib/case-binding.mjs'
import { caseIdOfTitle } from '../lib/case-id.mjs'
import { read, write, digest } from './model.mjs'
import { preflight } from './preflight.mjs'
import { assertionRequiresWrite } from '../../config/assert-contract.mjs'
import { collectRuntimeMetadata } from './run-manifest.mjs'
import { executionModeOf, caseRequiresWrite } from '../../src/domain/case-model.mjs'
import { executionPolicy } from './execution-policy.mjs'
import { agentVerdict } from './agent-verdict.mjs'

const jsPath = (file) => file.replaceAll('\\', '/')
const relativeImport = (dir, file) => {
  const relative = jsPath(path.relative(dir, file))
  return relative.startsWith('.') ? relative : `./${relative}`
}
export function workflowEnvironment(task, dir, inherited) {
  const policy = task.approval?.executionPolicy || executionPolicy(inherited)
  return runtimeEnvironment({ ...inherited, BASE_URL: task.baseUrl, BASE_URL_180: task.baseUrl,
    BASE_URL_181: task.baseUrl, PW_STATIC: '0', PW_PROFILE: 'ci',
    CASE_TABLE: path.join(dir, 'approved.xlsx'), ALLOW_WRITE: policy.allowWrite ? '1' : '0', QA_AGENT_POLICY: JSON.stringify(policy),
    QA_REQUIREMENT_INDEX: path.join(dir, 'index.json') })
}

const SPEC_HEADER = (target) => [
  `import { test as uiTest } from ${JSON.stringify(relativeImport(target, path.join(ROOT, 'src/fixtures/ui')))};`,
  `import { test as apiTest } from ${JSON.stringify(relativeImport(target, path.join(ROOT, 'src/fixtures/api')))};`,
  `import { caseById } from ${JSON.stringify(relativeImport(target, path.join(ROOT, 'config/case-catalog.mjs')))};`,
  `import { runUiAssertion, runApiAssertion } from ${JSON.stringify(relativeImport(target, path.join(ROOT, 'src/capabilities')))};`
]

/** 一份 spec 的内容：所有用例都只委托给同一套夹具与解释器。 */
function specSource(target, cases) {
  const source = SPEC_HEADER(target)
  source.push(`import { test as agentTest } from '@playwright/test';`,
    `import { runAgentTest } from ${JSON.stringify(relativeImport(target, path.join(ROOT, 'scripts/workflow/agent-fixture')))};`)
  if (cases.some((c) => executionModeOf(c) === 'agent')) source.push(`agentTest.use({ trace: { mode: 'on', snapshots: true, screenshots: true, sources: false } });`)
  for (const c of cases) {
    if (executionModeOf(c) === 'agent') {
      source.push(`agentTest(${JSON.stringify(`${c.id} ${c.title} @${c.prio} @ui`)}, async ({ browser }, testInfo) => {`,
        `  await runAgentTest(browser, await caseById(${JSON.stringify(c.id)}), testInfo, ${JSON.stringify(path.dirname(target))});`, '});')
      continue
    }
    if (!['ui', 'api'].includes(c.tier)) throw new Error(`${c.id} 的端层 ${c.tier} 暂无本流程执行器，不能当成已执行`)
    const api = c.tier === 'api'
    source.push(`${api ? 'apiTest' : 'uiTest'}(${JSON.stringify(`${c.id} ${c.title} @${c.prio} @${c.tier}`)}, async ({ ${api ? 'api' : 'ui'} }, testInfo) => {`,
      `  await ${api ? 'runApiAssertion(api' : 'runUiAssertion(ui'}, await caseById(${JSON.stringify(c.id)}), testInfo);`, '});')
  }
  return source.join('\n') + '\n'
}

/**
 * 生成执行脚本：只读用例拆成多个 spec（Playwright 默认按文件并行），
 * 写操作集中在一个 spec 里顺序执行。
 *
 * 只把 workers 调大没有用：同文件内默认串行（playwright.config 的 fullyParallel=false）。
 * 读用例之间没有共享状态，才可以拆文件并行；写用例在账号/数据隔离未完成前必须串行。
 */
export function generateSpecs(dir, cases) {
  const target = path.join(dir, 'specs')
  fs.mkdirSync(target, { recursive: true })
  // 清掉上一轮生成的 spec：否则上次的用例会残留并被执行，绕过本轮清单。
  for (const name of fs.readdirSync(target).filter((file) => file.startsWith('workflow-') && file.endsWith('.spec.ts'))) {
    fs.rmSync(path.join(target, name), { force: true })
  }
  const writes = cases.filter((c) => caseRequiresWrite(c) || assertionRequiresWrite(c.assert))
  const reads = cases.filter((c) => !caseRequiresWrite(c) && !assertionRequiresWrite(c.assert))
  const CHUNK = 8
  let part = 0
  for (let i = 0; i < reads.length; i += CHUNK) {
    part += 1
    fs.writeFileSync(path.join(target, `workflow-read-${part}.spec.ts`), specSource(target, reads.slice(i, i + CHUNK)))
  }
  if (writes.length) fs.writeFileSync(path.join(target, 'workflow-write.spec.ts'), specSource(target, writes))
}

export function makeConfig(dir, runDir, { exploration = false } = {}) {
  const name = exploration ? 'agents.config.ts' : 'playwright.config.ts'
  const target = path.join(runDir, name)
  const base = JSON.stringify(relativeImport(runDir, path.join(ROOT, 'playwright.config')))
  const opts = exploration ? {
    testDir: path.join(ROOT, 'agents/tests'), outputDir: path.join(dir, 'exploration'),
    reporter: [['list']], workers: 1,
    projects: [{ name: 'agents', testMatch: '**/seed.spec.ts', use: { viewport: { width: 1600, height: 900 }, trace: 'retain-on-failure' } }]
  } : {
    testDir: path.join(dir, 'specs'), outputDir: path.join(runDir, 'artifacts'),
    reporter: [['list'], ['json', { outputFile: path.join(runDir, 'results.json') }], ['html', { outputFolder: path.join(runDir, 'html'), open: 'never' }]],
    // 默认单 worker：写用例依赖账号/数据隔离，未验证前不能并发。
    // 只读用例已拆成多文件，验证隔离后可用 QA_EXEC_WORKERS=2 打开。
    workers: Math.max(1, Number(process.env.QA_EXEC_WORKERS || 1)), retries: 0
  }
  const config = JSON.stringify(opts)
  fs.writeFileSync(target, `import { defineConfig } from '@playwright/test';\nimport base from ${base};\nconst options = ${config};\nexport default defineConfig({...base, ...options, ${exploration ? '' : "projects: base.projects?.filter(p => ['api','browser'].includes(p.name || '')),"}});\n`)
  return target
}

export async function command(cmd, args, { env, log, quiet = false } = {}) {
  if (log) fs.mkdirSync(path.dirname(log), { recursive: true })
  const stream = log ? fs.createWriteStream(log) : null
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const [name, dest] of [['stdout', process.stdout], ['stderr', process.stderr]]) child[name].on('data', (data) => {
      stream?.write(data); if (!quiet) dest.write(data)
    })
    child.on('error', (error) => { stream?.end(); reject(error) })
    child.on('close', (code) => { if (stream) stream.end(() => resolve(code ?? 1)); else resolve(code ?? 1) })
  })
}

function expectedValueOf(testCase, expectedId) {
  const item = (testCase.expected || []).find((expected) => expected.id === expectedId)
  const verification = item?.verification
  if (verification && verification.value !== undefined) return verification.value
  return item?.text ?? null
}

/**
 * 统一实际值结构（U6）：每条预期都要有占位，拿不到实际值时写 null，
 * 绝不用批次号/时间戳冒充实际结果。
 */
export function actualsOf(testCase, checks = []) {
  return (testCase.expected || []).map((item) => {
    const records = checks.filter((check) => check.expectedId === item.id)
    const expected = expectedValueOf(testCase, item.id)
    if (!records.length) return { expectedId: item.id, expected, actual: null, passed: null }
    if (records.length === 1) {
      const only = records[0]
      return { expectedId: item.id, expected,
        actual: only.actual !== undefined ? only.actual : null,
        passed: typeof only.passed === 'boolean' ? only.passed : null }
    }
    // 一条预期对应多条检查时，不能只取最后一条：最后一次通过会把前面的失败抹掉。
    // 保留每条检查的实际值，聚合 passed 采用「有失败即失败」，没有判定则 null。
    const values = records.map((check) => ({ toolCallId: check.toolCallId || '', predicate: check.predicate || '',
      actual: check.actual !== undefined ? check.actual : null, passed: typeof check.passed === 'boolean' ? check.passed : null }))
    const failed = values.some((value) => value.passed === false)
    const unknown = values.some((value) => value.passed === null)
    return { expectedId: item.id, expected,
      actual: values.map((value) => `${value.predicate || '检查'}=${JSON.stringify(value.actual)}`).join('；'),
      checkActuals: values, passed: failed ? false : unknown ? null : true }
  })
}

export function normalizeReport(report, cases, runId, blocked = {}) {
  const known = new Set(cases.map((c) => c.id)), found = new Map()
  const errors = (report.errors || []).map((e) => e.message || String(e))
  function visit(suite) {
    for (const spec of suite.specs || []) {
      const id = caseIdOfTitle(spec.title)
      if (!known.has(id)) { errors.push(`执行了审核清单之外的测试：${spec.title}`); continue }
      const tests = spec.tests || [], runs = tests.flatMap((t) => t.results || [])
      // Expected failures, retries, empty runs and skips never become PASS.
      const passed = spec.ok === true && tests.length === 1 && tests[0].status === 'expected' &&
        tests[0].expectedStatus === 'passed' && runs.length === 1 && runs[0].status === 'passed'
      const skipped = runs.length > 0 && runs.every((r) => r.status === 'skipped')
      const rec = { result: passed ? 'PASS' : skipped ? 'SKIP' : 'FAIL', runId,
        at: new Date().toISOString(), durationMs: runs.reduce((n, r) => n + (r.duration || 0), 0),
        evidence: runs.flatMap((r) => r.attachments || []).filter((a) => a.path).map((a) => a.path),
        error: runs.map((r) => r.error?.message || '').filter(Boolean).join('\n').slice(0, 2000) }
      const testCase = cases.find((c) => c.id === id)
      if (executionModeOf(testCase) === 'agent') {
        rec.executionMode = 'agent'; rec.attempted = runs.length > 0
        rec.result = 'INCONCLUSIVE'; rec.failureCategory = 'EXECUTION'
        const attachments = runs.flatMap((r) => r.attachments || []).filter((a) => a.name === 'agent-result' && a.path)
        if (attachments.length === 1 && runs.length === 1) {
          try {
            const result = read(attachments[0].path)
            const sessionPath = (result.evidence || []).find((file) => path.basename(file) === 'agent-session.json')
            const session = read(sessionPath)
            if (session.caseId !== id || result.caseId !== id) throw new Error('证据用例编号与审核用例不一致')
            if ((session.checks || []).some((check) => !check.evidence || !fs.existsSync(check.evidence))) throw new Error('缺少实际检查的截图证据')
            rec.actual = actualsOf(testCase, session.checks || [])
            const finished = session.actions?.some((a) => a.name === 'finish' && a.ok)
            const verdict = agentVerdict(testCase, { checks: session.checks, review: session.review, actions: session.actions,
              finished, error: (session.errors || []).join('；') || result.error,
              // 网络事件与写接口白名单必须从同一份证据回放：归一化不能重新猜一份策略。
              requests: Array.isArray(session.network) ? session.network : [],
              writePaths: Array.isArray(session.policy?.writePaths) ? session.policy.writePaths : [],
              evidenceExists: (file) => fs.existsSync(file) })
            if (verdict.result === result.result && (result.result !== 'PASS' || passed)) {
              Object.assign(rec, verdict, { failureCategory: result.failureCategory || verdict.failureCategory, checks: session.checks, verificationReview: session.review,
                completed: Boolean(finished && !session.errors?.length),
                expectedRecords: result.expectedRecords || [], writeRequests: result.writeRequests ?? null, usage: result.usage || null,
                evidence: [...new Set([...rec.evidence, ...(result.evidence || [])])] })
            } else rec.error = 'Agent 证据判定与 Playwright 结果不一致'
          } catch (error) { rec.error = `Agent 验证证据不可读：${error.message}` }
        } else rec.error ||= 'Agent 没有产出完整的执行证据'
      } else {
        // Script 实际值：Oracle 在断言过程中把逐条实际值挂成 attachment，不允许改断言结果。
        const actualFile = runs.flatMap((r) => r.attachments || [])
          .find((a) => a.name === 'actual-values' && a.path)
        if (actualFile) {
          try {
            const parsed = read(actualFile.path)
            if (Array.isArray(parsed)) rec.actual = parsed
          } catch (error) { errors.push(`${id} 的实际值附件不可读：${error.message}`) }
        }
      }
      if (found.has(id)) errors.push(`同一审核用例重复执行：${id}`)
      for (const attachment of rec.evidence) if (!fs.existsSync(attachment)) {
        errors.push(`${id} 缺少证据附件 ${attachment}`)
        if (rec.executionMode === 'agent') { rec.result = 'INCONCLUSIVE'; rec.error = '执行证据文件缺失' }
      }
      found.set(id, rec)
    }
    for (const child of suite.suites || []) visit(child)
  }
  for (const s of report.suites || []) visit(s)
  for (const c of cases) if (!found.has(c.id)) {
    // 前置缺失的用例没有生成 spec，不算「漏跑」，也不能记成 FAIL；单独记 BLOCKED 并保留原因。
    if (blocked[c.id]) {
      found.set(c.id, { result: 'BLOCKED', runId, executionMode: executionModeOf(c), failureCategory: blocked[c.id].category || (executionModeOf(c) === 'manual' ? 'MANUAL' : 'ENVIRONMENT'), error: `前置缺失：${blocked[c.id].reasons.join('；')}`,
        evidence: [], at: new Date().toISOString(), dependencies: blocked[c.id].dependencies })
      continue
    }
    errors.push(`${c.id} 没有执行结果`)
    found.set(c.id, { result: 'NOT_RUN', runId, error: '报告缺少该审核用例', evidence: [], at: new Date().toISOString() })
  }
  return { runId, cases: Object.fromEntries(found), errors }
}

/**
 * 执行一批已审核用例。
 *
 * `scope` 记录这一批的执行范围：默认 approved（全量），失败续跑时为 failed-only。
 * 只执行失败集合时，报告与汇总必须按批次折叠，不能把这一批当成整体结论。
 */
export async function executeTask({ task, dir, cases, env, scope = { kind: 'approved' } }) {
  env = workflowEnvironment(task, dir, env)
  // 6A：清单只在执行结束时生成，但需要真实的起止时间与运行时元数据，这里先采集。
  const startedAt = new Date().toISOString()
  const runtimeMetadata = collectRuntimeMetadata(workflowEnvironment(task, dir, env))
  // 先判前置：缺账号/通道/写开关的用例不生成 spec，避免把环境问题记成产品失败。
  const preflightResult = preflight({ dir, cases, env })
  const runnable = cases.filter((c) => !preflightResult.blocked[c.id])
  const runId = `${Date.now()}-${task.runs.length + 1}`, runDir = path.join(dir, 'runs', runId)
  fs.mkdirSync(runDir, { recursive: true })
  if (!runnable.length) {
    const results = normalizeReport({ suites: [] }, cases, runId, preflightResult.blocked)
    results.exitCode = 0
    results.scope = { ...scope, caseIds: cases.map((c) => c.id) }
    results.preflight = preflightResult
    write(path.join(runDir, 'normalized-results.json'), results)
    return { runId, runDir: path.relative(dir, runDir), results, startedAt,
      completedAt: new Date().toISOString(), runtimeMetadata }
  }
  generateSpecs(dir, runnable)
  const config = makeConfig(dir, runDir)
  const runtime = { ...workflowEnvironment(task, dir, env), PW_RUN_ID: `workflow-${task.id}-${runId}` }
  const checks = [['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json'],
    ['node_modules/playwright/cli.js', 'test', '--config', config, '--list', '--reporter=line']]
  for (let i = 0; i < checks.length; i++) {
    if (await command(process.execPath, checks[i], { env: runtime, log: path.join(runDir, `check-${i}.log`) }) !== 0) throw new Error(`执行前检查失败，见 ${path.relative(ROOT, runDir)}/check-${i}.log`)
  }
  const args = ['node_modules/playwright/cli.js', 'test', '--config', config]
  if (runnable.some((c) => executionModeOf(c) === 'agent')) args.push('--workers', '1')
  if (task.headed) args.push('--headed')
  const exitCode = await command(process.execPath, args, { env: runtime, log: path.join(runDir, 'execution.log') })
  const file = path.join(runDir, 'results.json')
  if (!fs.existsSync(file)) throw new Error(`测试未输出结果（${exitCode}），见 ${runDir}/execution.log`)
  const results = normalizeReport(read(file), cases, runId, preflightResult.blocked)
  results.exitCode = exitCode
  results.scope = { ...scope, caseIds: cases.map((c) => c.id) }
  results.preflight = preflightResult
  if (exitCode && Object.values(results.cases).every((c) => c.result === 'PASS')) results.errors.push(`Playwright 异常退出 ${exitCode}`)
  write(path.join(runDir, 'normalized-results.json'), results)
  return { runId, runDir: path.relative(dir, runDir), results, startedAt,
    completedAt: new Date().toISOString(), runtimeMetadata }
}

export function backfillTask(dir, run) {
  const source = path.join(dir, 'review.xlsx'), snapshot = path.join(dir, 'approved.xlsx')
  const expected = definitionHash(snapshot)
  if (definitionHash(source) !== expected) throw new Error('审核原表定义已发生变化，拒绝回写；执行结果已保留，请恢复定义或重新审核')
  const results = path.join(dir, run.runDir, 'normalized-results.json')
  const readiness = path.join(dir, 'data-readiness.json')
  // 数据预检结果随回填进入 Excel：受控引用池 vs 本地样本池要能一眼区分，缺数据是 BLOCKED 不是产品缺陷。
  const code = runPython('scripts/case-table/backfill_xlsx.py', ['--xlsx', source, '--results', results,
    '--run', run.runId, '--snapshot', snapshot, '--expected-definition', expected,
    ...(fs.existsSync(readiness) ? ['--data-readiness', readiness] : [])])
  if (code) throw new Error('Excel 回写失败；关闭 Excel 后重试 qa:continue，不需要重新执行测试')
}

export function verifyFileHash(file, expected) {
  if (!fs.existsSync(file) || digest(fs.readFileSync(file)) !== expected) throw new Error(`审核绑定文件已变化：${path.basename(file)}；请重新审核`)
}
