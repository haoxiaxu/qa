/**
 * 门禁自检（离线、不依赖被测环境）。
 *
 * 为什么需要：发布门禁本身是「质量的质量」。历史上它放行过两次真实事故——
 *   1) 21 条无关用例（ZZ-01..21）全部通过、数量凑够即 PASS，真正的必测用例一条没跑；
 *   2) results.errors 非空（全局 setup 失败）时仍按「全绿」放行。
 * 2026-12-01 评审又抓到四个反例：已知失败被网络超时冒名、附件不存在但 manifest 记缺失 0、
 * manifest 标了别的版本、定位器故障靠 locator-drift 跳过。这里把十种情形全部固化。
 *
 * 每个场景构造一份 results.json + manifest.json，调用真实的 release-gate.mjs，
 * 只断言退出码与关键文案，不复制门禁的判断逻辑（避免自测与实现一起错）。
 *
 * 运行：node scripts/selftest-gate.mjs
 * 退出：0 = 全部场景符合预期；1 = 有场景不符合预期（或门禁脚本本身不可用）
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
/**
 * 自测默认跟随「当前在用版本」。1.8.0 的三件套已归档到 archive/1.8.0-old，
 * 硬编码 1.8.0 会让自测因为读不到台账直接崩，而不是去验证门禁逻辑。
 * 需要核旧版时：SELFTEST_VERSION=1.8.0，并先把台账放回 docs/。
 */
const VERSION = process.env.SELFTEST_VERSION || '1.8.0-r'
/** 阻断类反例要借 1.8.1 台账里的 locator-drift 条目 */
const SECOND_VERSION = process.env.SELFTEST_VERSION_2 || '1.8.1'

/** 从 spec 推导必测集合，避免在这里再抄一份编号清单 */
async function requiredIds(version = VERSION) {
  const { requiredSet } = await import('./lib/required-set.mjs')
  const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'))
  const kf = read(`docs/known-failures-${version}.json`)
  const ks = read(`docs/known-skips-${version}.json`)
  const set = requiredSet(ROOT, version, kf, ks)
  if (set.problems.length) {
    throw new Error(`必测集合本身配置有误，自检无法进行：${set.problems.join('；')}`)
  }
  return { ids: [...set.ids], tag: set.tag, kf, ks }
}

/**
 * 构造一份批次产物。
 * entries: [{ id, outcome: 'pass' | 'fail' | 'skip' | 'expected-fail', message? }]
 *   fail          → spec.ok=false（意外失败，stats.unexpected 计 1）
 *   expected-fail → spec.ok=true 且末次 failed（test.fail 预期失败，stats.expected 计 1）
 */
function writeRun(dir, runId, entries, opts = {}) {
  const {
    errors = [],
    omitBaseUrl = false,
    version = VERSION,
    attachments,
    statsOverride
  } = opts
  const runDir = path.join(dir, runId)
  fs.mkdirSync(runDir, { recursive: true })

  const specs = entries.map((e) => {
    const outcome = e.outcome || 'pass'
    const title = `${e.id} 自检占位用例 @P0`
    const ok = outcome === 'pass' || outcome === 'skip' || outcome === 'expected-fail'
    const status = outcome === 'skip' ? 'skipped' : outcome === 'pass' ? 'passed' : 'failed'
    const result = { status }
    if (outcome === 'fail' || outcome === 'expected-fail') {
      result.error = { message: e.message || 'Error: 自检断言失败' }
    }
    return { title, file: 'selftest.spec.ts', ok, tests: [{ title, status, results: [result] }] }
  })

  const passed = entries.filter((e) => (e.outcome || 'pass') === 'pass').length
  const expectedFails = entries.filter((e) => e.outcome === 'expected-fail').length
  const unexpected = entries.filter((e) => e.outcome === 'fail').length
  const skipped = entries.filter((e) => e.outcome === 'skip').length
  const n = specs.length
  const stats = statsOverride || {
    expected: passed + expectedFails,
    unexpected,
    skipped,
    flaky: 0
  }

  fs.writeFileSync(
    path.join(runDir, 'results.json'),
    JSON.stringify({ suites: [{ title: 'root', specs }], errors }),
    'utf8'
  )
  const manifest = {
    runId,
    version,
    accounted: n,
    stats,
    attachments: attachments || { total: 0, missing: 0, paths: [] }
  }
  if (!omitBaseUrl) manifest.baseUrl = 'http://selftest.invalid'
  fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest), 'utf8')
  return path.join(runDir, 'results.json')
}

function runGate(resultsPath, gateArgs = []) {
  const r = spawnSync(
    process.execPath,
    ['scripts/release-gate.mjs', ...gateArgs, '--results', resultsPath],
    { cwd: ROOT, encoding: 'utf8' }
  )
  // spawn 本身失败时 r.status 为 null 且 r.stdout 为 undefined。若不显式区分，
  // 会退化成「退出码 1 + 空输出」——恰好和「门禁正确拦截」长得一样：
  // 期望拦截的场景全部假 PASS，期望放行的场景才报 FAIL，看起来像逻辑坏了。
  // 因此把「没跑起来」和「跑了但结论不符」分开报。
  if (r.error || r.status === null) {
    const code = r.error?.code || 'UNKNOWN'
    return {
      code: -1,
      out: '',
      spawnError:
        `无法启动门禁子进程（${code}）。这通常是运行环境限制，不是门禁逻辑失败：` +
        'spawnSync 使用管道捕获输出时被沙箱/安全策略拒绝（EPERM）。' +
        '请在普通终端或 CI 中执行本自检；若必须受限运行，可先用 `npx playwright ...` 之外的静态单测（gate-unit）验证判定口径。'
    }
  }
  // warn/fail 一个走 stderr 一个走 stdout，自测必须两者都看，否则「豁免已生效」的提示会丢
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-selftest-'))
const rows = []
let failed = 0

try {
  const { ids: required, tag, kf } = await requiredIds()
  const { ids: required2 } = await requiredIds(SECOND_VERSION)

  const allPass = (ids) => ids.map((id) => ({ id, outcome: 'pass' }))
  /** 借一个已登记的预期失败做「冒名顶替」反例 */
  const knownDefectId = (kf.knownDefects || [])[0]?.id

  /** @type {{name: string, entries: any[], expect: number, mustMatch?: RegExp, opts?: any, gateArgs?: string[], version?: string}[]} */
  const scenarios = [
    {
      name: '全部必测用例执行且通过 → 放行',
      entries: allPass(required),
      expect: 0
    },
    {
      name: '仅无关用例凑数（ZZ-01..21）→ 拦截',
      entries: Array.from({ length: required.length + 1 }, (_, i) => ({
        id: `ZZ-${String(i + 1).padStart(2, '0')}`,
        outcome: 'pass'
      })),
      expect: 1,
      mustMatch: /必测用例未执行|必测集合之外/
    },
    {
      name: '缺 1 条必测用例 → 拦截并点名该编号',
      entries: allPass(required.slice(1)),
      expect: 1,
      mustMatch: new RegExp(required[0].replace(/[-]/g, '\\-'))
    },
    {
      name: '混入集合外编号（套件选错）→ 拦截并点名',
      entries: [...allPass(required), { id: 'ZZ-99', outcome: 'pass' }],
      expect: 1,
      mustMatch: /ZZ-99/
    },
    {
      name: 'results.errors 非空（全局 setup 失败）→ 拦截',
      entries: allPass(required),
      errors: [{ message: 'global setup failed' }],
      expect: 1,
      mustMatch: /errors|全局|setup/i
    },
    {
      name: 'manifest 缺少 baseUrl（证据不完整）→ 拦截',
      entries: allPass(required),
      expect: 1,
      opts: { omitBaseUrl: true },
      mustMatch: /baseUrl/
    },
    {
      name: '已知预期失败被网络超时冒名 → 拦截',
      entries: [
        ...allPass(required.filter((id) => id !== knownDefectId)),
        {
          id: knownDefectId,
          outcome: 'expected-fail',
          message: 'Error: net::ERR_CONNECTION_REFUSED http://192.168.100.153:8861/api/sys/aichat/ask'
        }
      ],
      expect: 1,
      mustMatch: /失败类型=network|失败类型漂移/
    },
    {
      name: '附件文件不存在但 manifest 记缺失 0 → 拦截',
      entries: allPass(required),
      expect: 1,
      opts: {
        attachments: {
          total: 1,
          missing: 0,
          paths: ['reports/runs/selftest-attachment/not-exist.png']
        }
      },
      mustMatch: /附件缺失|不一致/
    },
    {
      name: 'manifest 标记另一版本 → 拦截',
      entries: allPass(required),
      expect: 1,
      opts: { version: '1.8.0' },
      mustMatch: /批次版本与清单版本不一致/
    },
    {
      name: `定位器故障以 locator-drift 跳过（${SECOND_VERSION}）→ 拦截`,
      entries: [...allPass(required2.filter((id) => id !== 'AC-02')), { id: 'AC-02', outcome: 'skip' }],
      expect: 1,
      version: SECOND_VERSION,
      mustMatch: /阻断类跳过未消除/
    },
    {
      name: `定位器故障显式豁免（--allow-blocking）→ 放行`,
      entries: [...allPass(required2.filter((id) => id !== 'AC-02')), { id: 'AC-02', outcome: 'skip' }],
      expect: 0,
      version: SECOND_VERSION,
      gateArgs: ['--allow-blocking', 'AC-02'],
      mustMatch: /显式豁免阻断项/
    }
  ]

  let spawnBroken = ''
  for (const s of scenarios) {
    const version = s.version || VERSION
    // 顺序要紧：s.opts 里的 version（构造「批次标了别的版本」）必须保留，不能被场景版本覆盖
    const opts = { ...(s.opts || {}), errors: s.errors || [], version: s.opts?.version ?? version }
    const p = writeRun(tmp, `s${rows.length + 1}`, s.entries, opts)
    const gateArgs = ['--version', version, ...(s.gateArgs || [])]
    const r = runGate(p, gateArgs)
    if (r.spawnError) {
      // 环境不可用：立刻中止，不再把同一份环境问题重复报成 N 个「逻辑不符」
      spawnBroken = r.spawnError
      break
    }
    const matched = s.mustMatch ? s.mustMatch.test(r.out) : true
    const pass = r.code === s.expect && matched
    if (!pass) failed++
    rows.push(
      `${pass ? 'PASS' : 'FAIL'}  ${s.name}｜退出码=${r.code}（期望 ${s.expect}）` +
        (s.mustMatch ? ` 文案匹配=${matched}` : '')
    )
    if (!pass && process.env.SELFTEST_VERBOSE) console.log(`\n--- ${s.name} ---\n${r.out}`)
  }

  if (spawnBroken) {
    console.error(`门禁自检无法执行：${spawnBroken}`)
    console.error('（这不是门禁判定逻辑的问题，判定口径请用 node scripts/gate-unit.mjs 验证）')
    process.exit(2)
  }

  console.log(`门禁自检 · 版本 ${VERSION} / ${SECOND_VERSION}｜必测集合 ${tag} 共 ${required.length} 条`)
  console.log(rows.join('\n'))
  console.log(failed === 0 ? `✓ ${rows.length} 个场景全部符合预期` : `✗ ${failed}/${rows.length} 个场景不符合预期`)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

process.exit(failed === 0 ? 0 : 1)
