/**
 * 发布门禁：只允许 docs/known-failures.json 与 docs/known-skips.json 清单内的已知问题。
 *
 * 用法：
 *   node scripts/release-gate.mjs                          # 检查最新批次
 *   node scripts/release-gate.mjs --run 20261127-084217    # 检查指定批次
 *   node scripts/release-gate.mjs --results reports/runs/<id>/results.json
 *
 * 阻断条件：
 *   - 新失败（!spec.ok 且不在 known-failures）
 *   - 新跳过（skipped 且不在 known-skips）
 *   - flaky > 0
 *   - 附件缺失、discovered/accounted 不一致、manifest 缺 baseUrl
 *   - 清单项过期
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TODAY = new Date().toISOString().slice(0, 10)

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (key === '--run') out.run = argv[++i]
    else if (key === '--results') out.results = argv[++i]
    else if (key === '--failures') out.failures = argv[++i]
    else if (key === '--skips') out.skips = argv[++i]
    else if (key === '--help' || key === '-h') out.help = true
    else throw new Error(`未知参数：${key}`)
  }
  return out
}

function latestRunId(minTests = 0) {
  const runsDir = path.join(ROOT, 'reports', 'runs')
  if (!fs.existsSync(runsDir)) return ''
  const ids = fs
    .readdirSync(runsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{8}-\d{6}$/.test(d.name))
    .map((d) => d.name)
    .sort()
    .reverse()
  if (!minTests) return ids[0] || ''
  for (const id of ids) {
    const manifestPath = path.join(runsDir, id, 'manifest.json')
    if (!fs.existsSync(manifestPath)) continue
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      if (Number(manifest.discovered || 0) >= minTests) return id
    } catch {
      /* 跳过损坏的批次 */
    }
  }
  return ids[0] || ''
}

function readJson(file, label) {
  if (!fs.existsSync(file)) throw new Error(`${label}不存在：${file}`)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function idOf(title) {
  return /^([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d{2})\b/.exec(String(title || ''))?.[1] || ''
}

function walk(suites, onSpec) {
  for (const suite of suites || []) {
    for (const spec of suite.specs || []) onSpec(spec)
    walk(suite.suites, onSpec)
  }
}

function lastStatus(spec) {
  const test = spec.tests?.[0]
  const results = test?.results || []
  return results.length ? results[results.length - 1].status : ''
}

function isFlaky(spec) {
  const statuses = (spec.tests?.[0]?.results || []).map((r) => r.status)
  return statuses.includes('failed') && statuses[statuses.length - 1] === 'passed'
}

function fail(message) {
  console.error(`  ✗ ${message}`)
  return 1
}

function warn(message) {
  console.warn(`  ! ${message}`)
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('用法: node scripts/release-gate.mjs [--run <RUN_ID>] [--results <results.json>] [--failures <json>] [--skips <json>]')
    return 0
  }

  const runId = args.run || ''
  const failuresPath = path.resolve(ROOT, args.failures || 'docs/known-failures.json')
  const skipsPath = path.resolve(ROOT, args.skips || 'docs/known-skips.json')
  const knownFailures = readJson(failuresPath, '已知失败清单')
  const knownSkips = readJson(skipsPath, '已知跳过清单')
  const expectedTests = Number(knownFailures.expectedTests || 0)

  const resultsPath = args.results
    ? path.resolve(ROOT, args.results)
    : path.join(ROOT, 'reports', 'runs', runId || latestRunId(expectedTests), 'results.json')
  const manifestPath = path.join(path.dirname(resultsPath), 'manifest.json')

  const results = readJson(resultsPath, '结果文件')
  const manifest = readJson(manifestPath, '批次 manifest')

  const failures = []
  const skips = []
  const expectedFailures = []
  const noId = []
  let discovered = 0

  walk(results.suites, (spec) => {
    discovered += (spec.tests || []).length
    const id = idOf(spec.title)
    const status = lastStatus(spec)
    if (!id) noId.push(spec.title)
    if (isFlaky(spec)) {
      failures.push({ id: id || spec.title, title: spec.title, kind: 'flaky' })
      return
    }
    if (spec.ok === false) failures.push({ id: id || spec.title, title: spec.title, kind: 'unexpected' })
    else if (status === 'skipped') skips.push({ id: id || spec.title, title: spec.title })
    else if (status === 'failed') expectedFailures.push({ id: id || spec.title, title: spec.title })
  })

  const knownFailureMap = new Map((knownFailures.failures || []).map((x) => [x.id, x]))
  const knownDefectMap = new Map((knownFailures.knownDefects || []).map((x) => [x.id, x]))
  const knownSkipMap = new Map((knownSkips.skips || []).map((x) => [x.id, x]))

  const newFailures = failures.filter((x) => !knownFailureMap.has(x.id))
  const newSkips = skips.filter((x) => !knownSkipMap.has(x.id))
  const unexpectedNotKnownDefect = expectedFailures.filter((x) => !knownDefectMap.has(x.id))

  const expired = []
  for (const item of [...(knownFailures.failures || []), ...(knownFailures.knownDefects || [])]) {
    if (item.expires && item.expires < TODAY) expired.push(`${item.id}（到期 ${item.expires}）`)
  }

  const stats = manifest.stats || {}
  const attachmentMissing = Number(manifest.attachments?.missing || 0)
  const attachmentTotal = Number(manifest.attachments?.total || 0)
  const accounted = Number(manifest.accounted || 0)

  let blocked = false
  console.log(`Release gate · 批次 ${manifest.runId || runId || '-'}`)
  console.log(`  结果：${path.relative(ROOT, resultsPath)}`)
  console.log(`  清单：${path.relative(ROOT, failuresPath)} / ${path.relative(ROOT, skipsPath)}`)
  console.log(
    `  发现 ${discovered}，统计 ${accounted}；通过（含预期失败）${stats.expected || 0}，` +
      `意外失败 ${stats.unexpected || 0}，跳过 ${stats.skipped || 0}，flaky ${stats.flaky || 0}`
  )
  console.log(`  已知失败 ${failures.filter((x) => x.kind === 'unexpected').length}/${knownFailureMap.size}；` +
    `已知缺陷 ${expectedFailures.length}/${knownDefectMap.size}；已知跳过 ${skips.length}/${knownSkipMap.size}`)
  console.log(`  附件 ${attachmentTotal}，缺失 ${attachmentMissing}`)

  if (!manifest.baseUrl) {
    blocked = true
    fail('manifest 缺少 baseUrl')
  }
  if (discovered !== accounted) {
    blocked = true
    fail(`统计口径不一致：discovered=${discovered}, accounted=${accounted}`)
  }
  if (expectedTests && discovered < expectedTests) {
    blocked = true
    fail(`批次覆盖不足：discovered=${discovered}, 全量=${expectedTests}（发布门禁不接受子集批次）`)
  }
  if (attachmentMissing > 0) {
    blocked = true
    fail(`附件缺失 ${attachmentMissing}/${attachmentTotal}`)
  }
  if (Number(stats.flaky || 0) > 0) {
    blocked = true
    fail(`存在 flaky ${stats.flaky}`)
  }
  if (Number(stats.unexpected || 0) !== failures.filter((x) => x.kind === 'unexpected').length) {
    blocked = true
    fail(`unexpected 统计与解析结果不一致：stats=${stats.unexpected || 0}, parsed=${failures.filter((x) => x.kind === 'unexpected').length}`)
  }
  if (Number(stats.skipped || 0) !== skips.length) {
    blocked = true
    fail(`skipped 统计与解析结果不一致：stats=${stats.skipped || 0}, parsed=${skips.length}`)
  }
  if (noId.length) {
    blocked = true
    fail(`有 ${noId.length} 条用例标题无法解析编号：${noId.slice(0, 3).join(' / ')}`)
  }

  if (expired.length) {
    blocked = true
    fail(`已知问题清单已过期：${expired.join('；')}`)
  }
  if (newFailures.length) {
    blocked = true
    fail(`新增失败 ${newFailures.length} 条：${newFailures.map((x) => x.id).join('、')}`)
  }
  if (newSkips.length) {
    blocked = true
    fail(`新增跳过 ${newSkips.length} 条：${newSkips.map((x) => x.id).join('、')}`)
  }
  if (unexpectedNotKnownDefect.length) {
    blocked = true
    fail(`预期失败未登记为已知缺陷：${unexpectedNotKnownDefect.map((x) => x.id).join('、')}`)
  }

  const clearedFailures = [...knownFailureMap.keys()].filter((id) => !failures.some((x) => x.id === id))
  if (clearedFailures.length) warn(`清单中的失败已不在本批次：${clearedFailures.join('、')}（可从 known-failures 清理）`)
  const clearedSkips = [...knownSkipMap.keys()].filter((id) => !skips.some((x) => x.id === id))
  if (clearedSkips.length) warn(`清单中的跳过已不在本批次：${clearedSkips.join('、')}（可从 known-skips 清理）`)
  const clearedDefects = [...knownDefectMap.keys()].filter((id) => !expectedFailures.some((x) => x.id === id))
  if (clearedDefects.length) warn(`已知缺陷本批次未以预期失败出现：${clearedDefects.join('、')}（可能已修复）`)

  if (blocked) {
    console.error('\n结论：BLOCK（存在新增红/新增跳过/证据或口径问题）')
    return 1
  }
  console.log('\n结论：PASS（仅存在清单内已知问题，未新增红与覆盖倒退）')
  return 0
}

try {
  process.exit(main())
} catch (err) {
  console.error(`\nRelease gate 执行失败：${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
