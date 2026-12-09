import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { RUNTIME_ROOT as ROOT, runtimeEnvironment } from '../lib/qa-runtime.mjs'
import { runPython } from '../lib/python.mjs'
import { definitionHash } from '../lib/case-binding.mjs'
import { caseIdOfTitle } from '../lib/case-id.mjs'
import { read, write, digest } from './model.mjs'

const jsPath = (file) => file.replaceAll('\\', '/')
const relativeImport = (dir, file) => {
  const relative = jsPath(path.relative(dir, file))
  return relative.startsWith('.') ? relative : `./${relative}`
}
export function workflowEnvironment(task, dir, inherited) {
  return runtimeEnvironment({ ...inherited, BASE_URL: task.baseUrl, BASE_URL_180: task.baseUrl,
    BASE_URL_181: task.baseUrl, PW_STATIC: '0', PW_PROFILE: 'ci',
    CASE_TABLE: path.join(dir, 'approved.xlsx'), ALLOW_WRITE: '1',
    QA_REQUIREMENT_INDEX: path.join(dir, 'index.json') })
}

/** All generated tests delegate to the same fixtures and assertion implementations as existing tests. */
export function generateSpecs(dir, cases) {
  const target = path.join(dir, 'specs')
  fs.mkdirSync(target, { recursive: true })
  const source = [
    `import { test as uiTest } from ${JSON.stringify(relativeImport(target, path.join(ROOT, 'src/fixtures/ui')))};`,
    `import { test as apiTest } from ${JSON.stringify(relativeImport(target, path.join(ROOT, 'src/fixtures/api')))};`,
    `import { caseById } from ${JSON.stringify(relativeImport(target, path.join(ROOT, 'config/case-catalog.mjs')))};`,
    `import { runUiAssertion, runApiAssertion } from ${JSON.stringify(relativeImport(target, path.join(ROOT, 'src/capabilities')))};`
  ]
  for (const c of cases) {
    if (!['ui', 'api'].includes(c.tier)) throw new Error(`${c.id} 的端层 ${c.tier} 暂无本流程执行器，不能当成已执行`)
    const api = c.tier === 'api'
    source.push(`${api ? 'apiTest' : 'uiTest'}(${JSON.stringify(`${c.id} ${c.title} @${c.prio} @${c.tier}`)}, async ({ ${api ? 'api' : 'ui'} }, testInfo) => {`,
      `  await ${api ? 'runApiAssertion(api' : 'runUiAssertion(ui'}, await caseById(${JSON.stringify(c.id)}), testInfo);`, '});')
  }
  fs.writeFileSync(path.join(target, 'workflow.spec.ts'), source.join('\n') + '\n')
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
    workers: 1, retries: 0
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

export function normalizeReport(report, cases, runId) {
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
      if (found.has(id)) errors.push(`同一审核用例重复执行：${id}`)
      for (const attachment of rec.evidence) if (!fs.existsSync(attachment)) errors.push(`${id} 缺少证据附件 ${attachment}`)
      found.set(id, rec)
    }
    for (const child of suite.suites || []) visit(child)
  }
  for (const s of report.suites || []) visit(s)
  for (const c of cases) if (!found.has(c.id)) {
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
  generateSpecs(dir, cases)
  const runId = `${Date.now()}-${task.runs.length + 1}`, runDir = path.join(dir, 'runs', runId)
  fs.mkdirSync(runDir, { recursive: true })
  const config = makeConfig(dir, runDir)
  const runtime = { ...workflowEnvironment(task, dir, env), PW_RUN_ID: `workflow-${task.id}-${runId}` }
  const checks = [['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json'],
    ['node_modules/playwright/cli.js', 'test', '--config', config, '--list', '--reporter=line']]
  for (let i = 0; i < checks.length; i++) {
    if (await command(process.execPath, checks[i], { env: runtime, log: path.join(runDir, `check-${i}.log`) }) !== 0) throw new Error(`执行前检查失败，见 ${path.relative(ROOT, runDir)}/check-${i}.log`)
  }
  const args = ['node_modules/playwright/cli.js', 'test', '--config', config]
  if (task.headed) args.push('--headed')
  const exitCode = await command(process.execPath, args, { env: runtime, log: path.join(runDir, 'execution.log') })
  const file = path.join(runDir, 'results.json')
  if (!fs.existsSync(file)) throw new Error(`测试未输出结果（${exitCode}），见 ${runDir}/execution.log`)
  const results = normalizeReport(read(file), cases, runId)
  results.exitCode = exitCode
  results.scope = { ...scope, caseIds: cases.map((c) => c.id) }
  if (exitCode && Object.values(results.cases).every((c) => c.result === 'PASS')) results.errors.push(`Playwright 异常退出 ${exitCode}`)
  write(path.join(runDir, 'normalized-results.json'), results)
  return { runId, runDir: path.relative(dir, runDir), results }
}

export function backfillTask(dir, run) {
  const source = path.join(dir, 'review.xlsx'), snapshot = path.join(dir, 'approved.xlsx')
  const expected = definitionHash(snapshot)
  if (definitionHash(source) !== expected) throw new Error('审核原表定义已发生变化，拒绝回写；执行结果已保留，请恢复定义或重新审核')
  const results = path.join(dir, run.runDir, 'normalized-results.json')
  const code = runPython('scripts/case-table/backfill_xlsx.py', ['--xlsx', source, '--results', results,
    '--run', run.runId, '--snapshot', snapshot, '--expected-definition', expected])
  if (code) throw new Error('Excel 回写失败；关闭 Excel 后重试 qa:continue，不需要重新执行测试')
}

export function verifyFileHash(file, expected) {
  if (!fs.existsSync(file) || digest(fs.readFileSync(file)) !== expected) throw new Error(`审核绑定文件已变化：${path.basename(file)}；请重新审核`)
}
