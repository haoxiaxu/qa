/**
 * 发布门禁：只允许 docs/known-failures.json 与 docs/known-skips.json 清单内的已知问题。
 *
 * 用法：
 *   node scripts/release-gate.mjs                          # 检查最新批次（默认 1.8.1 清单）
 *   node scripts/release-gate.mjs --run 20261127-084217    # 检查指定批次
 *   node scripts/release-gate.mjs --version 1.8.0          # 用 docs/known-*-1.8.0.json
 *   node scripts/release-gate.mjs --results reports/runs/<id>/results.json
 *
 * 阻断条件：
 *   - 新失败（!spec.ok 且不在 known-failures）
 *   - 新跳过（skipped 且不在 known-skips）
 *   - **清单里出现 category=test/harness**（自己的用例缺陷、环境问题不许洗成产品缺口）
 *   - flaky > 0
 *   - 附件缺失、discovered/accounted 不一致、manifest 缺 baseUrl
 *   - 清单项过期
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareCaseId, idOf } from './lib/case-id.mjs'
import { requiredSet } from './lib/required-set.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TODAY = new Date().toISOString().slice(0, 10)

/** 不允许出现在发布放行清单里的分类：属于「测试自己的问题」或「环境问题」，必须修用例/修环境，不能靠清单盖住 */
const FORBIDDEN_CATEGORIES = new Set(['test', 'harness'])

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

/**
 * 失败指纹：从结果里取错误消息并归类。
 * 为什么必须分类：只按编号放行会让「已登记的断言失败」被网络超时、前置加载失败、
 * 定位器失效冒名顶替，清单就从「已知问题」变成了万能通行证。
 *
 * 判定顺序：locator → network → timeout → precondition → assert
 * （「等待 locator」同时命中 timeout 与 locator，按 locator 计，它是更具体的故障）。
 */
function failureDetail(spec) {
  const results = spec.tests?.[0]?.results || []
  const last = results[results.length - 1] || {}
  const err = last.error || {}
  const message = String(err.message || '')
  const stack = String(err.stack || '')
  let errorType = 'assert'
  if (/locator|strict mode violation|resolved to 0 elements|element is not|element\(s\) not found/i.test(message)) {
    errorType = 'locator'
  } else if (/net::|ECONNREFUSED|ENOTFOUND|socket hang up|fetch failed|ERR_CONNECTION/i.test(message)) {
    errorType = 'network'
  } else if (/TimeoutError|Timeout .* exceeded|Timed out|waiting for/i.test(message)) {
    errorType = 'timeout'
  } else if (/beforeEach|beforeAll|global setup|fixture/i.test(stack)) {
    errorType = 'precondition'
  } else if (!message) {
    errorType = 'unknown'
  }
  return { message: message.split('\n')[0].slice(0, 240), errorType }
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
    console.log(
      '用法: node scripts/release-gate.mjs [--run <RUN_ID>] [--version <x.y.z>] ' +
        '[--results <results.json>] [--failures <json>] [--skips <json>]'
    )
    return 0
  }

  const runId = args.run || ''
  const suffix = args.version ? `-${args.version}` : ''
  const failuresPath = path.resolve(ROOT, args.failures || `docs/known-failures${suffix}.json`)
  const skipsPath = path.resolve(ROOT, args.skips || `docs/known-skips${suffix}.json`)
  const knownFailures = readJson(failuresPath, '已知失败清单')
  const knownSkips = readJson(skipsPath, '已知跳过清单')

  /**
   * 必测用例集合：从 spec 源码 + 版本标签推导，不再用手填数字。
   * --version 同时决定「读哪份清单」和「核哪组用例集合」，两者绑定在同一处。
   */
  const version = args.version || knownFailures.version || ''
  const required = requiredSet(ROOT, version, knownFailures, knownSkips)
  const expectedTests = required.ids.size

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
  /** 本批次实际执行到的编号（无论结果） */
  const executedIds = new Set()
  let discovered = 0

  walk(results.suites, (spec) => {
    discovered += (spec.tests || []).length
    const id = idOf(spec.title)
    const status = lastStatus(spec)
    if (!id) noId.push(spec.title)
    else executedIds.add(id)
    if (isFlaky(spec)) {
      failures.push({ id: id || spec.title, title: spec.title, kind: 'flaky' })
      return
    }
    if (spec.ok === false) failures.push({ id: id || spec.title, title: spec.title, kind: 'unexpected', ...failureDetail(spec) })
    else if (status === 'skipped') skips.push({ id: id || spec.title, title: spec.title })
    else if (status === 'failed') expectedFailures.push({ id: id || spec.title, title: spec.title, kind: 'expected', ...failureDetail(spec) })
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

  // 清单纪律：已登记但分类为 test/harness 的条目，说明是我们自己的用例缺陷或环境问题，
  // 不许靠清单洗白放行。必须修用例或修环境，把它从清单里删掉。
  const policyViolations = []
  for (const item of [...(knownFailures.failures || []), ...(knownFailures.knownDefects || [])]) {
    const category = String(item.category || '').toLowerCase()
    if (FORBIDDEN_CATEGORIES.has(category)) {
      policyViolations.push(`known-failures ${item.id}（category=${item.category}）`)
    }
  }
  for (const item of knownSkips.skips || []) {
    const category = String(item.category || '').toLowerCase()
    if (FORBIDDEN_CATEGORIES.has(category)) {
      policyViolations.push(`known-skips ${item.id}（category=${item.category}）`)
    }
  }

  // 例外项必须绑定失败指纹：检查点、错误类型、适用版本、期限。
  // 为什么：只按编号放行时，「已知 EC-01 业务断言失败」变成网络超时也照样 PASS，
  // 例外清单就从「已知问题」退化成万能通行证。
  const BLOCKING_ERROR_TYPES = new Set(['precondition', 'network', 'timeout', 'locator', 'unknown'])
  const fingerprintProblems = []
  for (const f of [...failures, ...expectedFailures]) {
    const item = knownFailureMap.get(f.id) || knownDefectMap.get(f.id)
    if (!item) continue // 未登记的由「新增失败 / 预期失败未登记」单独拦截
    if (!item.checkpoint || !item.errorType) {
      fingerprintProblems.push(`${f.id} 未登记 checkpoint/errorType`)
    }
    if (BLOCKING_ERROR_TYPES.has(f.errorType)) {
      fingerprintProblems.push(`${f.id} 失败类型=${f.errorType}（前置/网络/超时/定位器），不允许作为已知问题放行`)
    }
    if (item.errorType && item.errorType !== f.errorType) {
      fingerprintProblems.push(`${f.id} 失败类型漂移：登记 ${item.errorType}，实际 ${f.errorType}`)
    }
    if (item.signature) {
      let re = null
      try {
        re = new RegExp(item.signature)
      } catch {
        fingerprintProblems.push(`${f.id} signature 不是合法正则`)
      }
      if (re && !re.test(f.message)) {
        fingerprintProblems.push(`${f.id} 失败原因与登记不符（signature 未命中 ${item.signature}）`)
      }
    }
    if (item.version && version && item.version !== version) {
      fingerprintProblems.push(`${f.id} 版本错配：登记 ${item.version}，本次 ${version}`)
    }
  }

  // 定位器/阻断类跳过必须在本版本内修完，不能靠「登记后跳过」放行；
  // 确需临时放过，用 --allow-blocking ID,ID 显式豁免，豁免会打印在结论里。
  const allowBlocking = new Set(
    String(args.allowBlocking || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  )
  const blockingSkips = skips.filter((s) => {
    const item = knownSkipMap.get(s.id)
    return item && (String(item.category || '').toLowerCase() === 'locator-drift' || item.blocking === true)
  })
  const unallowedBlocking = blockingSkips.filter((s) => !allowBlocking.has(s.id))
  const waivedBlocking = blockingSkips.filter((s) => allowBlocking.has(s.id))
  if (waivedBlocking.length) {
    warn(`显式豁免阻断项：${waivedBlocking.map((x) => x.id).join('、')}（本轮不计阻断，必须在本版本内消除）`)
  }

  const stats = manifest.stats || {}
  const accounted = Number(manifest.accounted || 0)

  /**
   * 附件不能只看 manifest 自报。manifest 是执行时写的快照，批次目录被清理后
   * 「missing: 0」仍然是 0——评审抓到的正是这一点。这里按 manifest 记录的路径逐个实检。
   */
  const declaredPaths = Array.isArray(manifest.attachments?.paths) ? manifest.attachments.paths : []
  const realMissing = declaredPaths.filter((p) => {
    const abs = path.isAbsolute(p) ? p : path.join(ROOT, p)
    return !fs.existsSync(abs)
  })
  const attachmentTotal = declaredPaths.length || Number(manifest.attachments?.total || 0)
  const attachmentMissing = declaredPaths.length ? realMissing.length : Number(manifest.attachments?.missing || 0)

  let blocked = false
  console.log(`Release gate · 批次 ${manifest.runId || runId || '-'}`)
  console.log(`  结果：${path.relative(ROOT, resultsPath)}`)
  console.log(`  清单：${path.relative(ROOT, failuresPath)} / ${path.relative(ROOT, skipsPath)}`)
  console.log(`  版本：${version || '(未指定)'}｜必测集合 ${required.tag || '-'} 共 ${expectedTests} 条，本批次执行到 ${executedIds.size} 条`)
  console.log(
    `  发现 ${discovered}，统计 ${accounted}；通过（含预期失败）${stats.expected || 0}，` +
      `意外失败 ${stats.unexpected || 0}，跳过 ${stats.skipped || 0}，flaky ${stats.flaky || 0}`
  )
  console.log(`  已知失败 ${failures.filter((x) => x.kind === 'unexpected').length}/${knownFailureMap.size}；` +
    `已知缺陷 ${expectedFailures.length}/${knownDefectMap.size}；已知跳过 ${skips.length}/${knownSkipMap.size}`)
  console.log(`  附件 ${attachmentTotal}，缺失 ${attachmentMissing}`)

  // 集合校验（替代原来的「只比数量」）：
  // 1) 清单/集合配置本身必须自洽；2) 本批次必须真的执行到每一条必测用例；
  // 3) 批次里不该出现必测集合之外的编号（错套件）；4) 全局错误必须拦截。
  for (const w of required.warnings || []) warn(w)
  if (required.problems.length) {
    blocked = true
    for (const p of required.problems) fail(`必测集合配置错误：${p}`)
  }

  if (version && !required.tag) {
    warn(`版本 ${version} 未登记标签，跳过集合核对`)
  } else if (expectedTests > 0) {
    const missingIds = [...required.ids].filter((id) => !executedIds.has(id)).sort(compareCaseId)
    if (missingIds.length) {
      blocked = true
      fail(`必测用例未执行 ${missingIds.length}/${expectedTests} 条：${missingIds.join('、')}`)
    }
    const unexpectedIds = [...executedIds].filter((id) => !required.ids.has(id)).sort(compareCaseId)
    if (unexpectedIds.length) {
      blocked = true
      fail(`本批次出现必测集合之外的用例（套件选错？）：${unexpectedIds.join('、')}`)
    }
  }

  // 全局错误：results.errors 非空说明配置/全局 setup 失败，此时「全绿」没有意义
  const globalErrors = Array.isArray(results.errors) ? results.errors : []
  if (globalErrors.length) {
    blocked = true
    const sample = globalErrors
      .slice(0, 3)
      .map((e) => String(e.message || e || '').split('\n')[0].slice(0, 160))
      .join('；')
    fail(`报告存在全局错误 ${globalErrors.length} 条，结果不可信：${sample}`)
  }

  if (!manifest.baseUrl) {
    blocked = true
    fail('manifest 缺少 baseUrl')
  }
  if (manifest.version && version && String(manifest.version) !== String(version)) {
    blocked = true
    fail(`批次版本与清单版本不一致：manifest=${manifest.version}，本次核对=${version}`)
  }
  if (discovered !== accounted) {
    blocked = true
    fail(`统计口径不一致：discovered=${discovered}, accounted=${accounted}`)
  }
  if (attachmentMissing > 0) {
    blocked = true
    fail(`附件缺失 ${attachmentMissing}/${attachmentTotal}`)
  }
  if (declaredPaths.length && Number(manifest.attachments?.missing || 0) !== realMissing.length) {
    blocked = true
    fail(
      `manifest 自报附件缺失 ${manifest.attachments?.missing || 0} 与实检 ${realMissing.length} 不一致（证据目录被移动或清理？）`
    )
  }
  if (!declaredPaths.length && attachmentTotal > 0) {
    blocked = true
    fail(`manifest 未记录附件路径，${attachmentTotal} 个附件无法核验（批次归档不完整）`)
  }
  if (fingerprintProblems.length) {
    blocked = true
    for (const p of fingerprintProblems) fail(`失败指纹校验：${p}`)
  }
  if (unallowedBlocking.length) {
    blocked = true
    fail(
      `阻断类跳过未消除：${unallowedBlocking.map((x) => x.id).join('、')}` +
        `（定位器失效/前置失败必须修，确需临时放过用 --allow-blocking 显式豁免）`
    )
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
  if (policyViolations.length) {
    blocked = true
    fail(
      `清单中出现 test/harness 分类，此类问题必须修用例/修环境，不许登记放行：${policyViolations.join('；')}`
    )
  }
  // 台账完整性：清单里引用的 gap 必须在 baseline 的 gaps 里真实存在，
  // 否则「缺口编号」只是一串没人能追溯的字面量。
  const danglingGaps = []
  const baselinePath = path.join(ROOT, 'docs', 'baseline', args.version ? `${args.version}.json` : '1.8.0.json')
  if (fs.existsSync(baselinePath)) {
    try {
      const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
      const known = new Set(Object.keys(baseline.gaps || {}))
      for (const item of [...(knownFailures.failures || []), ...(knownFailures.knownDefects || [])]) {
        if (item.gap && !known.has(item.gap)) danglingGaps.push(`${item.id} → ${item.gap}`)
      }
    } catch (err) {
      blocked = true
      fail(`baseline 解析失败：${err instanceof Error ? err.message : String(err)}`)
    }
  } else {
    warn(`未找到 baseline（${path.relative(ROOT, baselinePath)}），跳过缺口编号校验`)
  }
  if (danglingGaps.length) {
    blocked = true
    fail(`清单引用了 baseline 中不存在的缺口编号：${danglingGaps.join('；')}`)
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
