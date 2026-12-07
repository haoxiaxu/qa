/**
 * 门禁纯函数单测（不 spawn 子进程、不读批次目录、不依赖被测环境）。
 *
 * 与 selftest-gate.mjs 的分工：
 *   - gate-unit.mjs   ：直接 import evaluateGate()，验证**判定口径**。任何环境都能跑。
 *   - selftest-gate.mjs：构造真实批次目录 + spawn 子进程，验证**脚本接线**（参数解析、退出码、文件定位）。
 * 两者互补：前者不会因为子进程被限制而全 FAIL，后者能抓到「薄壳写错」。
 *
 * 运行：node scripts/gate-unit.mjs
 * 退出：0 = 全部符合预期；1 = 有场景不符合预期
 */
import { evaluateGate } from './lib/gate-core.mjs'

const REQUIRED = ['AI-001', 'AI-002', 'AI-003', 'AI-004']
const required = () => ({ ids: new Set(REQUIRED), problems: [], warnings: [], tag: '@t' })

/** 构造一条 spec。outcome: pass | fail | skip | expected-fail */
function spec(id, outcome = 'pass', message = '') {
  const title = `${id} 单测占位用例 @P0`
  const status = outcome === 'skip' ? 'skipped' : outcome === 'pass' ? 'passed' : 'failed'
  const result = { status, duration: 1 }
  if (outcome === 'fail' || outcome === 'expected-fail') result.error = { message: message || 'Error: 断言失败' }
  return {
    title,
    ok: outcome === 'pass' || outcome === 'skip' || outcome === 'expected-fail',
    tests: [{ title, status, results: [result] }]
  }
}

function buildReport(entries, errors = []) {
  return { suites: [{ title: 'root', specs: entries.map((e) => (typeof e === 'string' ? spec(e) : spec(e.id, e.outcome, e.message))) }], errors }
}

/** 与 buildReport 对齐的 manifest（discovered / accounted / stats 必须自洽，否则先被口径检查拦掉） */
function buildManifest(entries, opts = {}) {
  const list = entries.map((e) => (typeof e === 'string' ? { id: e, outcome: 'pass' } : e))
  const n = list.length
  const count = (o) => list.filter((e) => (e.outcome || 'pass') === o).length
  return {
    runId: 'unit-test',
    baseUrl: opts.omitBaseUrl ? '' : 'http://unit.invalid',
    version: opts.version ?? '1.8.1',
    discovered: n,
    accounted: n,
    stats: { expected: n - count('fail') - count('skip'), unexpected: count('fail'), skipped: count('skip'), flaky: 0 },
    attachments: opts.attachments || { total: 0, missing: 0, paths: [] }
  }
}

function base(entries, opts = {}) {
  return {
    results: buildReport(entries, opts.errors || []),
    manifest: buildManifest(entries, opts),
    knownFailures: opts.knownFailures || { failures: [], knownDefects: [] },
    knownSkips: opts.knownSkips || { skips: [] },
    required: required(),
    version: opts.manifestVersionForGate ?? '1.8.1',
    attachments: opts.attachmentsInspected || { declaredPaths: [], realMissing: [], missing: 0, total: 0 },
    baselineGaps: opts.baselineGaps ?? null,
    allowBlocking: opts.allowBlocking || [],
    scope: opts.scope || 'full',
    strictFingerprint: opts.strictFingerprint || false,

    instanceCount: opts.instanceCount || {},
    today: opts.today || '2026-12-01'
  }
}

const rows = []
let failed = 0

function check(name, input, expect, mustMatch) {
  const out = evaluateGate(input)
  const code = out.blocked ? 1 : 0
  const text = [...out.blocks, ...out.warns].join('\n')
  const matched = mustMatch ? mustMatch.test(text) : true
  const pass = code === expect && matched
  if (!pass) failed++
  rows.push(`${pass ? 'PASS' : 'FAIL'}  ${name}｜verdict=${out.verdict}（期望 ${expect ? 'BLOCK' : 'PASS'}）${mustMatch ? ` 文案=${matched}` : ''}`)
  if (!pass) rows.push(`      实际输出：${text.split('\n').slice(0, 4).join(' | ') || '(空)'}`)
}

// 1. 基线：全部通过 → PASS
check('全部必测用例通过 → PASS', base(REQUIRED), 0)

// 2. 无关用例凑数 → BLOCK（历史事故：MK-91..21 数量凑够即放行）
check(
  '无关用例凑数（MK-91..21）→ BLOCK',
  base(['MK-91', 'MK-92', 'MK-93', 'MK-94', 'MK-95']),
  1,
  /必测用例未执行|必测集合之外/
)

// 3. 缺 1 条必测用例 → 点名
check('缺 1 条必测用例 → BLOCK 并点名', base(REQUIRED.slice(1)), 1, /AI-001/)

// 4. 混入集合外编号 → 点名
check('混入集合外编号 → BLOCK 并点名', base([...REQUIRED, 'MARKET-999']), 1, /MARKET-999/)

// 4b. targeted：只跑必测集合中的 1 条且通过 → PASS（覆盖不足降级为提醒）
check('targeted 单条通过 → PASS（覆盖不足不阻断）', base(['AI-001'], { scope: 'targeted' }), 0, /targeted|未做全量覆盖/)

// 4c. targeted 不放松新增失败：点测里出现新红仍 BLOCK
check('targeted 单条新增失败 → BLOCK', base([{ id: 'AI-001', outcome: 'fail' }], { scope: 'targeted' }), 1, /新增失败/)

// 5. 全局错误 → BLOCK（全绿无意义）
check('results.errors 非空 → BLOCK', base(REQUIRED, { errors: [{ message: 'global setup failed' }] }), 1, /全局错误/)

// 6. manifest 缺 baseUrl → BLOCK
check('manifest 缺 baseUrl → BLOCK', base(REQUIRED, { omitBaseUrl: true }), 1, /baseUrl/)

// 7. 已知缺陷被网络错误顶替 → BLOCK
check(
  '已知缺陷被网络超时冒名 → BLOCK',
  base(
    [...REQUIRED.slice(1), { id: 'AI-001', outcome: 'expected-fail', message: 'Error: net::ERR_CONNECTION_REFUSED' }],
    {
      knownFailures: {
        knownDefects: [{ id: 'AI-001', checkpoint: '某检查点', errorType: 'assert', version: '1.8.1', signature: '断言' }],
        failures: []
      }
    }
  ),
  1,
  /失败类型=network|失败类型漂移/
)

// 8. 已知缺陷指纹命中 → PASS（这是 knownDefect 的预期形态）
check(
  '已知缺陷指纹命中 → PASS',
  base([...REQUIRED.slice(1), { id: 'AI-001', outcome: 'expected-fail', message: 'Error: 断言失败 expected 1 to be 2' }], {
    knownFailures: {
      knownDefects: [{ id: 'AI-001', checkpoint: '某检查点', errorType: 'assert', version: '1.8.1', signature: '断言失败' }],
      failures: []
    }
  }),
  0
)

// 8b. 描述式 signature：普通模式只提示，不阻断
check(
  '描述式 signature（非 strict）→ PASS 但提示',
  base([...REQUIRED.slice(1), { id: 'AI-001', outcome: 'expected-fail', message: 'Error: 任意失败' }], {
    knownFailures: {
      knownDefects: [{ id: 'AI-001', checkpoint: '某检查点', errorType: 'assert', version: '1.8.1', signature: 'AI-001:some-desc' }],
      failures: []
    }
  }),
  0,
  /描述式指纹/
)

// 8c. 发布模式（strict）：描述式 signature 没有 match → BLOCK
check(
  '描述式 signature（strict）→ BLOCK',
  base([...REQUIRED.slice(1), { id: 'AI-001', outcome: 'expected-fail', message: 'Error: 任意失败' }], {
    knownFailures: {
      knownDefects: [{ id: 'AI-001', checkpoint: '某检查点', errorType: 'assert', version: '1.8.1', signature: 'AI-001:some-desc' }],
      failures: []
    },
    strictFingerprint: true
  }),
  1,
  /描述式指纹/
)

// 9. 附件文件不存在但 manifest 自报缺失 0 → BLOCK
check(
  '附件实检缺失但 manifest 记 0 → BLOCK',
  base(REQUIRED, {
    attachments: { total: 1, missing: 0, paths: ['reports/runs/x/not-exist.png'] },
    attachmentsInspected: { declaredPaths: ['reports/runs/x/not-exist.png'], realMissing: ['reports/runs/x/not-exist.png'], missing: 0, total: 1 }
  }),
  1,
  /附件缺失|不一致/
)

// 10. manifest 标了别的版本 → BLOCK
check('批次版本与清单版本不一致 → BLOCK', base(REQUIRED, { version: '1.8.0' }), 1, /批次版本与清单版本不一致/)

// 11. 未知跳过（未登记）→ BLOCK
check(
  '新增跳过未登记 → BLOCK',
  base([...REQUIRED.slice(1), { id: 'AI-001', outcome: 'skip' }], {
    knownSkips: { skips: [{ id: 'AI-002', category: 'env' }] }
  }),
  1,
  /新增跳过/
)

// 12. 登记为 write-guard 的跳过 → PASS（合法跳过）
check(
  '已登记合法跳过 → PASS',
  base([...REQUIRED.slice(1), { id: 'AI-001', outcome: 'skip' }], {
    knownSkips: { skips: [{ id: 'AI-001', category: 'write-guard' }] }
  }),
  0
)

// 13. locator-drift 跳过未豁免 → BLOCK
check(
  'locator-drift 跳过未豁免 → BLOCK',
  base([...REQUIRED.slice(1), { id: 'AI-001', outcome: 'skip' }], {
    knownSkips: { skips: [{ id: 'AI-001', category: 'locator-drift' }] }
  }),
  1,
  /阻断类跳过未消除/
)

// 14. locator-drift 显式豁免 → PASS
check(
  'locator-drift 显式豁免 → PASS',
  base([...REQUIRED.slice(1), { id: 'AI-001', outcome: 'skip' }], {
    knownSkips: { skips: [{ id: 'AI-001', category: 'locator-drift' }] },
    allowBlocking: ['AI-001']
  }),
  0,
  /显式豁免阻断项/
)

// 15. 清单出现 category=test/harness → BLOCK（不许洗白）
check(
  '清单出现 category=test → BLOCK',
  base(REQUIRED, { knownFailures: { failures: [{ id: 'ORG-999', category: 'test' }], knownDefects: [] } }),
  1,
  /test\/harness/
)

// 16. 清单过期 → BLOCK
check(
  '已知问题清单过期 → BLOCK',
  base([...REQUIRED.slice(1), { id: 'AI-001', outcome: 'expected-fail', message: 'Error: 断言失败' }], {
    knownFailures: {
      knownDefects: [
        { id: 'AI-001', checkpoint: 'c', errorType: 'assert', version: '1.8.1', signature: '断言', expires: '2026-01-01' }
      ],
      failures: []
    }
  }),
  1,
  /已过期/
)

// 17. gap 引用悬空 → BLOCK
check(
  'gap 引用 baseline 中不存在的编号 → BLOCK',
  base(REQUIRED, {
    knownFailures: { failures: [], knownDefects: [{ id: 'AC-97', gap: 'GAP-XX-99', checkpoint: 'c', errorType: 'assert' }] },
    baselineGaps: new Set(['GAP-XX-01'])
  }),
  1,
  /baseline 中不存在的缺口编号/
)

// 18. flaky → BLOCK
check(
  'flaky → BLOCK',
  (() => {
    const r = buildReport(REQUIRED)
    r.suites[0].specs[0].tests[0].results = [{ status: 'failed', error: { message: 'Error: 抖动' } }, { status: 'passed' }]
    r.suites[0].specs[0].ok = true
    const manifest = buildManifest(REQUIRED)
    manifest.stats = { expected: 4, unexpected: 0, skipped: 0, flaky: 1 }
    return {
      results: r,
      manifest,
      knownFailures: { failures: [], knownDefects: [] },
      knownSkips: { skips: [] },
      required: required(),
      version: '1.8.1'
    }
  })(),
  1,
  /flaky/
)

// 19. 统计口径不一致 → BLOCK
check(
  'discovered ≠ accounted → BLOCK',
  (() => {
    const inp = base(REQUIRED)
    inp.manifest.accounted = 3
    return inp
  })(),
  1,
  /统计口径不一致/
)

// 20. 用例标题无法解析编号 → BLOCK
check(
  '标题无法解析编号 → BLOCK',
  (() => {
    const inp = base(REQUIRED)
    inp.results.suites[0].specs.push({ title: '没有编号的用例', ok: true, tests: [{ results: [{ status: 'passed' }] }] })
    inp.manifest.discovered = 5
    inp.manifest.accounted = 5
    inp.manifest.stats.expected = 5
    return inp
  })(),
  1,
  /无法解析编号/
)

// ---------- 参数化实例认领（AIA-A02 形态：一个编号、多个实例） ----------
// 背景：AIA-A02 按 16 个指标码展开，运行期标题都是「AIA-A02 INDEXnn …」。
// 若不加约束地把同名实例全部并入 knownDefects，某一条真红也会被当成已登记缺陷吞掉。
// 下面三个场景锁住「额度内放行、超额度阻断、额度必须由台账显式声明」。

/** 构造 n 个同编号实例，第 idx 个红掉（预期失败），其余通过 */
function parametrized(n, idx, message = 'Error: 断言语义') {
  const entries = REQUIRED.slice(1).map((id) => ({ id, outcome: 'pass' }))
  for (let i = 0; i < n; i++) {
    entries.push({ id: 'AI-001', outcome: i === idx ? 'expected-fail' : 'pass', message })
  }
  return entries
}

const instanceLedger = (count) => ({
  knownFailures: {
    knownDefects: [{ id: 'AI-001', instanceCount: count, checkpoint: 'c', errorType: 'assert', version: '1.8.1', signature: '断言' }],
    failures: []
  }
})

// 21. 额度内：声明 instanceCount=3，只有一个实例红 → PASS
check(
  '参数化实例在额度内以预期失败出现 → PASS',
  (() => {
    const inp = base(parametrized(3, 1), instanceLedger(3))

    inp.instanceCount = { 'AI-001': 3 }
    return inp
  })(),
  0
)

// 22. 超额度：声明 instanceCount=1，却红了 2 个实例 → 第二个按新增失败阻断
check(
  '参数化实例超出 instanceCount 额度 → BLOCK',
  (() => {
    const entries = [...parametrized(3, 0), { id: 'AI-001', outcome: 'expected-fail', message: 'Error: 断言语义' }]
    const inp = base(entries, instanceLedger(1))

    inp.instanceCount = { 'AI-001': 1 }
    const n = entries.length
    inp.manifest.discovered = n
    inp.manifest.accounted = n
    inp.manifest.stats = { expected: n - 2, unexpected: 1, skipped: 0, flaky: 0 }
    return inp
  })(),
  1,
  /新增失败|预期失败未登记/
)

// 23. 未声明额度（默认 1）：同名实例红了 2 个 → 只有 1 个被认领，另一个阻断
check(
  '未声明 instanceCount 时同名实例只认领 1 个 → BLOCK',
  (() => {
    const entries = [
      ...REQUIRED.slice(1).map((id) => ({ id, outcome: 'pass' })),
      { id: 'AI-001', outcome: 'expected-fail', message: 'Error: 断言' },
      { id: 'AI-001', outcome: 'expected-fail', message: 'Error: 断言' }
    ]
    const n = entries.length
    const inp = base(entries, {
      knownFailures: { knownDefects: [{ id: 'AI-001', checkpoint: 'c', errorType: 'assert', version: '1.8.1', signature: '断言' }], failures: [] }
    })
    inp.manifest.discovered = n
    inp.manifest.accounted = n
    inp.manifest.stats = { expected: n - 2, unexpected: 1, skipped: 0, flaky: 0 }
    return inp
  })(),
  1
)

// 24. 前缀碰撞：认领 CO-1 不应连带认领 AI-010..AI-019。
// 旧实现用 startsWithAny(id, prefixes) 做字符串前缀匹配，认领 CO-1 会把
// AI-010..AI-019 整段都放行——在新编号体系（模块-两位序号）里这几乎必然被踩到：
// 认领 AI-2 等于顺手认领 AI-20..AI-29。现在改为编号精确相等。
check(
  '认领 AI-001 不会连带认领 AI-010（前缀碰撞）→ BLOCK',
  (() => {
    const entries = [
      ...REQUIRED.slice(1).map((id) => ({ id, outcome: 'pass' })),
      { id: 'AI-001', outcome: 'pass' },
      // AI-010 红了，但台账只认领了 AI-001
      { id: 'AI-010', outcome: 'expected-fail', message: 'Error: 断言' }
    ]
    const n = entries.length
    const inp = base(entries, instanceLedger(1))
    inp.instanceCount = { 'AI-001': 1 }
    inp.manifest.discovered = n
    inp.manifest.accounted = n
    inp.manifest.stats = { expected: n - 1, unexpected: 1, skipped: 0, flaky: 0 }
    return inp
  })(),
  1,
  /新增失败|预期失败未登记/
)

console.log(`门禁纯函数单测｜${rows.filter((r) => !r.startsWith('      ')).length} 个场景`)
console.log(rows.join('\n'))
console.log(failed === 0 ? '✓ 全部场景符合预期' : `✗ ${failed} 个场景不符合预期`)
process.exit(failed === 0 ? 0 : 1)
