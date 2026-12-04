/**
 * 发布门禁的**纯判定核心**。
 *
 * 为什么要从 release-gate.mjs 里拆出来：
 *   1) 原来的判定全在 main() 里，只能通过 spawnSync 子进程间接验证。子进程被环境限制
 *      （管道不可用 / EPERM）时，selftest 会 11/11 全 FAIL，看起来像逻辑坏了，
 *      实际上一个判定都没跑到——「质量的质量」反而变成最不可测的一环。
 *   2) 纯函数可以喂任意 fixture，单测不需要真实批次目录、不需要磁盘。
 *
 * 约定：本文件**不读文件、不写文件、不退出进程**。所有 I/O 与进程控制留在 release-gate.mjs。
 * 判定口径与原实现逐条对齐，任何口径变化都必须同步 scripts/gate-unit.mjs 的断言。
 */
import { compareCaseId, idOf } from './case-id.mjs'

/** 不允许出现在发布放行清单里的分类：属于「测试自己的问题」或「环境问题」 */
export const FORBIDDEN_CATEGORIES = new Set(['test', 'harness'])

/** 这些失败类型说明故障发生在「被测产品之外」，不能当作已知产品问题放行 */
export const BLOCKING_ERROR_TYPES = new Set(['precondition', 'network', 'timeout', 'locator', 'unknown'])

/** 跳过语义 → 台账 category 的合法映射（validate-ledger 也复用这份表） */
export const SKIP_SEMANTICS = {
  'write-guard': '写操作授权守卫',
  env: '环境/账号阻塞',
  sample: '样本缺失',
  'out-of-scope': '需求/版本范围外',
  'requirement-gap': '需求缺口（入口未实现）',
  'locator-drift': '定位器漂移（阻断项）'
}

export function walkSpecs(suites, onSpec) {
  for (const suite of suites || []) {
    for (const spec of suite.specs || []) onSpec(spec)
    walkSpecs(suite.suites, onSpec)
  }
}

/** 编号是否以给定前缀之一开头（`AIA-A02` 是 `AIA-A02` 的前缀；`AIA-A0` 也会命中 A01..A09） */
function startsWithAny(id, prefixes) {
  return prefixes.some((p) => id.startsWith(p))
}

export function lastStatus(spec) {
  const results = spec.tests?.[0]?.results || []
  return results.length ? results[results.length - 1].status : ''
}

export function isFlaky(spec) {
  const statuses = (spec.tests?.[0]?.results || []).map((r) => r.status)
  return statuses.includes('failed') && statuses[statuses.length - 1] === 'passed'
}

/**
 * 失败指纹：从结果里取错误消息并归类。
 * 只按编号放行会让「已登记的断言失败」被网络超时、前置加载失败、定位器失效冒名顶替。
 *
 * 判定顺序：locator → network → timeout → precondition → assert
 * （「等待 locator」同时命中 timeout 与 locator，按 locator 计，它是更具体的故障）。
 */
export function failureDetail(spec) {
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

/**
 * 从批次结果里抽取「按用例编号归集」的事实。
 * 返回的结构是判定所需的全部数据，不含任何策略。
 *
 * @param {object} results Playwright JSON 报告
 * @param {{ idPrefixes?: string[] }} [options]
 *   idPrefixes：只在「编号以这些前缀开头」的实例上做失败判定。
 *   用途是参数化实例的重名问题——AIA-A02 按 16 个指标码展开，运行期标题都是
 *   `AIA-A02 INDEXnn ...`，编号相同。若是静默地把它们全部并进 knownDefects 放行，
 *   其中某一条真的红掉也会被当成「已登记缺陷」吞掉。因此按**编号前缀**人工认领
 *   一批实例（对参数化用例，等价于声明 instanceCount），超出认领数量的重名实例
 *   按「意外失败」计，照常阻断；数量不足则单独提示，争取往「覆盖倒退」方向收紧。
 */
export function collectFacts(results, options = {}) {
  const failures = []
  const skips = []
  const expectedFailures = []
  const noId = []
  const executedIds = new Set()
  let discovered = 0

  const prefixes = Array.isArray(options.idPrefixes) ? options.idPrefixes.filter(Boolean) : []
  /** 计入「预期失败」的剩余名额（仅对 idPrefixes 声明的编号生效） */
  const defectBudget = new Map()

  walkSpecs(results.suites, (spec) => {
    discovered += (spec.tests || []).length
    const id = idOf(spec.title || '')
    const status = lastStatus(spec)
    if (!id) noId.push(spec.title)
    else executedIds.add(id)

    if (isFlaky(spec)) {
      failures.push({ id: id || spec.title, title: spec.title, kind: 'flaky' })
      return
    }
    if (spec.ok === false) {
      // "预期失败"只能由 Playwright 的 test.fail(…)/(expect…).toFail() 产生，
      // 其结果状态是 'failed'。若 ok=false 但状态是 passed，说明调用的是 test.fail(…)
      // 却没有真失败 —— 这正是"已知缺陷被哪个修好了/或断言是空转"的形态，按意外失败处理。
      const declaredExpected = status === 'failed'
      const ownsInstances = id && declaredExpected && startsWithAny(id, prefixes)
      if (!ownsInstances) {
        failures.push({ id: id || spec.title, title: spec.title, kind: 'unexpected', ...failureDetail(spec) })
        return
      }
      const used = defectBudget.get(id) || 0
      // 未声明额度时默认为 1：一个编号只认领一个「已登记缺陷」实例。
      // 默认成 Infinity 会让同名编号的所有失败都被放行，「已知缺陷被网络超时冒名」
      // 这类攻击面立刻打开（gate-unit 有专门场景守这条）。
      const quota = options.instanceCount?.[id]
      if (used < (Number.isFinite(Number(quota)) ? Number(quota) : 1)) {
        defectBudget.set(id, used + 1)
        expectedFailures.push({ id, title: spec.title, kind: 'expected', ...failureDetail(spec) })
      } else {
        failures.push({ id, title: spec.title, kind: 'unexpected', ...failureDetail(spec) })
      }
      return
    }
    if (status === 'skipped') {
      skips.push({ id: id || spec.title, title: spec.title })
    } else if (status === 'failed') {
      /**
       * 预期失败（test.fail / expect().toFail()）：spec.ok === true 但结果状态是 failed。
       *
       * 注意：上面的 `spec.ok === false` 分支覆盖不到这里 —— ok=true 时它直接跳过，
       * 于是预期失败永远不会进入 expectedFailures，台账指纹校验、新增失败判定、
       * 「预期失败未登记为已知缺陷」三条全部失效（gate-unit 场景 7 就是靠这条守住的）。
       */
      if (id && startsWithAny(id, prefixes)) {
        const used = defectBudget.get(id) || 0
        // 未声明额度时默认为 1：一个编号只认领一个「已登记缺陷」实例。
        // 默认成 Infinity 会让同名编号的所有失败都被放行，「已知缺陷被网络超时冒名」
        // 这类攻击面立刻打开（gate-unit 有专门场景守这条）。
        const quota = options.instanceCount?.[id]
        if (used < (Number.isFinite(Number(quota)) ? Number(quota) : 1)) {
          defectBudget.set(id, used + 1)
          expectedFailures.push({ id, title: spec.title, kind: 'expected', ...failureDetail(spec) })
        } else {
          failures.push({ id, title: spec.title, kind: 'unexpected', ...failureDetail(spec) })
        }
      } else {
        expectedFailures.push({ id: id || spec.title, title: spec.title, kind: 'expected', ...failureDetail(spec) })
      }
    }
  })

  return { failures, skips, expectedFailures, noId, executedIds, discovered }
}

/**
 * 核心判定。所有输入都是普通对象，输出只含结论与文案，不做任何 I/O。
 *
 * @param {object} input
 * @param {object} input.results         Playwright JSON 报告
 * @param {object} input.manifest        批次 manifest
 * @param {object} input.knownFailures   known-failures-<version>.json
 * @param {object} input.knownSkips      known-skips-<version>.json
 * @param {object} input.required        requiredSet() 的返回值（ids:Set, problems, warnings, tag）
 * @param {string} [input.version]       本次核对的版本号
 * @param {object} [input.attachments]   { declaredPaths, realMissing, missing, total } —— 由调用方实检后传入
 * @param {Set<string>|null} [input.baselineGaps] baseline 里合法的缺口编号；null 表示无 baseline
 * @param {string[]} [input.allowBlocking] 显式豁免的阻断类跳过后缀
 * @param {string} [input.today]         YYYY-MM-DD，默认取当前日期
 */
export function evaluateGate(input) {
  const {
    results,
    manifest,
    knownFailures = {},
    knownSkips = {},
    required,
    version = '',
    attachments = { declaredPaths: [], realMissing: [], missing: 0, total: 0 },
    baselineGaps = null,
    allowBlocking = [],
    idPrefixes = [],
    instanceCount = {},
    scope = 'full',
    today = new Date().toISOString().slice(0, 10)
  } = input

  const facts = collectFacts(results, { idPrefixes, instanceCount })
  const { failures, skips, expectedFailures, noId, executedIds, discovered } = facts

  const blocks = []
  const warns = []
  const block = (msg) => blocks.push(msg)
  const warn = (msg) => warns.push(msg)

  const knownFailureMap = new Map((knownFailures.failures || []).map((x) => [x.id, x]))
  const knownDefectMap = new Map((knownFailures.knownDefects || []).map((x) => [x.id, x]))
  const knownSkipMap = new Map((knownSkips.skips || []).map((x) => [x.id, x]))

  const newFailures = failures.filter((x) => !knownFailureMap.has(x.id))
  const newSkips = skips.filter((x) => !knownSkipMap.has(x.id))
  const unexpectedNotKnownDefect = expectedFailures.filter((x) => !knownDefectMap.has(x.id))

  // ---------- 集合核对 ----------
  const expectedTests = required?.ids?.size || 0
  for (const w of required?.warnings || []) warn(w)
  for (const p of required?.problems || []) block(`必测集合配置错误：${p}`)

  /**
   * full：发布口径，必须覆盖整个必测集合，集合外用例视为套件选错。
   * targeted：一句话点测/回归口径，只对「执行到的那几条」负责。
   *   覆盖不足与集合外用例降级为提醒，但不放宽新增失败、证据、口径、失败指纹——
   *   否则「只跑一条通过」就能被当成发布证据。
   */
  const targeted = scope === 'targeted'
  if (targeted) {
    const outsideIds = [...executedIds].filter((id) => !required?.ids?.has(id)).sort(compareCaseId)
    if (!executedIds.size) {
      block('目标批次没有执行到任何用例，无法形成结论')
    } else {
      warn(`目标范围（targeted）执行 ${executedIds.size} 条，未做全量覆盖 ${expectedTests} 条；本结论不能作为发布依据`)
    }
    if (outsideIds.length) warn(`目标范围含必测集合外用例（targeted 允许）：${outsideIds.join('、')}`)
  } else if (version && !required?.tag) {
    warn(`版本 ${version} 未登记标签，跳过集合核对`)
  } else if (expectedTests > 0) {
    const missingIds = [...required.ids].filter((id) => !executedIds.has(id)).sort(compareCaseId)
    if (missingIds.length) {
      block(`必测用例未执行 ${missingIds.length}/${expectedTests} 条：${missingIds.join('、')}`)
    }
    const unexpectedIds = [...executedIds].filter((id) => !required.ids.has(id)).sort(compareCaseId)
    if (unexpectedIds.length) {
      block(`本批次出现必测集合之外的用例（套件选错？）：${unexpectedIds.join('、')}`)
    }
  }

  // ---------- 结果可信度 ----------
  const globalErrors = Array.isArray(results.errors) ? results.errors : []
  if (globalErrors.length) {
    const sample = globalErrors
      .slice(0, 3)
      .map((e) => String(e.message || e || '').split('\n')[0].slice(0, 160))
      .join('；')
    block(`报告存在全局错误 ${globalErrors.length} 条，结果不可信：${sample}`)
  }
  if (!manifest.baseUrl) block('manifest 缺少 baseUrl')
  if (manifest.version && version && String(manifest.version) !== String(version)) {
    block(`批次版本与清单版本不一致：manifest=${manifest.version}，本次核对=${version}`)
  }
  const accounted = Number(manifest.accounted || 0)
  if (discovered !== accounted) block(`统计口径不一致：discovered=${discovered}, accounted=${accounted}`)
  if (noId.length) block(`有 ${noId.length} 条用例标题无法解析编号：${noId.slice(0, 3).join(' / ')}`)
  if (Number(manifest.stats?.flaky || 0) > 0) block(`存在 flaky ${manifest.stats.flaky}`)
  if (Number(manifest.stats?.unexpected || 0) !== failures.filter((x) => x.kind === 'unexpected').length) {
    block(
      `unexpected 统计与解析结果不一致：stats=${manifest.stats?.unexpected || 0}, ` +
        `parsed=${failures.filter((x) => x.kind === 'unexpected').length}`
    )
  }
  if (Number(manifest.stats?.skipped || 0) !== skips.length) {
    block(`skipped 统计与解析结果不一致：stats=${manifest.stats?.skipped || 0}, parsed=${skips.length}`)
  }

  // ---------- 证据完整性 ----------
  const declaredPaths = Array.isArray(attachments.declaredPaths) ? attachments.declaredPaths : []
  const realMissing = Array.isArray(attachments.realMissing) ? attachments.realMissing : []
  const attachmentTotal = declaredPaths.length || Number(attachments.total || 0)
  const attachmentMissing = declaredPaths.length ? realMissing.length : Number(attachments.missing || 0)
  if (attachmentMissing > 0) block(`附件缺失 ${attachmentMissing}/${attachmentTotal}`)
  if (declaredPaths.length && Number(manifest.attachments?.missing || 0) !== realMissing.length) {
    block(
      `manifest 自报附件缺失 ${manifest.attachments?.missing || 0} 与实检 ${realMissing.length} 不一致（证据目录被移动或清理？）`
    )
  }
  if (!declaredPaths.length && attachmentTotal > 0) {
    block(`manifest 未记录附件路径，${attachmentTotal} 个附件无法核验（批次归档不完整）`)
  }

  // ---------- 失败指纹 ----------
  const fingerprintProblems = []
  for (const f of [...failures, ...expectedFailures]) {
    const item = knownFailureMap.get(f.id) || knownDefectMap.get(f.id)
    if (!item) continue // 未登记的由「新增失败 / 预期失败未登记」单独拦截
    if (!item.checkpoint || !item.errorType) fingerprintProblems.push(`${f.id} 未登记 checkpoint/errorType`)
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
  for (const p of fingerprintProblems) block(`失败指纹校验：${p}`)

  // ---------- 阻断类跳过 ----------
  const allow = new Set(allowBlocking.map((s) => String(s).trim()).filter(Boolean))
  const blockingSkips = skips.filter((s) => {
    const item = knownSkipMap.get(s.id)
    return item && (String(item.category || '').toLowerCase() === 'locator-drift' || item.blocking === true)
  })
  const unallowedBlocking = blockingSkips.filter((s) => !allow.has(s.id))
  const waivedBlocking = blockingSkips.filter((s) => allow.has(s.id))
  if (waivedBlocking.length) {
    warn(`显式豁免阻断项：${waivedBlocking.map((x) => x.id).join('、')}（本轮不计阻断，必须在本版本内消除）`)
  }
  if (unallowedBlocking.length) {
    block(
      `阻断类跳过未消除：${unallowedBlocking.map((x) => x.id).join('、')}` +
        `（定位器失效/前置失败必须修，确需临时放过用 --allow-blocking 显式豁免）`
    )
  }

  // ---------- 台账纪律 ----------
  const expired = []
  for (const item of [...(knownFailures.failures || []), ...(knownFailures.knownDefects || [])]) {
    if (item.expires && item.expires < today) expired.push(`${item.id}（到期 ${item.expires}）`)
  }
  if (expired.length) block(`已知问题清单已过期：${expired.join('；')}`)

  const policyViolations = []
  for (const item of [...(knownFailures.failures || []), ...(knownFailures.knownDefects || [])]) {
    const category = String(item.category || '').toLowerCase()
    if (FORBIDDEN_CATEGORIES.has(category)) policyViolations.push(`known-failures ${item.id}（category=${item.category}）`)
  }
  for (const item of knownSkips.skips || []) {
    const category = String(item.category || '').toLowerCase()
    if (FORBIDDEN_CATEGORIES.has(category)) policyViolations.push(`known-skips ${item.id}（category=${item.category}）`)
  }
  if (policyViolations.length) {
    block(`清单中出现 test/harness 分类，此类问题必须修用例/修环境，不许登记放行：${policyViolations.join('；')}`)
  }

  const danglingGaps = []
  const gapItems = [...(knownFailures.failures || []), ...(knownFailures.knownDefects || [])]
  if (baselineGaps) {
    for (const item of gapItems) {
      if (item.gap && !baselineGaps.has(item.gap)) danglingGaps.push(`${item.id} → ${item.gap}`)
    }
  } else {
    warn('未找到 baseline，跳过缺口编号校验')
  }
  if (danglingGaps.length) block(`清单引用了 baseline 中不存在的缺口编号：${danglingGaps.join('；')}`)

  if (newFailures.length) block(`新增失败 ${newFailures.length} 条：${newFailures.map((x) => x.id).join('、')}`)
  if (newSkips.length) block(`新增跳过 ${newSkips.length} 条：${newSkips.map((x) => x.id).join('、')}`)
  if (unexpectedNotKnownDefect.length) {
    block(`预期失败未登记为已知缺陷：${unexpectedNotKnownDefect.map((x) => x.id).join('、')}`)
  }

  // ---------- 清理提示（不阻断） ----------
  const clearedFailures = [...knownFailureMap.keys()].filter((id) => !failures.some((x) => x.id === id))
  if (clearedFailures.length) warn(`清单中的失败已不在本批次：${clearedFailures.join('、')}（可从 known-failures 清理）`)
  const clearedSkips = [...knownSkipMap.keys()].filter((id) => !skips.some((x) => x.id === id))
  if (clearedSkips.length) warn(`清单中的跳过已不在本批次：${clearedSkips.join('、')}（可从 known-skips 清理）`)
  const clearedDefects = [...knownDefectMap.keys()].filter((id) => !expectedFailures.some((x) => x.id === id))
  if (clearedDefects.length) warn(`已知缺陷本批次未以预期失败出现：${clearedDefects.join('、')}（可能已修复）`)

  return {
    verdict: blocks.length ? 'BLOCK' : 'PASS',
    blocked: blocks.length > 0,
    blocks,
    warns,
    stats: {
      scope,
      discovered,
      accounted,
      executed: executedIds.size,
      expectedTests,
      knownFailures: knownFailureMap.size,
      knownDefects: knownDefectMap.size,
      knownSkips: knownSkipMap.size,
      unexpected: failures.filter((x) => x.kind === 'unexpected').length,
      expectedFailures: expectedFailures.length,
      skipped: skips.length,
      flaky: failures.filter((x) => x.kind === 'flaky').length,
      attachments: { total: attachmentTotal, missing: attachmentMissing }
    }
  }
}
