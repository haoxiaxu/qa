/**
 * 门禁自检（离线、不依赖被测环境）。
 *
 * 为什么需要：发布门禁本身是「质量的质量」。历史上它放行过两次真实事故——
 *   1) 21 条无关用例（ZZ-01..21）全部通过、数量凑够即 PASS，真正的必测用例一条没跑；
 *   2) results.errors 非空（全局 setup 失败）时仍按「全绿」放行。
 * 这两次都是靠人偶然发现才补上的。这里把它们固化成可重复执行的回归。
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
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
/**
 * 自测默认跟随「当前在用版本」。1.8.0 的三件套已归档到 archive/1.8.0-old，
 * 硬编码 1.8.0 会让自测因为读不到台账直接崩，而不是去验证门禁逻辑。
 * 需要核旧版时：SELFTEST_VERSION=1.8.0，并先把台账放回 docs/。
 */
const VERSION = process.env.SELFTEST_VERSION || '1.8.0-r'

/** 从 spec 推导必测集合，避免在这里再抄一份编号清单 */
async function requiredIds() {
  const { requiredSet } = await import('./lib/required-set.mjs')
  const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'))
  const kf = read(`docs/known-failures-${VERSION}.json`)
  const ks = read(`docs/known-skips-${VERSION}.json`)
  const set = requiredSet(ROOT, VERSION, kf, ks)
  if (set.problems.length) {
    throw new Error(`必测集合本身配置有误，自检无法进行：${set.problems.join('；')}`)
  }
  return { ids: [...set.ids], tag: set.tag }
}

/** 构造一份最小可用的批次产物 */
function writeRun(dir, runId, ids, { errors = [], omitBaseUrl = false } = {}) {
  const runDir = path.join(dir, runId)
  fs.mkdirSync(runDir, { recursive: true })
  const specs = ids.map((entry) => {
    const id = typeof entry === 'string' ? entry : entry.id
    const ok = typeof entry === 'string' ? true : entry.ok
    const title = `${id} 自检占位用例 @P0`
    return {
      title,
      file: 'selftest.spec.ts',
      ok,
      tests: [
        {
          title,
          status: ok ? 'expected' : 'unexpected',
          results: [{ status: ok ? 'passed' : 'failed' }]
        }
      ]
    }
  })
  const n = specs.length
  fs.writeFileSync(path.join(runDir, 'results.json'), JSON.stringify({ suites: [{ title: 'root', specs }], errors }), 'utf8')
  const manifest = {
    runId,
    version: VERSION,
    accounted: n,
    stats: { expected: n, unexpected: 0, skipped: 0, flaky: 0 },
    attachments: { total: n, missing: 0 }
  }
  if (!omitBaseUrl) manifest.baseUrl = 'http://selftest.invalid'
  fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest), 'utf8')
  return path.join(runDir, 'results.json')
}

function runGate(resultsPath) {
  try {
    const stdout = execFileSync(
      process.execPath,
      ['scripts/release-gate.mjs', '--version', VERSION, '--results', resultsPath],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    )
    return { code: 0, out: stdout }
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ''}${e.stderr || ''}` }
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-selftest-'))
const rows = []
let failed = 0

try {
  const { ids: required, tag } = await requiredIds()

  /** @type {{name: string, ids: any[], errors?: any[], expect: number, mustMatch?: RegExp, omitBaseUrl?: boolean}[]} */
  const scenarios = [
    {
      name: '全部必测用例执行且通过 → 放行',
      ids: required,
      expect: 0
    },
    {
      // 历史事故 1：数量对、内容全错
      name: '仅无关用例凑数（ZZ-01..21）→ 拦截',
      ids: Array.from({ length: required.length + 1 }, (_, i) => `ZZ-${String(i + 1).padStart(2, '0')}`),
      expect: 1,
      mustMatch: /必测用例未执行|必测集合之外/
    },
    {
      name: '缺 1 条必测用例 → 拦截并点名该编号',
      ids: required.slice(1),
      expect: 1,
      mustMatch: new RegExp(required[0].replace(/[-]/g, '\\-'))
    },
    {
      name: '混入集合外编号（套件选错）→ 拦截并点名',
      ids: [...required, 'ZZ-99'],
      expect: 1,
      mustMatch: /ZZ-99/
    },
    {
      // 历史事故 2：全局 setup 失败
      name: 'results.errors 非空（全局 setup 失败）→ 拦截',
      ids: required,
      errors: [{ message: 'global setup failed' }],
      expect: 1,
      mustMatch: /errors|全局|setup/i
    },
    {
      name: 'manifest 缺少 baseUrl（证据不完整）→ 拦截',
      ids: required,
      expect: 1,
      omitBaseUrl: true,
      mustMatch: /baseUrl/
    }
  ]

  for (const s of scenarios) {
    const p = writeRun(tmp, `s${rows.length + 1}`, s.ids, s)
    const r = runGate(p)
    const matched = s.mustMatch ? s.mustMatch.test(r.out) : true
    const pass = r.code === s.expect && matched
    if (!pass) failed++
    rows.push(
      `${pass ? 'PASS' : 'FAIL'}  ${s.name}｜退出码=${r.code}（期望 ${s.expect}）` +
        (s.mustMatch ? ` 文案匹配=${matched}` : '')
    )
  }

  console.log(`门禁自检 · 版本 ${VERSION}｜必测集合 ${tag} 共 ${required.length} 条`)
  console.log(rows.join('\n'))
  console.log(failed === 0 ? `✓ ${rows.length} 个场景全部符合预期` : `✗ ${failed}/${rows.length} 个场景不符合预期`)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

process.exit(failed === 0 ? 0 : 1)
