/**
 * qa:check —— 「测试核心」的静态质量链，全部在几秒内结束、不依赖被测环境、不跑用例。
 *
 * 这里只放测试核心自己必须成立的契约：台账、登记表、追溯、spec 入口、用例表、门禁/证据/流程单测、类型。
 * 可维护性体检（维护成本、分层漂移等）属于治理层，默认不进核心链；用 --full / --advisory 单独看。
 *
 * 用法（三种模式，互斥）：
 *   node scripts/qa-check.mjs              # 默认 contract：只跑测试核心契约
 *   node scripts/qa-check.mjs --contract   # 同上，显式写法
 *   node scripts/qa-check.mjs --full       # contract + maintainability（可维护性只提示，不阻断）
 *   node scripts/qa-check.mjs --advisory   # 只跑 maintainability，输出体检结果
 *   node scripts/qa-check.mjs --only ledger,traceability
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--contract') out.contract = true
    else if (argv[i] === '--full') out.full = true
    else if (argv[i] === '--advisory') out.advisory = true
    else if (argv[i] === '--only') out.only = argv[++i].split(',').map((s) => s.trim())
    else if (argv[i].startsWith('--only=')) out.only = argv[i].slice(7).split(',').map((s) => s.trim())
  }
  const modes = ['contract', 'full', 'advisory'].filter((k) => out[k])
  if (modes.length > 1) throw new Error(`--contract / --full / --advisory 只能选一个，收到：${modes.join(' / ')}`)
  return out
}

/** 走 node 直接跑脚本，避免依赖 shell 与 npm run 的额外开销 */
function nodeStep(name, relScript, args = []) {
  return {
    name,
    run: () => {
      const r = spawnSync(process.execPath, [path.join(ROOT, relScript), ...args], {
        cwd: ROOT,
        stdio: 'inherit',
        windowsHide: true
      })
      // status 为 null 表示子进程没跑起来（被沙箱/安全策略拒绝、可执行文件缺失等）。
      // 直接 `?? 1` 会把它压成一个普通「失败步」，看不出是环境问题还是脚本真的红了。
      if (r.status === null) {
        throw new Error(`无法启动 ${relScript}（${r.error?.code || 'UNKNOWN'}）——属于运行环境限制，不是该步检查未通过`)
      }
      return r.status
    }
  }
}

function tscStep() {
  return {
    name: 'typecheck',
    run: () => {
      const candidates = [
        'node_modules/typescript/bin/tsc',
        'node_modules/typescript/lib/tsc.js'
      ]
      const tsc = candidates.map((p) => path.join(ROOT, p)).find((p) => fs.existsSync(p))
      if (!tsc) {
        console.error('  ! 未安装 typescript，跳过类型检查（npm i -D typescript 后可启用）')
        return 0
      }
      const r = spawnSync(process.execPath, [tsc, '--noEmit', '-p', 'tsconfig.json'], {
        cwd: ROOT,
        stdio: 'inherit',
        windowsHide: true
      })
      if (r.status === null) {
        throw new Error(`无法启动 tsc（${r.error?.code || 'UNKNOWN'}）——属于运行环境限制，不是类型检查未通过`)
      }
      return r.status
    }
  }
}

/**
 * 走外部命令（python 等）跑一步检查。UTF-8 环境变量显式传下去，
 * 否则 Windows 默认 GBK 会让中文输出乱码、Python 3.7+ 读写文件也可能出错。
 */
function cmdStep(name, cmd, args = []) {
  return {
    name,
    run: () => {
      const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
      const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', windowsHide: true, env })
      if (r.error?.code === 'ENOENT') {
        console.error(`  ! 未找到 ${cmd}，跳过该步（用例表导出需要 Python 3 + openpyxl）`)
        return 0
      }
      if (r.status === null) {
        throw new Error(`无法启动 ${cmd}（${r.error?.code || 'UNKNOWN'}）——属于运行环境限制，不是该步检查未通过`)
      }
      return r.status
    }
  }
}

/**
 * 用例表一致性：docs/测试用例表-<版本>-*.xlsx 必须与 docs/case-registry.json 逐条对齐。
 * 新增用例后忘了重新导出表格，这条会红——这正是它存在的理由。
 * 仓库里还没导出过表格时（首次 clone、只跑契约）不算失败。
 */
function caseTableStep() {
  return {
    name: 'case-table',
    run: () => {
      const docs = path.join(ROOT, 'docs')
      const tables = fs.existsSync(docs) ? fs.readdirSync(docs).filter((f) => /^测试用例表-.+\.xlsx$/.test(f)) : []
      if (!tables.length) {
        console.error('  ! docs/ 下没有用例表，跳过（python scripts/case-table/build_xlsx.py 可生成）')
        return 0
      }
      const python = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3')
      return cmdStep('case-table', python, ['scripts/case-table/check_xlsx.py']).run()
    }
  }
}

function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (e) {
    console.error(`qa:check 参数错误：${e.message}`)
    return 2
  }

  const maintainability = {
    name: 'maintainability',
    advisory: true,
    ...nodeStep('maintainability', 'scripts/audit-maintainability.mjs', ['--json'])
  }

  const contractSteps = [
    { name: 'ledger', ...nodeStep('ledger', 'scripts/validate-ledger.mjs') },
    // 登记表的 result/execution 只允许由 sync-registry 回填，手工写入的中文状态会让
    // 登记表与批次结果漂移（M-02）。这里做「取值域」这一件事，不涉及内容判断。
    { name: 'registry-domain', ...nodeStep('registry-domain', 'scripts/sync-registry.mjs', ['--check']) },
    { name: 'traceability', ...nodeStep('traceability', 'scripts/check-traceability.mjs') },
    // 用例入口：spec 直连 @playwright/test 会静默丢失失败自动取证（99-failure.*）。
    // 这条护栏此前只写在 src/fixtures/api.ts 的注释里，没有任何检查真正执行它，
    // 导致 7 个 spec（占 58/174 条用例）长期无结构化证据。
    { name: 'spec-entry', ...nodeStep('spec-entry', 'scripts/check-spec-entry.mjs') },
    // 用例表是交付物，但它由登记表生成。不把这一步串进来，新增用例后就有「登记表有、表格没有」的窗口。
    caseTableStep(),
    { name: 'gate-unit', ...nodeStep('gate-unit', 'scripts/gate-unit.mjs') },
    { name: 'evidence-unit', ...nodeStep('evidence-unit', 'scripts/evidence-unit.mjs') },
    // 端到端链路的状态机/审批哈希是纯函数，单独单测，避免流程改造把「审批绑错计划」这类问题带进发布
    { name: 'flow-unit', ...nodeStep('flow-unit', 'scripts/flow-unit.mjs') },
    tscStep()
  ]

  const allSteps = [...contractSteps, maintainability]
  const selected = args.only
    ? allSteps.filter((s) => args.only.includes(s.name))
    : args.advisory
      ? [maintainability]
      : args.full
        ? allSteps
        : contractSteps
  const mode = args.only ? 'only' : args.advisory ? 'advisory' : args.full ? 'full' : 'contract'
  const results = []
  const t0 = Date.now()

  console.log(`qa:check —— 静态质量链（${mode}，${selected.length} 步）`)
  if (!selected.length) {
    console.error('qa:check 没有匹配到任何步骤：请检查 --only 的名称')
    return 2
  }
  for (const step of selected) {
    const label = step.name.padEnd(16)
    process.stdout.write(`\n▶ ${label}`)
    const started = Date.now()
    let code = 1
    try {
      code = step.run()
    } catch (e) {
      console.error(`  ✗ 异常：${e.message}`)
      code = 1
    }
    const ms = Date.now() - started
    const advisory = Boolean(step.advisory)
    const ok = code === 0
    results.push({ name: step.name, ok, code, ms, advisory })
    process.stdout.write(`  ${ok ? '✓ 通过' : advisory ? '! 提示（不阻断）' : '✗ 失败'}  ${ms}ms\n`)
    if (!ok && !advisory) {
      console.error(`\n✗ qa:check 在第 ${step.name} 步中止，后续步骤未执行`)
      return 1
    }
  }

  const hard = results.filter((r) => !r.advisory && !r.ok)
  console.log(`\nqa:check 完成：${results.filter((r) => r.ok).length}/${results.length} 通过，耗时 ${Date.now() - t0}ms`)
  return hard.length ? 1 : 0
}

process.exit(main())
