/**
 * qa:run —— 端到端测试链路的唯一入口。
 *
 * 一句话（或等价参数）→ plan.json → PREFLIGHT → RUNNING → EVIDENCE → SYNCED
 * →（发布批次）GATE → AWAITING_APPROVAL → RESUMED → ARCHIVED
 * →（日常批次）直接 ARCHIVED
 *
 * 它不是替代 run-batch，而是把 run-batch / release-gate / sync-registry / 用例表回填
 * 串起来。两个停人位置只在真正需要时出现：
 *   - 写操作执行前（write 审批，任何批次都一样）；
 *   - 发布结论归档前（release 审批，仅 --release / qa:release）。
 * 普通点测跑到 SYNCED 就回写结果并归档，不再等发布审批。
 *
 * 用法：
 *   node scripts/qa-run.mjs plan  "测一下 1.8.1 成果集市的 MKT-01，只读"        # 只出 plan.json，不执行
 *   node scripts/qa-run.mjs start --text "跑全量回归 1.8.1"
 *   node scripts/qa-run.mjs start --version 1.8.1 --grep "@181" --mode read --workers 1
 *   node scripts/qa-run.mjs start --version 1.8.1 --grep "@181" --mode write        # 停在写审批
 *   node scripts/qa-run.mjs start --release --version 1.8.1 --grep "@181"           # 发布验证，停 release 审批
 *   node scripts/qa-run.mjs approve <RUN_ID> --gate write --role QA-值班 --note "只跑 MKT-03/04"
 *   node scripts/qa-run.mjs approve <RUN_ID> --gate release --role QA-值班 --note "接受 1 条已知缺陷"
 *   node scripts/qa-run.mjs reject  <RUN_ID> --gate write --role QA-值班 --note "样本未就绪"
 *
 * 审批人只写角色码（QA/REL/DEV/OPS/PM-标识），不写个人姓名；
 * 非法值由 lib/flow-state.mjs 的 resolveApprover 直接拒绝。
 *   node scripts/qa-run.mjs resume  <RUN_ID>
 *   node scripts/qa-run.mjs status  <RUN_ID>
 *   node scripts/qa-run.mjs list
 *
 * 为什么审批要绑哈希：
 *   审批人看的是 plan.json 和当时的 manifest/gate.json。如果审批后有人改了 --grep、
 *   换了 BASE_URL，或者把 results.json 换成另一批，审批就变成「批 A 跑 B」。
 *   planHash 覆盖执行要素，evidenceHash 覆盖结果/证据，两者任一变化审批自动失效。
 */
import fs from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  FLOW_VERSION,
  STATES,
  appendEvent,
  canApprove,
  canTransition,
  evidenceHash,
  isValidRunId,
  judgeAuthProbe,
  nowRunId,
  planHash,
  readJson,
  resolveApprover,
  resolveTarget,
  sha256,
  writeJson
} from './lib/flow-state.mjs'
import { versionProfile } from '../config/project.mjs'
import { TEST_DECL, idOf } from './lib/case-id.mjs'
import { parseIntent } from './lib/intent-plan.mjs'
import { persistResults } from './lib/persist-results.mjs'
import { bindCaseTable, verifyCaseBinding } from './lib/case-binding.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
dotenv.config({ path: path.join(ROOT, '.env') })
const RUNS_DIR = path.join(ROOT, 'reports', 'runs')

/** 鉴权探活接口：默认 /api/auth/getUserInfo（轻量、必须登录、已有客户端在用） */
const AUTH_PROBE_PATH = process.env.AUTH_PROBE_PATH || '/api/auth/getUserInfo'

// 主流程是同步的，沿用 env 可达探活的做法：在子进程里跑 fetch，避免整条链改成 async
const AUTH_PROBE_SCRIPT = `
const url = process.env.PROBE_URL
fetch(url, { headers: { token: process.env.PROBE_TOKEN }, signal: AbortSignal.timeout(9000) })
  .then(async (r) => {
    const text = await r.text()
    let body = null
    try { body = JSON.parse(text) } catch {}
    console.log(JSON.stringify({ status: r.status, body, text: text.slice(0, 160) }))
  })
  .catch((e) => { console.error(e.name + ': ' + e.message); process.exit(2) })
`

function fail(message, code = 1) {
  console.error(`\n[flow] ${message}`)
  process.exit(code)
}

function parseArgs(argv) {
  const out = { positional: [], booleans: new Set() }
  const valueFlags = new Set([
    '--version',
    '--env',
    '--grep',
    '--mode',
    '--scope',
    '--workers',
    '--profile',
    '--project',
    '--intent',
    '--text',
    '--run',
    '--gate',
    '--by',
    '--role',
    '--note'
  ])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (
      a === '--plan-only' ||
      a === '--no-registry' ||
      a === '--no-table' ||
      a === '--release' ||
      a === '--strict' ||
      a === '--force-rerun' ||
      a === '--help' ||
      a === '-h'
    ) {
      out.booleans.add(a)
    } else if (a.startsWith('--') && a.includes('=')) {
      const [key, ...rest] = a.split('=')
      out[key] = rest.join('=')
    } else if (valueFlags.has(a)) {
      out[a] = String(argv[++i] || '')
    } else if (a.startsWith('--')) {
      fail(`未知参数：${a}`, 2)
    } else {
      out.positional.push(a)
    }
  }
  return out
}

function runDirOf(runId) {
  if (!isValidRunId(runId)) fail(`批次号非法：${runId || '(空)'}（只接受 YYYYMMDD-HHMMSS）`, 2)
  return path.join(RUNS_DIR, runId)
}

function loadFlow(runId) {
  const dir = runDirOf(runId)
  const run = readJson(path.join(dir, 'run.json'))
  if (!run) fail(`找不到批次运行记录：${path.relative(ROOT, path.join(dir, 'run.json'))}`)
  return { dir, run }
}

/**
 * 计划防篡改：run.json 里存的是 start 时的 planHash。
 * 如果有人在审批前手改 plan.json（换 env、放开 @write、改 grep），
 * 旧审批不能继续生效，必须重新 start 生成新计划。
 * 这条校验放在 approve/reject/resume 的入口，而不是只放在审批函数里，
 * 否则「先改计划、再 resume」可以绕过审批。
 */
function assertPlanIntact(run, plan) {
  if (!plan || !run.planHash) fail(`批次缺少 plan.json 或 planHash，无法确认执行内容：${run.runId}`)
  if (plan.runId && plan.runId !== run.runId) {
    fail(`plan.json 的批次号（${plan.runId}）与 run.json（${run.runId}）不一致，拒绝继续。`)
  }
  const current = planHash(plan)
  if (current !== run.planHash) {
    fail(
      `plan.json 已被修改（当前 ${current.slice(0, 8)}…，计划生成时 ${String(run.planHash).slice(0, 8)}…）。` +
        '请重新 start 生成计划并重新审批，不要手工改计划后直接 resume。'
    )
  }
}

function updateFlow(dir, run, to, patch = {}, event = '') {
  const from = run.state
  if (to && from !== to) {
    if (!canTransition(from, to)) fail(`非法状态迁移：${from} → ${to}`)
    run.state = to
  }
  Object.assign(run, patch)
  run.updatedAt = new Date().toISOString()
  writeJson(path.join(dir, 'run.json'), run)
  appendEvent(dir, { at: run.updatedAt, from, to: to || from, event })
  return run
}

function walkSpecs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkSpecs(full, out)
    else if (entry.name.endsWith('.spec.ts')) out.push(full)
  }
  return out
}

/** 本批次实际执行到的用例编号：用于核对写模式有没有跑到审批清单之外 */
function executedCaseIds(resultsPath) {
  const results = readJson(resultsPath)
  if (!results) return []
  const ids = new Set()
  const walk = (suites) => {
    for (const suite of suites || []) {
      for (const spec of suite.specs || []) {
        const id = idOf(spec.title || '')
        if (id) ids.add(id)
      }
      walk(suite.suites)
    }
  }
  walk(results.suites)
  return [...ids].sort()
}

/** 按 grep 过滤 @write 用例，审批页列出的是「本次实际会写」的编号，不是全仓写用例 */
function discoverWriteCases(grep) {
  let re = null
  if (grep) {
    try {
      re = new RegExp(grep)
    } catch {
      re = null
    }
  }
  const ids = new Set()
  for (const file of walkSpecs(path.join(ROOT, 'specs'))) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (!line.includes('@write')) continue
      if (re && !re.test(line)) continue
      for (const m of line.matchAll(TEST_DECL)) ids.add(m[1])
    }
  }
  return [...ids].sort()
}

function buildPlan(opts, intentFromPositional = '') {
  const intentText = String(opts['--text'] || intentFromPositional || '').trim()
  const parsed = intentText ? parseIntent(intentText) : null
  if (parsed?.error) fail(`一句话解析失败：${parsed.error}`, 2)

  const version = String(opts['--version'] || parsed?.version || '').trim()
  if (!version) fail('需要 --version，或用 --text 给一句话让系统解析出版本（门禁按版本选台账和必测集合）', 2)
  const versionCfg = versionProfile(version)
  if (!versionCfg) fail(`版本 ${version} 未在 config/project.mjs 登记；无法确定台账、必测集合和环境。`, 2)
  if (!fs.existsSync(path.join(ROOT, versionCfg.failureLedger))) {
    fail(`版本 ${version} 缺少 ${versionCfg.failureLedger}，门禁无法判定。`, 2)
  }

  const mode = String(opts['--mode'] || parsed?.mode || 'read')
  if (!['read', 'write'].includes(mode)) fail(`--mode 只支持 read / write，收到：${mode}`, 2)

  const envFlag = String(opts['--env'] || '').trim() || parsed?.env || ''
  const target = resolveTarget(version, envFlag, process.env)
  const workers = Number(opts['--workers'] || 1)
  if (!Number.isInteger(workers) || workers < 1) fail(`--workers 非法：${opts['--workers']}`, 2)
  const profile = String(opts['--profile'] || process.env.PW_PROFILE || 'local')
  const project = String(opts['--project'] || parsed?.project || '')
  const grep = String(opts['--grep'] || parsed?.grep || '')
  if (grep) {
    try {
      new RegExp(grep)
    } catch (e) {
      fail(`--grep 不是合法正则：${e instanceof Error ? e.message : e}`, 2)
    }
  }

  // full：无 --grep/--project，按发布口径核整个必测集合；targeted：点名/点模块验证，
  // 门禁只对执行到的用例负责，覆盖不足降级为提醒。默认由范围推导，也允许显式指定。
  const scope = String(opts['--scope'] || parsed?.scope || (grep || project ? 'targeted' : 'full'))
  if (!['full', 'targeted'].includes(scope)) fail(`--scope 只支持 full / targeted，收到：${scope}`, 2)
  if (!grep && !project && scope !== 'full') {
    fail('计划范围为空：请给用例编号/模块名，或用 --grep / --project 指定范围；全量请加 --scope full', 2)
  }

  const warnings = [...(parsed?.warnings || [])].filter((w) => {
    if (opts['--version'] && parsed?.versionDefaulted && (w.startsWith('未在句子中识别版本') || w.startsWith('若默认版本不对'))) return false
    if (opts['--mode'] && parsed?.modeDefaulted && w.startsWith('未识别读写模式')) return false
    return true
  })
  if (opts['--version'] && parsed?.version && String(opts['--version']) !== parsed.version) {
    warnings.push(`原话识别版本 ${parsed.version}，被显式 --version ${opts['--version']} 覆盖`)
  }
  if (opts['--mode'] && parsed?.mode && String(opts['--mode']) !== parsed.mode) {
    warnings.push(`原话识别模式 ${parsed.mode}，被显式 --mode ${opts['--mode']} 覆盖`)
  }

  const grepInvert = mode === 'read' ? '@write' : ''
  const writeCases = mode === 'write' ? discoverWriteCases(grep) : []

  // 流程档位：日常（quick）只回写与归档；发布（release）再加门禁与审批。
  // 只影响「跑完之后走多远」，不改变执行内容，因此不进 planHash。
  const flow = opts.booleans.has('--release') || opts.booleans.has('--strict') ? 'release' : 'quick'

  const playwrightArgs = ['--workers', String(workers)]
  if (project) playwrightArgs.push('--project', project)
  // 写模式必须只执行审批清单里的 @write 用例：
  // 如果直接沿用 --grep，grep 范围内的只读用例也会跟着跑，
  // 审批页却只列了 writeCases，等于「批了 2 条、跑了 10 条」。
  // 标注在标题末尾，所以用「原 grep 之后必须出现 @write」做与运算。
  let effectiveGrep = grep
  if (mode === 'write') {
    if (!grep) effectiveGrep = '@write'
    // grep 本身已经含 @write 时不能再拼一次，否则会变成「标题里要出现两次 @write」
    else if (!/@write/.test(grep)) effectiveGrep = `(${grep}).*@write`
  }
  if (effectiveGrep) playwrightArgs.push('--grep', effectiveGrep)
  if (grepInvert) playwrightArgs.push('--grep-invert', grepInvert)

  return {
    planVersion: 1,
    runId: '',
    createdAt: '',
    intent: String(opts['--intent'] || intentText || intentFromPositional || ''),
    intentSource: opts['--intent'] ? 'explicit' : opts['--text'] ? 'text' : intentFromPositional ? 'positional' : 'none',
    versionSource: opts['--version'] ? 'explicit' : parsed?.versionSource || 'explicit',
    warnings,
    version,
    env: target.env,
    envSource: target.source,
    envFallback: target.fallback,
    baseUrl: target.baseUrl,
    flow,
    mode,
    scope,
    grep,
    grepInvert,
    project,
    workers,
    profile,
    writeCases,
    playwrightArgs,
    caseTable: bindCaseTable(version)
  }
}

function allocateRunId() {
  let id = nowRunId()
  let bump = 0
  while (fs.existsSync(path.join(RUNS_DIR, id))) {
    bump += 1
    id = nowRunId(new Date(Date.now() + bump * 1000))
  }
  return id
}

function printPlan(plan, dir) {
  console.log('\n[plan]')
  console.log(`  批次：${plan.runId}`)
  console.log(`  版本：${plan.version}｜环境：${plan.env}（${plan.envSource}${plan.envFallback ? '，回退 BASE_URL' : ''}）`)
  console.log(`  地址：${plan.baseUrl}`)
  console.log(`  流程：${plan.flow === 'release' ? '发布验证（门禁 + release 审批）' : '日常（回写后直接归档，不等审批）'}`)
  console.log(`  模式：${plan.mode}｜范围：${plan.scope}${plan.mode === 'write' ? `｜写用例 ${plan.writeCases.length} 条：${plan.writeCases.join('、') || '(未发现)'}` : '（排除 @write）'}`)
  console.log(`  范围：${plan.grep || '(全量)'}${plan.grepInvert ? `，排除 ${plan.grepInvert}` : ''}｜workers=${plan.workers}｜profile=${plan.profile}`)
  if (plan.intent) console.log(`  原话：${plan.intent}`)
  if (plan.versionSource === 'default') console.log('  ! 版本来自默认值，不是原话识别结果')
  for (const w of plan.warnings || []) console.log(`  ! ${w}`)
  console.log(`  计划：${path.relative(ROOT, path.join(dir, 'plan.json'))}`)
}

function start(opts) {
  const plan = buildPlan(opts, opts.positional.join(' ').trim())
  const runId = allocateRunId()
  plan.runId = runId
  plan.createdAt = new Date().toISOString()
  const dir = path.join(RUNS_DIR, runId)
  fs.mkdirSync(dir, { recursive: true })
  plan.caseTable = bindCaseTable(plan.version, dir)
  process.env.CASE_TABLE = plan.caseTable.snapshot

  const hash = planHash(plan)
  writeJson(path.join(dir, 'plan.json'), plan)
  const run = {
    flowVersion: FLOW_VERSION,
    runId,
    state: STATES.PLANNED,
    planPath: path.relative(ROOT, path.join(dir, 'plan.json')),
    planHash: hash,
    pendingGate: null,
    approvals: {},
    evidenceHash: '',
    stages: {},
    createdAt: plan.createdAt,
    updatedAt: plan.createdAt
  }
  writeJson(path.join(dir, 'run.json'), run)
  appendEvent(dir, { at: plan.createdAt, from: '', to: STATES.PLANNED, event: 'plan' })
  printPlan(plan, dir)

  if (opts.booleans.has('--plan-only') || plan.versionSource === 'default') {
    const why = plan.versionSource === 'default' ? '版本来自默认值，先停在计划阶段等人确认' : '计划已生成，未执行'
    console.log(`\n[flow] ${why}。下一步：npm run qa:resume -- ${runId}`)
    return 0
  }
  return preflightStage(dir, run, plan, opts)
}

function probeAuth(baseUrl, token) {
  const url = `${String(baseUrl).replace(/\/$/, '')}${AUTH_PROBE_PATH}`
  const res = spawnSync(process.execPath, ['-e', AUTH_PROBE_SCRIPT], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 12000,
    env: { ...process.env, PROBE_URL: url, PROBE_TOKEN: token }
  })
  if (res.error || res.status !== 0) {
    const why = String(res.stderr || res.error?.message || '').trim().slice(0, 120)
    return { ok: false, detail: `鉴权探活请求失败：${why || '未知错误'}` }
  }
  let parsed
  try {
    parsed = JSON.parse(String(res.stdout).trim())
  } catch {
    return { ok: false, detail: `鉴权探活返回非 JSON：${String(res.stdout).trim().slice(0, 120)}` }
  }
  return judgeAuthProbe(parsed)
}

function preflightStage(dir, run, plan, opts) {
  updateFlow(dir, run, STATES.PREFLIGHT, {}, 'preflight:start')
  const checks = []

  // 1) 静态质量链：台账、追溯、入口、单测、类型。preflight 不过就不该开跑。
  const staticRun = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'qa-check.mjs'), '--contract'], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true
  })
  const staticLog = `${staticRun.stdout || ''}${staticRun.stderr || ''}`
  fs.writeFileSync(path.join(dir, 'preflight-static.log'), staticLog, 'utf8')
  checks.push({
    name: 'static',
    ok: staticRun.status === 0,
    detail: staticRun.status === 0 ? 'qa:check 通过' : `qa:check 退出码 ${staticRun.status}，见 preflight-static.log`
  })

  // 2) 目标环境可达：这里不验业务，只验地址是活的，避免满屏 ECONNREFUSED 被读成产品全崩
  let reachable = { ok: false, detail: '' }
  try {
    const res = spawnSync(process.execPath, ['-e', `fetch(${JSON.stringify(plan.baseUrl)},{signal:AbortSignal.timeout(9000)}).then(r=>{console.log(r.status);process.exit(0)}).catch(e=>{console.error(e.name+': '+e.message);process.exit(2)})`], {
      encoding: 'utf8',
      windowsHide: true
    })
    const status = Number(String(res.stdout || '').trim())
    reachable = res.status === 0 && status > 0 && status < 500
      ? { ok: true, detail: `HTTP ${status}` }
      : { ok: false, detail: `不可达/5xx：${String(res.stderr || res.stdout || '').trim().slice(0, 120)}` }
  } catch (e) {
    reachable = { ok: false, detail: e instanceof Error ? e.message : String(e) }
  }
  checks.push({ name: 'env', ok: reachable.ok, detail: reachable.detail })

  // 3) token：既验「有没有」，也验「有效没」——过期 token 会让整批用例 401，被误读为产品缺陷
  const token = String(process.env.STORAGE_TOKEN || process.env.TOKEN || '').trim()
  checks.push({ name: 'token', ok: Boolean(token), detail: token ? '已配置' : '缺少 TOKEN / STORAGE_TOKEN' })
  if (token) {
    const auth = probeAuth(plan.baseUrl, token)
    checks.push({ name: 'auth', ok: auth.ok, detail: auth.detail })
  }

  // 4) 写用例：写模式必须能列出具体编号，审批才有对象
  if (plan.mode === 'write') {
    checks.push({
      name: 'write-cases',
      ok: plan.writeCases.length > 0,
      detail: plan.writeCases.length ? plan.writeCases.join('、') : '未发现与 --grep 匹配的 @write 用例'
    })
  }

  if (plan.envFallback) checks.push({ name: 'env-source', ok: true, detail: `BASE_URL_${plan.env} 未配置，回退 BASE_URL（审查页会标注）` })

  const ok = checks.every((c) => c.ok)
  writeJson(path.join(dir, 'preflight.json'), { at: new Date().toISOString(), ok, checks })
  for (const c of checks) console.log(`  ${c.ok ? '✓' : '✗'} ${c.name}：${c.detail}`)

  if (!ok) {
    updateFlow(dir, run, STATES.BLOCKED, { blockedReason: 'preflight 未通过' }, 'preflight:blocked')
    fail('PREFLIGHT 未通过，批次停在 BLOCKED；修正后重新 start，不要带着错误前置开跑。')
  }
  updateFlow(dir, run, null, {}, 'preflight:pass')

  if (plan.mode === 'write') {
    updateFlow(dir, run, STATES.AWAITING_APPROVAL, { pendingGate: 'write' }, 'approval:write')
    console.log(`\n[flow] 写操作执行前暂停。本批次将执行 ${plan.writeCases.length} 条写用例。`)
    console.log(`  审批：npm run qa:approve -- ${plan.runId} --gate write --role QA-值班 --note "<依据>"`)
    console.log(`  拒绝：npm run qa:reject  -- ${plan.runId} --gate write --role QA-值班 --note "<原因>"`)
    return 0
  }
  return runStage(dir, run, plan, opts)
}

function runStage(dir, run, plan, opts) {
  if (plan.caseTable) process.env.CASE_TABLE = verifyCaseBinding(plan.caseTable)
  if (run.state !== STATES.RUNNING) updateFlow(dir, run, STATES.RUNNING, {}, 'run:start')
  const startedAt = new Date().toISOString()
  console.log(`\n[run] 执行批次 ${run.runId}（${plan.mode === 'write' ? '含写操作' : '只读'}）...`)

  const batchArgs = [path.join(ROOT, 'scripts', 'run-batch.mjs'), ...plan.playwrightArgs]
  const child = spawnSync(process.execPath, batchArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      PW_RUN_ID: run.runId,
      BASE_URL: plan.baseUrl,
      PW_PROFILE: plan.profile,
      ALLOW_WRITE: plan.mode === 'write' ? '1' : '0'
    }
  })
  const finishedAt = new Date().toISOString()
  const status = child.status

  run.stages = {
    ...(run.stages || {}),
    run: { status, startedAt, finishedAt, command: `node scripts/run-batch.mjs ${plan.playwrightArgs.join(' ')}` }
  }
  updateFlow(dir, run, null, { stages: run.stages }, `run:finish exit=${status}`)

  if (status === null) {
    updateFlow(dir, run, STATES.BLOCKED, { blockedReason: 'run-batch 无法启动' }, 'run:blocked')
    fail('RUNNING 阶段无法启动 run-batch（属于运行环境问题）。')
  }
  const manifestPath = path.join(dir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) {
    updateFlow(dir, run, STATES.BLOCKED, { blockedReason: '批次结束但没有 manifest.json' }, 'evidence:missing')
    fail('RUNNING 结束但没有 manifest.json，无法进入 EVIDENCE；请查看上面的 Playwright 输出。')
  }
  return evidenceStage(dir, run, plan, opts)
}

function evidenceStage(dir, run, plan, opts) {
  if (run.state !== STATES.EVIDENCE) updateFlow(dir, run, STATES.EVIDENCE, {}, 'evidence:start')
  const manifest = readJson(path.join(dir, 'manifest.json'))
  const resultsExists = fs.existsSync(path.join(dir, 'results.json'))
  const checks = [
    { name: 'results', ok: resultsExists, detail: resultsExists ? 'results.json 存在' : '缺少 results.json' },
    {
      name: 'attachments',
      ok: Number(manifest.attachments?.missing || 0) === 0 && (manifest.missingAttachments || []).length === 0,
      detail: `声明 ${manifest.attachments?.total || 0}，缺失 ${manifest.attachments?.missing || 0}`
    },
    {
      name: 'accounting',
      ok: Number(manifest.discovered || 0) === Number(manifest.accounted || 0),
      detail: `discovered=${manifest.discovered || 0} accounted=${manifest.accounted || 0}`
    }
  ]
  // 写模式：审批清单是「允许写」的白名单。实际跑到清单外的编号（定位器/RGEX 漏配、
  // 或有人改了 --grep）必须在门禁前拦住，不能等到发布时才发现多写了。
  if (plan.mode === 'write' && resultsExists) {
    const executed = executedCaseIds(path.join(dir, 'results.json'))
    const approved = new Set(plan.writeCases || [])
    const outside = executed.filter((id) => !approved.has(id))
    checks.push({
      name: 'write-scope',
      ok: outside.length === 0,
      detail: outside.length ? `执行了审批清单外的用例：${outside.join('、')}` : `执行 ${executed.length} 条，均在审批清单内`
    })
  }
  const ok = checks.every((c) => c.ok)
  writeJson(path.join(dir, 'evidence.json'), {
    at: new Date().toISOString(),
    ok,
    checks,
    stats: manifest.stats || {},
    attachments: manifest.attachments || {},
    missingAttachments: manifest.missingAttachments || []
  })
  for (const c of checks) console.log(`  ${c.ok ? '✓' : '✗'} ${c.name}：${c.detail}`)
  if (!ok) {
    updateFlow(dir, run, STATES.BLOCKED, { blockedReason: '证据完整性检查未通过' }, 'evidence:blocked')
    fail('EVIDENCE 未通过：证据缺失或统计口径不一致，不能进入门禁。')
  }
  updateFlow(dir, run, null, {}, 'evidence:pass')

  // 结果先落盘，再决定是否继续：日常批次到此结束，发布批次在同一份结果上做门禁。
  // 这样「跑完」与「结果可读」不再隔着一次发布审批。
  const sync = persistResults({
    runId: run.runId,
    version: plan.version,
    binding: plan.caseTable,
    backfill: !opts.booleans.has('--no-table')
  })
  run.resultsSync = sync
  if (sync.results !== 'ok' || (!opts.booleans.has('--no-table') && sync.table !== 'ok')) {
    // 留在 EVIDENCE 而不是 BLOCKED：BLOCKED 是终态，会把「sync 脚本路径/权限」这类
    // 可修问题变成必须整批重跑。停在原地，修好后 resume 会重试回写。
    updateFlow(dir, run, null, { resultsSync: sync, blockedReason: sync.tableDetail || sync.detail }, 'results:failed')
    fail(`结果回写未完成：${sync.tableDetail || sync.detail}。修好后 npm run qa:resume -- ${run.runId}`)
  }
  updateFlow(dir, run, STATES.SYNCED, { resultsSync: sync }, `results:synced${sync.changed ? '(changed)' : ''}`)
  console.log(`\n[results] ${sync.detail}；用例表：${sync.table}（${sync.tableDetail || '-'}）`)
  if (sync.xlsx) console.log(`  用例表：${sync.xlsx}`)

  if ((plan.flow || 'release') === 'release') return gateStage(dir, run, plan, opts)
  console.log('[flow] 日常批次：结果已回写，直接归档；发布验证请用 npm run qa:release。')
  return archive(dir, run, plan, opts)
}

function gateStage(dir, run, plan, opts) {
  if (run.state !== STATES.GATE) updateFlow(dir, run, STATES.GATE, {}, 'gate:start')
  const gatePath = path.join(dir, 'gate.json')
  const gateArgs = [
    path.join(ROOT, 'scripts', 'release-gate.mjs'),
    '--run',
    run.runId,
    '--version',
    plan.version,
    '--scope',
    plan.scope || 'full',
    '--out',
    gatePath
  ]
  const gate = spawnSync(process.execPath, gateArgs, { cwd: ROOT, stdio: 'inherit', windowsHide: true })
  const gateJson = readJson(gatePath)
  run.stages = { ...(run.stages || {}), gate: { status: gate.status, at: new Date().toISOString() } }
  updateFlow(dir, run, null, { stages: run.stages }, `gate:finish exit=${gate.status}`)

  if (!gateJson) {
    updateFlow(dir, run, STATES.BLOCKED, { blockedReason: '门禁未产出 gate.json' }, 'gate:blocked')
    fail('GATE 阶段没有产出 gate.json，无法审批；先查 release-gate 的输出。')
  }

  const evHash = evidenceHash(dir)
  updateFlow(
    dir,
    run,
    STATES.AWAITING_APPROVAL,
    { pendingGate: 'release', evidenceHash: evHash, gateBlocked: Boolean(gateJson.blocked) },
    gateJson.blocked ? 'approval:release（门禁 BLOCK）' : 'approval:release（门禁 PASS）'
  )

  console.log(`\n[flow] 门禁结论：${gateJson.blocked ? 'BLOCK' : 'PASS'}，等待发布结论审批。`)
  if (gateJson.blocked) {
    console.log('  注意：审批 release 表示「接受这份 BLOCK 结论并归档」，不等于批准发布。')
  }
  console.log(`  审批：npm run qa:approve -- ${run.runId} --gate release --role QA-值班 --note "<依据>"`)
  console.log(`  拒绝：npm run qa:reject  -- ${run.runId} --gate release --role QA-值班 --note "<原因>"`)
  console.log(`  摘要：${path.relative(ROOT, path.join(dir, 'review.json'))}（approve 后生成）`)
  return 0
}

/** 审批人只写角色码：--role 优先，--by 保留为兼容别名，缺省用默认角色 */
function approverOf(opts) {
  try {
    return resolveApprover(opts['--role'] || opts['--by'])
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e), 2)
  }
}

function approve(opts) {
  const gate = String(opts['--gate'] || '')
  if (!['write', 'release'].includes(gate)) fail('approve 需要 --gate write|release', 2)
  const runId = String(opts['--run'] || opts.positional[0] || '')
  const { dir, run } = loadFlow(runId)
  const plan = readJson(path.join(dir, 'plan.json'))
  if (!plan) fail(`缺少 plan.json：${runId}`)
  assertPlanIntact(run, plan)
  if (plan.caseTable) process.env.CASE_TABLE = verifyCaseBinding(plan.caseTable)
  const currentPlanHash = planHash(plan)
  const currentEvidenceHash = evidenceHash(dir)
  const check = canApprove(run, gate, { planHash: currentPlanHash, evidenceHash: currentEvidenceHash })
  if (!check.ok) fail(`审批无效：${check.reason}`)

  const by = approverOf(opts)
  const note = String(opts['--note'] || '').trim()
  const record = {
    runId,
    gate,
    decision: 'approved',
    by,
    note,
    at: new Date().toISOString(),
    planHash: currentPlanHash,
    evidenceHash: gate === 'release' ? currentEvidenceHash : ''
  }
  writeJson(path.join(dir, 'approvals', `${gate}.json`), record)
  run.approvals = { ...(run.approvals || {}), [gate]: record }
  updateFlow(dir, run, STATES.RESUMED, { approvals: run.approvals, pendingGate: null }, `approve:${gate} by=${by}`)
  console.log(`\n[flow] ${gate} 审批通过（${by}，${record.at}）`)

  if (gate === 'write') return runStage(dir, run, plan, opts)
  return archive(dir, run, plan, opts)
}

function reject(opts) {
  const gate = String(opts['--gate'] || '')
  if (!['write', 'release'].includes(gate)) fail('reject 需要 --gate write|release', 2)
  const runId = String(opts['--run'] || opts.positional[0] || '')
  const { dir, run } = loadFlow(runId)
  const plan = readJson(path.join(dir, 'plan.json'))
  assertPlanIntact(run, plan)
  if (run.state !== STATES.AWAITING_APPROVAL || run.pendingGate !== gate) {
    fail(`当前不在等待 ${gate} 审批（state=${run.state}, pending=${run.pendingGate || '-'}）`)
  }
  const by = approverOf(opts)
  const note = String(opts['--note'] || '').trim()
  const record = {
    runId,
    gate,
    decision: 'rejected',
    by,
    note,
    at: new Date().toISOString(),
    planHash: run.planHash
  }
  writeJson(path.join(dir, 'approvals', `${gate}.json`), record)
  updateFlow(dir, run, STATES.REJECTED, { rejectReason: note || '人工拒绝', pendingGate: null }, `reject:${gate} by=${by}`)
  console.log(`\n[flow] ${gate} 审批被拒绝，批次停在 REJECTED，未执行后续动作。`)
  if (note) console.log(`  原因：${note}`)
  return 0
}

function resume(opts) {
  const runId = String(opts['--run'] || opts.positional[0] || '')
  const { dir, run } = loadFlow(runId)
  const plan = readJson(path.join(dir, 'plan.json'))
  if (!plan) fail(`缺少 plan.json：${runId}`)
  assertPlanIntact(run, plan)
  if (plan.caseTable) process.env.CASE_TABLE = verifyCaseBinding(plan.caseTable)

  if (run.state === STATES.AWAITING_APPROVAL) {
    fail(`批次在等待 ${run.pendingGate} 审批，先 approve 或 reject。`)
  }
  if ([STATES.ARCHIVED, STATES.REJECTED, STATES.BLOCKED].includes(run.state)) {
    console.log(`[flow] 批次已是终态 ${run.state}，无需恢复。`)
    return 0
  }
  if (run.state === STATES.PLANNED) return preflightStage(dir, run, plan, opts)
  if (run.state === STATES.PREFLIGHT) {
    if (plan.mode === 'write') {
      updateFlow(dir, run, STATES.AWAITING_APPROVAL, { pendingGate: 'write' }, 'approval:write')
      console.log(`[flow] 等待写审批：npm run qa:approve -- ${runId} --gate write --by <姓名>`)
      return 0
    }
    return runStage(dir, run, plan, opts)
  }
  if (run.state === STATES.RUNNING) {
    if (fs.existsSync(path.join(dir, 'manifest.json'))) return evidenceStage(dir, run, plan, opts)
    if (plan.mode === 'write' && !opts.booleans.has('--force-rerun')) {
      updateFlow(dir, run, STATES.BLOCKED, { blockedReason: '写批次中断，需人工核对数据后 --force-rerun' }, 'run:interrupted')
      fail('写批次在 RUNNING 中断，可能已产生数据。核对后加 --force-rerun 重跑，或人工清理。')
    }
    return runStage(dir, run, plan, opts)
  }
  if (run.state === STATES.EVIDENCE) return evidenceStage(dir, run, plan, opts)
  if (run.state === STATES.SYNCED) {
    if ((plan.flow || 'release') === 'release') return gateStage(dir, run, plan, opts)
    return archive(dir, run, plan, opts)
  }
  if (run.state === STATES.GATE) return gateStage(dir, run, plan, opts)
  if (run.state === STATES.RESUMED) {
    if (run.approvals?.write && !run.stages?.run) return runStage(dir, run, plan, opts)
    if (run.stages?.run && !run.stages?.gate) return gateStage(dir, run, plan, opts)
    if (run.approvals?.release) return archive(dir, run, plan, opts)
    fail('RESUMED 状态缺少下一步所需记录，请检查 run.json。')
  }
  fail(`未知状态：${run.state}`)
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function writeReview(dir, run, plan, opts) {
  const manifest = readJson(path.join(dir, 'manifest.json')) || {}
  const gate = readJson(path.join(dir, 'gate.json')) || {}
  const preflight = readJson(path.join(dir, 'preflight.json')) || {}
  const evidence = readJson(path.join(dir, 'evidence.json')) || {}
  const release = run.approvals?.release || null
  const flow = plan.flow || 'release'
  const scope = plan.scope || gate.scope || 'full'
  const decision = release
    ? gate.blocked
      ? 'BLOCK_ACKNOWLEDGED'
      : scope === 'targeted'
        ? 'TARGETED_PASS_ACKNOWLEDGED'
        : 'PASS_APPROVED'
    : flow === 'quick' && run.resultsSync?.results === 'ok'
      ? 'RESULT_RECORDED'
      : 'UNAPPROVED'
  const review = {
    flowVersion: FLOW_VERSION,
    runId: run.runId,
    state: run.state,
    decision,
    archiveBasis: flow,
    plan,
    preflight,
    evidence,
    gate,
    approvals: run.approvals || {},
    resultsSync: run.resultsSync || null,
    stats: manifest.stats || {},
    artifacts: {
      html: path.join('html', 'index.html').split(path.sep).join('/'),
      results: 'results.json',
      manifest: 'manifest.json',
      gate: 'gate.json',
      evidence: 'evidence.json',
      staticLog: 'preflight-static.log'
    },
    archivedAt: new Date().toISOString()
  }
  writeJson(path.join(dir, 'review.json'), review)

  const blocks = (gate.blocks || []).map((b) => `<li>${esc(b)}</li>`).join('') || '<li>无阻断项</li>'
  const approvalRows = Object.values(run.approvals || {})
    .map((a) => `<tr><td>${esc(a.gate)}</td><td>${esc(a.decision)}</td><td>${esc(a.by)}</td><td>${esc(a.at)}</td><td>${esc(a.note)}</td></tr>`)
    .join('')
  const writes = (plan.writeCases || []).map((id) => `<li>${esc(id)}</li>`).join('') || '<li>无（只读批次）</li>'
  const checks = (preflight.checks || [])
    .map((c) => `<tr><td>${esc(c.name)}</td><td>${c.ok ? '通过' : '未通过'}</td><td>${esc(c.detail)}</td></tr>`)
    .join('')
  const planWarnings = (plan.warnings || []).map((w) => `<li>${esc(w)}</li>`).join('') || '<li>无</li>'

  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>批次 ${esc(run.runId)} · 审核摘要</title>
<style>
body{font:14px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;margin:32px;color:#1f2328;max-width:980px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 8px;border-bottom:1px solid #e5e7eb;padding-bottom:4px}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#f6f8fa}.bad{color:#b42318;font-weight:600}.ok{color:#067647;font-weight:600}.muted{color:#6b7280}
</style></head><body>
<h1>批次 ${esc(run.runId)} · 审核摘要</h1>
<div class="muted">状态 ${esc(run.state)}｜版本 ${esc(plan.version)}｜环境 ${esc(plan.env)}（${esc(plan.envSource)}）｜流程 ${esc(flow)}｜模式 ${esc(plan.mode)}｜范围 ${esc(scope)}</div>
<p>结论：<span class="${gate.blocked ? 'bad' : 'ok'}">${gate.blocked ? '门禁 BLOCK' : '门禁 PASS'}</span>
　审批：<span class="${release ? 'ok' : flow === 'quick' ? 'ok' : 'bad'}">${release ? `已审批（${esc(release.by)}，${esc(release.at)}）` : flow === 'quick' ? '不适用（日常批次）' : '未审批'}</span>
　决策：<b>${esc(decision)}</b></p>
<h2>结果回写</h2>
<table><tr><th>结果文件</th><td>${run.resultsSync?.results === 'ok' ? '已写入' : '未写入'}</td><th>用例表</th><td>${esc(run.resultsSync?.table || '未回填')}</td></tr>
<tr><th>说明</th><td colspan="3">${esc(run.resultsSync?.detail || '无')}${run.resultsSync?.tableDetail ? `；${esc(run.resultsSync.tableDetail)}` : ''}</td></tr></table>
<h2>计划</h2>
<table><tr><th>版本</th><td>${esc(plan.version)}</td><th>环境</th><td>${esc(plan.env)}（${esc(plan.envSource)}${plan.envFallback ? '，回退 BASE_URL' : ''}）</td></tr>
<tr><th>范围</th><td>${esc(plan.grep || '全量')}${plan.grepInvert ? `，排除 ${esc(plan.grepInvert)}` : ''}</td><th>scope / workers</th><td>${esc(scope)} / ${esc(plan.workers)}</td></tr></table>
<h2>写用例（本次批准执行的写操作）</h2><ul>${writes}</ul>
<h2>计划提醒</h2><ul>${planWarnings}</ul>
<h2>前置检查</h2><table><tr><th>检查</th><th>结果</th><th>说明</th></tr>${checks}</table>
<h2>门禁阻断项</h2><ul>${blocks}</ul>
<h2>审批记录</h2><table><tr><th>门</th><th>决定</th><th>审批人</th><th>时间</th><th>备注</th></tr>${approvalRows || '<tr><td colspan="5">无</td></tr>'}</table>
<h2>产物</h2><ul>
<li><a href="html/index.html">Playwright HTML 报告</a></li>
<li><a href="results.json">results.json</a></li>
<li><a href="manifest.json">manifest.json</a></li>
<li><a href="gate.json">gate.json</a></li>
<li><a href="evidence.json">evidence.json</a></li>
<li><a href="preflight-static.log">preflight-static.log</a></li>
</ul>
</body></html>`
  fs.writeFileSync(path.join(dir, 'review.html'), html, 'utf8')
  return review
}

function archive(dir, run, plan, opts) {
  const flow = plan.flow || 'release'
  if (flow === 'release' && !run.approvals?.release) fail('发布批次 ARCHIVED 前必须有 release 审批记录。')
  if (flow === 'quick' && (run.resultsSync?.results !== 'ok' || (!opts.booleans.has('--no-table') && run.resultsSync?.table !== 'ok'))) {
    fail('日常批次归档前必须有成功的结果回写记录：先 npm run qa:resume -- <批次号>，或检查 resultsSync。')
  }

  console.log('\n[archive] 生成审核摘要并归档...')
  let registrySync = run.resultsSync?.results === 'ok' ? 'ok' : 'skipped'
  let resultsSync = run.resultsSync || null

  // 兼容历史批次：停在 RESUMED 且从未回写过结果时，这里补一次；
  // 新链路在 EVIDENCE 之后已经写过，不会重复改动文件。
  if (registrySync !== 'ok' && !opts.booleans.has('--no-registry') && fs.existsSync(path.join(dir, 'results.json'))) {
    const sync = persistResults({
      runId: run.runId,
      version: plan.version,
      binding: plan.caseTable,
      backfill: !opts.booleans.has('--no-table')
    })
    resultsSync = sync
    registrySync = sync.results === 'ok' ? 'ok' : 'failed'
    if (registrySync !== 'ok') fail('[archive] 结果回写失败，保留当前状态供重试。')
  }

  if (!opts.booleans.has('--no-table') && resultsSync?.table !== 'ok') fail('[archive] 原表回写未完成，不能归档。')

  updateFlow(
    dir,
    run,
    STATES.ARCHIVED,
    { archivedAt: new Date().toISOString(), registrySync, resultsSync, archiveBasis: flow },
    'archive'
  )
  const review = writeReview(dir, run, plan, opts)
  review.registrySync = registrySync
  review.resultsSync = resultsSync
  writeJson(path.join(dir, 'review.json'), review)
  console.log(`[flow] 已归档：${path.relative(ROOT, path.join(dir, 'review.html'))}`)
  console.log(`  摘要：${path.relative(ROOT, path.join(dir, 'review.json'))}`)
  console.log(`  依据：${flow === 'release' ? 'release 审批' : '日常批次（结果已回写）'}`)
  if (registrySync === 'failed') console.log('  ! 结果回写未成功，需人工处理')
  return 0
}

function status(opts) {
  const runId = String(opts['--run'] || opts.positional[0] || '')
  const { dir, run } = loadFlow(runId)
  const plan = readJson(path.join(dir, 'plan.json')) || {}
  const gate = readJson(path.join(dir, 'gate.json')) || {}
  console.log(`\n批次 ${runId}`)
  console.log(`  状态：${run.state}${run.pendingGate ? `（等待 ${run.pendingGate} 审批）` : ''}`)
  console.log(`  计划：${plan.version || '-'} / 环境 ${plan.env || '-'} / ${plan.mode || '-'} / ${plan.scope || 'full'} / ${plan.grep || '全量'}`)
  console.log(`  流程：${plan.flow === 'release' ? '发布验证（门禁 + release 审批）' : plan.flow === 'quick' ? '日常（回写后归档）' : '未标记（按旧发布链路处理）'}`)
  if (run.resultsSync) {
    console.log(`  结果回写：${run.resultsSync.results} / 用例表 ${run.resultsSync.table}（${run.resultsSync.at}）`)
    if (run.resultsSync.tableDetail) console.log(`  用例表说明：${run.resultsSync.tableDetail}`)
  }
  for (const w of plan.warnings || []) console.log(`  提醒：${w}`)
  if (gate.stats) console.log(`  门禁：${gate.blocked ? 'BLOCK' : 'PASS'}（${gate.blocks?.length || 0} 条阻断）`)
  for (const [gateName, record] of Object.entries(run.approvals || {})) {
    console.log(`  审批 ${gateName}：${record.decision} by ${record.by} at ${record.at}`)
  }
  console.log(`  目录：${path.relative(ROOT, dir)}`)
  return 0
}

function list() {
  if (!fs.existsSync(RUNS_DIR)) {
    console.log('还没有任何批次。')
    return 0
  }
  const rows = fs
    .readdirSync(RUNS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => readJson(path.join(RUNS_DIR, d.name, 'run.json')))
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  for (const r of rows) {
    console.log(`${r.runId}  ${r.state.padEnd(18)} ${r.pendingGate ? `等待:${r.pendingGate}` : ''}`)
  }
  return 0
}

function main() {
  const argv = process.argv.slice(2)
  const opts = parseArgs(argv)
  if (opts.booleans.has('--help') || opts.booleans.has('-h') || !argv.length) {
    console.log('用法：qa-run <start|plan|approve|reject|resume|status|list> [options]')
    console.log('  plan    "一句话" [--version <v>] [--grep <re>] [--mode read|write] [--scope full|targeted]  # 只生成 plan.json，不执行')
    console.log('  start   [--text "一句话" | --version <v>] [--env 180|181|default] [--grep <re>] [--mode read|write] [--scope full|targeted] [--workers N] [--profile local|ci|debug] [--release] [--no-table] [--plan-only]')
    console.log('          --release：跑完继续门禁与 release 审批（发布验证）；缺省为日常批次，回写结果后直接归档')
    console.log('  approve <RUN_ID> --gate write|release [--role QA-值班] [--note <text>]')
    console.log('  reject  <RUN_ID> --gate write|release [--role QA-值班] [--note <text>]')
    console.log('  resume  <RUN_ID> [--force-rerun] [--no-registry] [--no-table]')
    console.log('  status  <RUN_ID>')
    console.log('  list')
    return 0
  }
  const known = ['start', 'plan', 'approve', 'reject', 'resume', 'status', 'list']
  const command = known.includes(opts.positional[0]) ? opts.positional.shift() : 'start'
  if (command === 'plan') {
    opts.booleans.add('--plan-only')
    return start(opts)
  }
  if (command === 'start') return start(opts)
  if (command === 'approve') return approve(opts)
  if (command === 'reject') return reject(opts)
  if (command === 'resume') return resume(opts)
  if (command === 'status') return status(opts)
  return list()
}

process.exit(main())
