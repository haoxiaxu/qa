/**
 * 发布门禁：只允许 docs/known-failures.json 与 docs/known-skips.json 清单内的已知问题。
 *
 * 本文件只负责 **I/O 与进程控制**：定位批次、读清单、实检附件、读 baseline，
 * 然后把数据交给 scripts/lib/gate-core.mjs 的纯函数 evaluateGate() 判定。
 * 判定口径全部在 gate-core 里，便于 scripts/gate-unit.mjs 直接单测、不依赖子进程与磁盘。
 *
 * 用法：
 *   node scripts/release-gate.mjs                          # 检查最新批次（默认 1.8.1 清单）
 *   node scripts/release-gate.mjs --run 20261127-084217    # 检查指定批次
 *   node scripts/release-gate.mjs --version 1.8.0          # 用 docs/known-*-1.8.0.json
 *   node scripts/release-gate.mjs --results reports/runs/<id>/results.json
 *
 * 阻断条件（共 19 类，实现见 gate-core.mjs）：
 *   集合完整性 / 结果可信度 / 证据完整性 / 失败指纹 / 台账纪律
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { requiredSet } from './lib/required-set.mjs'
import { evaluateGate } from './lib/gate-core.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (key === '--run') out.run = argv[++i]
    else if (key === '--results') out.results = argv[++i]
    else if (key === '--failures') out.failures = argv[++i]
    else if (key === '--skips') out.skips = argv[++i]
    else if (key === '--version') out.version = argv[++i]
    else if (key.startsWith('--version=')) out.version = key.slice('--version='.length)
    else if (key === '--allow-blocking') out.allowBlocking = argv[++i]
    else if (key === '--quiet') out.quiet = true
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

/** 按 manifest 记录的路径逐条实检：manifest 是执行时快照，目录被清理后它仍写着「缺失 0」 */
function inspectAttachments(manifest) {
  const declaredPaths = Array.isArray(manifest.attachments?.paths) ? manifest.attachments.paths : []
  const realMissing = declaredPaths.filter((p) => {
    const abs = path.isAbsolute(p) ? p : path.join(ROOT, p)
    return !fs.existsSync(abs)
  })
  return {
    declaredPaths,
    realMissing,
    missing: Number(manifest.attachments?.missing || 0),
    total: Number(manifest.attachments?.total || 0)
  }
}

function loadBaselineGaps(version, warn) {
  const file = path.join(ROOT, 'docs', 'baseline', version ? `${version}.json` : '1.8.0.json')
  if (!fs.existsSync(file)) return null
  try {
    const baseline = JSON.parse(fs.readFileSync(file, 'utf8'))
    return new Set(Object.keys(baseline.gaps || {}))
  } catch (err) {
    throw new Error(`baseline 解析失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(
      '用法: node scripts/release-gate.mjs [--run <RUN_ID>] [--version <x.y.z>] ' +
        '[--results <results.json>] [--failures <json>] [--skips <json>] [--allow-blocking <IDS>]'
    )
    return 0
  }

  const runId = args.run || ''
  const suffix = args.version ? `-${args.version}` : ''
  const failuresPath = path.resolve(ROOT, args.failures || `docs/known-failures${suffix}.json`)
  const skipsPath = path.resolve(ROOT, args.skips || `docs/known-skips${suffix}.json`)
  const knownFailures = readJson(failuresPath, '已知失败清单')
  const knownSkips = readJson(skipsPath, '已知跳过清单')

  // 必测集合：从 spec 源码 + 版本标签推导，不用手填数字。
  // --version 同时决定「读哪份清单」和「核哪组用例集合」，两者绑定在同一处。
  const version = args.version || knownFailures.version || ''
  const required = requiredSet(ROOT, version, knownFailures, knownSkips)

  const resultsPath = args.results
    ? path.resolve(ROOT, args.results)
    : path.join(ROOT, 'reports', 'runs', runId || latestRunId(required.ids.size), 'results.json')
  const manifestPath = path.join(path.dirname(resultsPath), 'manifest.json')

  const results = readJson(resultsPath, '结果文件')
  const manifest = readJson(manifestPath, '批次 manifest')

  const outcome = evaluateGate({
    results,
    manifest,
    knownFailures,
    knownSkips,
    required,
    version,
    attachments: inspectAttachments(manifest),
    baselineGaps: loadBaselineGaps(args.version || '1.8.0'),
    allowBlocking: String(args.allowBlocking || '').split(',')
  })

  // ---------- 打印 ----------
  const s = outcome.stats
  console.log(`Release gate · 批次 ${manifest.runId || runId || '-'}`)
  console.log(`  结果：${path.relative(ROOT, resultsPath)}`)
  console.log(`  清单：${path.relative(ROOT, failuresPath)} / ${path.relative(ROOT, skipsPath)}`)
  console.log(
    `  版本：${version || '(未指定)'}｜必测集合 ${required.tag || '-'} 共 ${s.expectedTests} 条，本批次执行到 ${s.executed} 条`
  )
  console.log(
    `  发现 ${s.discovered}，统计 ${s.accounted}；通过（含预期失败）${manifest.stats?.expected || 0}，` +
      `意外失败 ${manifest.stats?.unexpected || 0}，跳过 ${manifest.stats?.skipped || 0}，flaky ${manifest.stats?.flaky || 0}`
  )
  console.log(
    `  已知失败 ${s.unexpected}/${s.knownFailures}；已知缺陷 ${s.expectedFailures}/${s.knownDefects}；` +
      `已知跳过 ${s.skipped}/${s.knownSkips}`
  )
  console.log(`  附件 ${s.attachments.total}，缺失 ${s.attachments.missing}`)

  for (const w of outcome.warns) console.warn(`  ! ${w}`)
  if (!args.quiet) {
    for (const b of outcome.blocks) console.error(`  ✗ ${b}`)
  } else if (outcome.blocks.length) {
    console.error(`  ✗ 共 ${outcome.blocks.length} 条阻断（--quiet 下省略明细）`)
  }

  if (outcome.blocked) {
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
