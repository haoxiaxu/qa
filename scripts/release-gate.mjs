/**
 * 发布门禁：只允许该版本台账（docs/known-failures-<版本>.json / known-skips-<版本>.json）内的已知问题。
 *
 * 本文件只负责 **I/O 与进程控制**：定位批次、读清单、实检附件、读 baseline，
 * 然后把数据交给 scripts/lib/gate-core.mjs 的纯函数 evaluateGate() 判定。
 * 判定口径全部在 gate-core 里，便于 scripts/gate-unit.mjs 直接单测、不依赖子进程与磁盘。
 *
 * 用法：
 *   node scripts/release-gate.mjs                          # 检查最新批次（默认 1.8.1 清单）
 *   node scripts/release-gate.mjs --run 20261127-084217    # 检查指定批次
 *   node scripts/release-gate.mjs --version 1.8.1          # 用 docs/known-*-1.8.1.json（默认即此）
 *   node scripts/release-gate.mjs --results reports/runs/<id>/results.json
 *
 * 阻断条件（实现见 gate-core.mjs；具体条数以 `npm run audit:maintainability` 的 M7 统计为准，
 * 不要在这里写死数字——历史上注释 19 / 文档 22 / 脚本 23 三处对不上）：
 *   集合完整性 / 结果可信度 / 证据完整性 / 失败指纹 / 台账纪律
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { requiredSet } from './lib/required-set.mjs'
import { evaluateGate } from './lib/gate-core.mjs'
import { computeCoverage, formatCoverage } from './lib/coverage.mjs'
import { DEFAULT_VERSION, VERSIONS, versionProfile } from '../config/project.mjs'
import { taskDirectory } from './workflow/engine.mjs'
import { buildQualityInput } from './workflow/quality-input.mjs'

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
    else if (key === '--scope') out.scope = argv[++i]
    else if (key.startsWith('--scope=')) out.scope = key.slice('--scope='.length)
    else if (key === '--allow-blocking') out.allowBlocking = argv[++i]
    else if (key === '--out') out.out = argv[++i]
    else if (key.startsWith('--out=')) out.out = key.slice('--out='.length)
    else if (key === '--task') out.task = argv[++i]
    else if (key === '--workflow-run') out.workflowRun = argv[++i]
    else if (key === '--quality-file') out.qualityFile = argv[++i]
    else if (key === '--quiet') out.quiet = true
    else if (key === '--require-key-gaps') out.requireKeyGaps = true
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
  const file = path.join(ROOT, 'docs', 'baseline', `${version}.json`)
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
        '[--scope full|targeted] [--results <results.json>] [--failures <json>] [--skips <json>] [--allow-blocking <IDS>]\n' +
        '      [--task <工作流任务号>] [--workflow-run <批次号>] [--quality-file <质量输入.json>]（第六阶段质量闭环）'
    )
    return 0
  }

  const runId = args.run || ''
  const scope = String(args.scope || 'full')
  if (!['full', 'targeted'].includes(scope)) throw new Error(`--scope 只支持 full / targeted，收到：${scope}`)
  const requestedVersion = String(args.version || '').trim()
  const profile = requestedVersion ? versionProfile(requestedVersion) : versionProfile(DEFAULT_VERSION)
  if (requestedVersion && !profile) {
    throw new Error(`版本 ${requestedVersion} 未在 config/project.mjs 登记；可用版本：${Object.keys(VERSIONS).join(' / ')}`)
  }
  const version = requestedVersion || DEFAULT_VERSION
  const failuresPath = path.resolve(ROOT, args.failures || profile.failureLedger)
  const skipsPath = path.resolve(ROOT, args.skips || profile.skipLedger)
  const knownFailures = readJson(failuresPath, '已知失败清单')
  const knownSkips = readJson(skipsPath, '已知跳过清单')

  // 必测集合：从 spec 源码 + 版本标签推导，不用手填数字。
  // --version 同时决定「读哪份清单」和「核哪组用例集合」，两者绑定在同一处。
  const required = requiredSet(ROOT, version, knownFailures, knownSkips)

  const resultsPath = args.results
    ? path.resolve(ROOT, args.results)
    : path.join(ROOT, 'reports', 'runs', runId || latestRunId(required.ids.size), 'results.json')
  const manifestPath = path.join(path.dirname(resultsPath), 'manifest.json')

  const results = readJson(resultsPath, '结果文件')
  const manifest = readJson(manifestPath, '批次 manifest')

  // 第六阶段 C5：把缺陷台账、执行清单校验、归因与规则结论装配成同一份 quality 事实，
  // 交给 gate-core 统一判定，不在这里另写一套发布规则。
  let quality = {}
  let workflowRun = null
  if (args.task) {
    const taskDir = taskDirectory(args.task)
    const taskDoc = readJson(path.join(taskDir, 'task.json'), '任务文件')
    const record = args.workflowRun
      ? (taskDoc.runs || []).find((r) => r.runId === args.workflowRun)
      : (taskDoc.runs || []).at(-1)
    if (!record) throw new Error(`任务 ${args.task} 中没有批次 ${args.workflowRun || '(最新)'}`)
    workflowRun = record.runDir || `runs/${record.runId}`
    const normalizedPath = path.join(taskDir, workflowRun, 'normalized-results.json')
    const normalized = fs.existsSync(normalizedPath) ? readJson(normalizedPath, '归一化结果') : null
    quality = buildQualityInput({ taskDir, runDir: workflowRun, results: normalized,
      qualityFile: args.qualityFile })
  } else if (args.qualityFile) {
    quality = buildQualityInput({ qualityFile: args.qualityFile })
  } else {
    quality = buildQualityInput({})
  }

  const outcome = evaluateGate({
    results,
    manifest,
    knownFailures,
    knownSkips,
    required,
    version,
    attachments: inspectAttachments(manifest),
    baselineGaps: loadBaselineGaps(version),
    allowBlocking: String(args.allowBlocking || '').split(','),
    scope: args.scope || 'full',
    // 发布门禁不接受「只有描述式 signature、没有 match」的失败指纹：
    // 那种登记无法证明本次失败就是台账里那条，等于给任意红开绿灯。
    strictFingerprint: true,
    // 参数化实例认领：`AI-28` 按 16 个指标码展开、编号相同。只在台账显式声明
    // instanceCount 的编号上生效，超出数量的重名失败仍按「新增失败」阻断。
    // 声明来源是台账本身（known-failures-<v>.json 的 knownDefects[].instanceCount），
    // 不在脚本里另写一份，避免两处漂移。
    // 匹配按编号精确相等（不再用字符串前缀，否则 AI-2 会顺带认领 AI-20..AI-29）。
    instanceCount: Object.fromEntries(
      (knownFailures.knownDefects || [])
        .filter((x) => x.instanceCount)
        .map((x) => [x.id, Number(x.instanceCount)])
    ),
    quality
  })

  // 覆盖口径与门禁判定分离：四个率只展示，不默认阻断；
  // `--require-key-gaps` 时把「高优先级需求仍无已实现用例」升级为阻断，供发布前收紧使用。
  const coverage = computeCoverage({ root: ROOT, version })
  if (args.requireKeyGaps && coverage.requirements.keyGaps > 0) {
    outcome.blocks.push(
      `覆盖口径：${coverage.requirements.keyGaps} 条高优先级需求仍无已实现用例（--require-key-gaps）`
    )
    outcome.blocked = true
  }

  // ---------- 打印 ----------
  const s = outcome.stats
  console.log(`Release gate · 批次 ${manifest.runId || runId || '-'}`)
  console.log(`  结果：${path.relative(ROOT, resultsPath)}`)
  console.log(`  清单：${path.relative(ROOT, failuresPath)} / ${path.relative(ROOT, skipsPath)}`)
  console.log(
    `  版本：${version || '(未指定)'}｜范围：${scope}｜必测集合 ${required.tag || '-'} 共 ${s.expectedTests} 条，本批次执行到 ${s.executed} 条`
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
  if (args.task || args.qualityFile) {
    console.log(`  质量闭环：未解决 P0 ${s.quality.unresolvedP0} / P1 ${s.quality.unresolvedP1}；`
      + `NOT_RUN ${s.quality.notRun} / BLOCKED ${s.quality.blocked} / SKIP ${s.quality.skip} / FLAKY ${s.quality.flaky}；`
      + `证据完整 ${s.quality.evidenceComplete === null ? '未校验' : s.quality.evidenceComplete ? '是' : '否'}；`
      + `规则 FAIL ${s.quality.ruleFail} / GAP ${s.quality.ruleGap}`)
  }
  console.log(
    `  覆盖口径：设计关联 ${coverage.requirements.linkRate}%（${coverage.requirements.linked}/${coverage.requirements.total}）｜` +
      `实现 ${coverage.cases.implementationRate}%（${coverage.cases.implemented}/${coverage.cases.total}）｜` +
      `执行 ${coverage.execution.executionRate}%（${coverage.execution.executed}/${coverage.cases.implemented}）｜` +
      `通过 ${coverage.execution.passRate}%（${coverage.execution.pass}/${coverage.execution.pass + coverage.execution.fail}）`
  )
  console.log(
    `  关键缺口：高优先级需求 ${coverage.requirements.keyTotal} 条，其中 ${coverage.requirements.keyGaps} 条无已实现用例` +
      (args.requireKeyGaps ? '（已升级为阻断）' : '')
  )

  for (const w of outcome.warns) console.warn(`  ! ${w}`)
  if (!args.quiet) {
    for (const b of outcome.blocks) console.error(`  ✗ ${b}`)
  } else if (outcome.blocks.length) {
    console.error(`  ✗ 共 ${outcome.blocks.length} 条阻断（--quiet 下省略明细）`)
  }

  // 编排器（qa-run）不靠解析 stdout 判断结论：把同一份 outcome 落成 gate.json，
  // 审批页展示的阻断项与门禁进程实际判定的是同一个对象，避免两套口径。
  if (args.out) {
    const outPath = path.resolve(ROOT, args.out)
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(
      outPath,
      `${JSON.stringify(
        {
          at: new Date().toISOString(),
          runId: manifest.runId || runId || '',
          version,
          scope,
          blocked: outcome.blocked,
          blocks: outcome.blocks,
          warns: outcome.warns,
          stats: outcome.stats,
          quality,
          workflow: workflowRun ? { task: args.task, runDir: workflowRun } : null,
          coverage: {
            requirements: {
              total: coverage.requirements.total,
              linked: coverage.requirements.linked,
              linkRate: coverage.requirements.linkRate,
              keyTotal: coverage.requirements.keyTotal,
              keyGaps: coverage.requirements.keyGaps
            },
            cases: coverage.cases,
            execution: coverage.execution
          }
        },
        null,
        2
      )}\n`,
      'utf8'
    )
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
