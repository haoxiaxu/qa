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
import { resolvePython } from './lib/python.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--contract') out.contract = true
    else if (argv[i] === '--full') out.full = true
    else if (argv[i] === '--advisory') out.advisory = true
    // --release：发布前自检，把默认只提示的执行覆盖率升级成阻断项
    else if (argv[i] === '--release') out.release = true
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
 * 用例表文件级校验：表是唯一事实源，这里只确认「运行时能完整读进来 + 覆盖页无缺口」。
 * 不再和种子清单比条数（那是自证，且会挡住 AI 合并进来的新行）。
 * 仓库里还没导出过表格时（首次 clone、只跑契约）不算失败。
 */
function caseTableStep() {
  return {
    name: 'case-table',
    run: () => {
      const docs = path.join(ROOT, 'docs')
      // 只认运行时用例表（测试用例表-<版本号>-*.xlsx）。三页面人工评审表等交付物
      // 列结构不同，混进来会被 check_xlsx 判成「缺少断言定义」，把自检链挡死。
      const tables = fs.existsSync(docs)
        ? fs.readdirSync(docs).filter((f) => /^测试用例表-\d+\.\d+(?:\.\d+)?-.+\.xlsx$/.test(f))
        : []
      if (!tables.length) {
        console.error('  ! docs/ 下没有运行时用例表（测试用例表-<版本>-*.xlsx），跳过（python scripts/case-table/build_xlsx.py 可生成）')
        return 3
      }
      const python = resolvePython()
      if (!python) {
        console.error('  ! 找不到带 openpyxl 的 Python（设置 PYTHON_BIN 或 pip install openpyxl），跳过用例表校验')
        return 3
      }
      // 仓库里可能同时存在多份用例表（例如 1.8 三页面人工表）。不传 --file 时脚本只认
      // 测试用例表-<默认版本>-*.xlsx，找不到就直接失败；这里把实际发现的最新一份传进去。
      const target = tables.sort().at(-1)
      return cmdStep('case-table', python.cmd, [...python.pre, 'scripts/case-table/check_xlsx.py', '--file', path.join(docs, target)]).run()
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
    // 清单本身：模块注册表、编号规则、需求引用、豁免登记是否自洽
    { name: 'catalog', ...nodeStep('catalog', 'scripts/check-catalog.mjs') },
    // 编号稳定性：侧车映射与清单标题必须对齐，否则新标题会被分到新号、历史结果对不上
    { name: 'ids', ...nodeStep('ids', 'scripts/case-ids.mjs', ['--check']) },
    // 清单 ⇄ spec 一一对应：gen 不再覆盖已实现文件，必须有人检查「清单加了、spec 没加」
    { name: 'spec-sync', ...nodeStep('spec-sync', 'scripts/check-spec-sync.mjs') },
    { name: 'ledger', ...nodeStep('ledger', 'scripts/validate-ledger.mjs') },
    // 结果文件的 result 只允许由 sync-registry 回填，手工写入的中文状态会让
    // 结果与批次漂移（M-02）。这里做「取值域 + 幽灵编号」这一件事，不涉及内容判断。
    { name: 'result-domain', ...nodeStep('result-domain', 'scripts/sync-registry.mjs', ['--check']) },
    // 执行覆盖率：前 10 步全绿也无法说明「用例真的跑过、跑过的是绿的」——
    // 168 条全 fixme 一样能过静态检查。这里只卡已实现用例（未跑 / PASS 率 / 新红未登账），
    // 挂起率只打印不设限：需求缺口是否阻塞发布是产品裁决，不由脚本代判。
    //
    // 默认 advisory、只有 --release 才阻断：PASS 率是**发布裁决**用的，
    // 不是每次本地自检的红线。已实现样本目前只有 12 条，一条缺陷就摆动 8 个百分点，
    // 把它做成每次都拦，会让其余 13 步永远跑不到，反而掩盖静态问题。
    // 发布前用 `npm run qa:check -- --release` 才把它当门。
    {
      name: 'coverage',
      advisory: !args.release,
      ...nodeStep('coverage', 'scripts/check-execution-coverage.mjs')
    },
    { name: 'traceability', ...nodeStep('traceability', 'scripts/check-traceability.mjs') },
    // 用例入口：spec 直连 @playwright/test 会静默丢失失败自动取证（99-failure.*）。
    // 这条护栏此前只写在 src/fixtures/api.ts 的注释里，没有任何检查真正执行它，
    // 导致 7 个 spec（占 58/174 条用例）长期无结构化证据。
    { name: 'spec-entry', ...nodeStep('spec-entry', 'scripts/check-spec-entry.mjs') },
    // 断言解释器：清单里的 assert ⇄ config/oracles.mjs ⇄ src/capabilities/oracles 三方对齐，
    // 并且解释器里不得出现 DOM 选择器。这条替代了「靠 review 记住 switch 有没有漏分支」，
    // 直接对应评审里「按用例编号硬编码 / 页面接口混乱 / 未用 POM」三类问题。
    { name: 'oracle', ...nodeStep('oracle', 'scripts/check-oracle.mjs') },
    // 断言自检：谓词闭包、ref/动作闭包、每个解释器至少 2 处独立断言。
    // check-oracle 只证明「注册了、文件在」，证明不了「断言真的会失败」。
    { name: 'oracle-selftest', ...nodeStep('oracle-selftest', 'scripts/oracle-selftest.mjs') },
    // 依赖方向：config/pages/capabilities/fixtures/scripts 之间的 import 方向，
    // 防止「AI 生产段反向依赖页面实现」这类分层漂移悄悄发生。
    { name: 'layers', ...nodeStep('layers', 'scripts/check-layers.mjs') },
    // 断言强度：must*/should*/sanity* 分层、不给裸 expect 放行；数据耦合：不写死 ID/时间/环境值。
    // 这两条以前写好却没接进任何链路，等于不存在——护栏不执行就等于没有。
    { name: 'assertion', ...nodeStep('assertion', 'scripts/check-assertion-strength.mjs') },
    // 标题承诺 ⇄ 断言类型：advisory 起步，先把「标题说跳转、只断言弹窗」这类错位暴露出来，
    // 待存量清零后再决定是否升为阻断。豁免写 `// @scope-ok: 原因`。
    {
      name: 'assertion-scope',
      advisory: true,
      ...nodeStep('assertion-scope', 'scripts/check-assertion-scope.mjs')
    },
    { name: 'data-coupling', ...nodeStep('data-coupling', 'scripts/check-data-coupling.mjs') },
    // 用例表是交付物，但它由登记表生成。不把这一步串进来，新增用例后就有「登记表有、表格没有」的窗口。
    caseTableStep(),
    { name: 'gate-unit', ...nodeStep('gate-unit', 'scripts/gate-unit.mjs') },
    { name: 'evidence-unit', ...nodeStep('evidence-unit', 'scripts/evidence-unit.mjs') },
    // 端到端链路的状态机/审批哈希是纯函数，单独单测，避免流程改造把「审批绑错计划」这类问题带进发布
    { name: 'flow-unit', ...nodeStep('flow-unit', 'scripts/flow-unit.mjs') },
    // 官方 Planner/Generator/Healer 虽已降级为可选工具，它们的契约（不越过生产链路、
    // 不改产品代码）仍要有一条自动检查；以前它只在 npm run check:agents 里，没人记得跑。
    { name: 'agents', ...nodeStep('agents', 'scripts/tests/agents.test.mjs') },
    // AI 生产链路的可信度校验：规则的依据/状态必须显式、图片未解析不能确认、
    // 排除项必须人工签署、场景↔用例↔断言必须闭环、缺口不能计成 PASS。
    { name: 'ai-quality', ...nodeStep('ai-quality', 'scripts/tests/ai-quality.test.mjs') },
    // 多模态证据层：能力探测、证据校验（防凭空补全）、图片依赖收紧、审批哈希、九项指标公式。
    // 全部用夹具，不需要视觉模型密钥，因此可以进静态 CI。
    { name: 'multimodal', ...nodeStep('multimodal', 'scripts/tests/evidence.test.mjs') },
    // 评测体系自测：Golden Dataset 完整性 + 每条硬阻断的反例。
    // 它不读模型、不连环境，几秒内结束；质量回归门禁（qa:eval）本身在 CI 里单列。
    { name: 'eval', ...nodeStep('eval', 'eval/tests/evaluation.test.mjs') },
    { name: 'case-contract', ...nodeStep('case-contract', 'scripts/run-contract-tests.mjs') },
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
    // 退出码 3 = 本步输入缺失、无法判定。跳过既不算通过也不算失败：
    // 以前把它压成 0 会让「需求索引缺失」看起来全绿，压成 1 又会把后续 13 步全挡死。
    const skipped = code === 3
    const ok = code === 0
    results.push({ name: step.name, ok, skipped, code, ms, advisory })
    process.stdout.write(`  ${skipped ? '— 跳过（输入缺失，不计通过）' : ok ? '✓ 通过' : advisory ? '! 提示（不阻断）' : '✗ 失败'}  ${ms}ms\n`)
    if (!ok && !skipped && !advisory) {
      console.error(`\n✗ qa:check 在第 ${step.name} 步中止，后续步骤未执行`)
      return 1
    }
  }

  const hard = results.filter((r) => !r.advisory && !r.ok && !r.skipped)
  const skippedCount = results.filter((r) => r.skipped).length
  console.log(`\nqa:check 完成：${results.filter((r) => r.ok).length}/${results.length} 通过`
    + `${skippedCount ? `，${skippedCount} 步跳过（不计通过）` : ''}，耗时 ${Date.now() - t0}ms`)
  return hard.length ? 1 : 0
}

process.exit(main())
