/**
 * 评测数据归一化：把「标准答案」与「候选输出」都收敛成同一套可比较的结构。
 *
 * 三条原则：
 *   1. 只做结构归一，不做语义猜测。语义等价一律由人工标注的 equivalence.json 决定，
 *      不在这里用相似度或模型打分替代——那等于让被测方给自己判卷。
 *   2. 缺文件不等于零分。缺 rules.json 要报「样本输出缺失」，而不是悄悄算成 0 条规则
 *      让 Precision 变成 1.0。
 *   3. 不读正式生产数据。这里只读 eval/datasets 下的文件，绝不碰 reports/workflows。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const squeeze = (value) => String(value ?? '').replace(/[\s\u3000]+/g, '').trim()

/**
 * 候选输出的必需文件。缺任何一个都不能进入指标计算——缺 rules.json 会被读成
 * 「0 条规则」，Precision 分母为 0 直接变 null，报告上看起来只是「未测」，
 * 实际上是把「没有产出」伪装成「没有错误」。能力缺口同理：没有缺口也要有空数组。
 *
 * results.json / accepted.json 不在必需列表里：离线 CI 没有真实执行，
 * 缺它们按「未执行」和「无人接受缺口」处理，而不是判失败。
 */
export const REQUIRED_OUTPUT_FILES = Object.freeze([
  'index.json', 'rules.json', 'plan.json', 'coverage-plan.json', 'coverage-map.json', 'models.json', 'capability-gaps.json'
])

/** 数据集指纹与候选输出指纹分开：混成一个，改候选输出也会让「同一份题」被判定为换题。 */
export function hashFiles(files = []) {
  return createHash('sha256').update(files.map(([name, buffer]) => {
    const body = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer))
    return `${name}:${createHash('sha256').update(body).digest('hex')}`
  }).join('\n')).digest('hex')
}

/** 收集某个目录下的文件（相对路径排序，保证跨机器稳定）。 */
export function collectFiles(base, { extensions = ['.json'], skip = [] } = {}) {
  const files = []
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name)
      const rel = path.relative(base, full).replaceAll('\\', '/')
      if (skip.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) continue
      const stat = fs.statSync(full)
      if (stat.isDirectory()) walk(full)
      else if (!extensions.length || extensions.some((ext) => name.endsWith(ext))) files.push([rel, fs.readFileSync(full)])
    }
  }
  walk(base)
  return files
}

export function readJson(file, { optional = false } = {}) {
  if (!fs.existsSync(file)) {
    if (optional) return null
    throw new Error(`评测输入缺失：${file}`)
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`评测输入不是合法 JSON：${file}（${error.message}）`)
  }
}

/** 数据集根目录：eval/datasets/<datasetVersion>。 */
export function datasetRoot(root, datasetVersion) {
  return path.join(root, 'eval', 'datasets', datasetVersion)
}

/**
 * 一个样本的完整输入。
 * cases/<id>/ 放文档与索引（评测输入），expected/<id>/ 放人工标准答案，
 * outputs/<run>/<id>/ 放该次运行记录下来的真实产出。
 */
export function loadSample({ root, datasetVersion, sampleId, runId }) {
  const base = datasetRoot(root, datasetVersion)
  const inputDir = path.join(base, 'cases', sampleId)
  const goldDir = path.join(base, 'expected', sampleId)
  const outputDir = path.join(base, 'outputs', runId, sampleId)
  const document = readJson(path.join(inputDir, 'document.json'))
  const index = readJson(path.join(inputDir, 'index.json'))
  const gold = {
    rules: readJson(path.join(goldDir, 'expected-rules.json')),
    plan: readJson(path.join(goldDir, 'expected-plan.json')),
    cases: readJson(path.join(goldDir, 'expected-cases.json')),
    gaps: readJson(path.join(goldDir, 'expected-gaps.json')),
    equivalence: readJson(path.join(goldDir, 'equivalence.json')),
    // 多模态样本的人工证据标准答案（OCR 文本、应判 unresolved 的图片）。纯文本样本没有这份文件。
    evidence: readJson(path.join(goldDir, 'expected-evidence.json'), { optional: true })
  }
  const output = {
    // 范围划分结果也属于候选产出：cases/<id>/index.json 是人工确认的标准答案，
    // 候选的 index.json 必须放在 outputs 下，否则「自己和自己比」永远是满分。
    index: readJson(path.join(outputDir, 'index.json'), { optional: true }),
    rules: readJson(path.join(outputDir, 'rules.json'), { optional: true }),
    plan: readJson(path.join(outputDir, 'plan.json'), { optional: true }),
    coverage: readJson(path.join(outputDir, 'coverage-plan.json'), { optional: true }),
    coverageMap: readJson(path.join(outputDir, 'coverage-map.json'), { optional: true }),
    models: readJson(path.join(outputDir, 'models.json'), { optional: true }),
    gaps: readJson(path.join(outputDir, 'capability-gaps.json'), { optional: true }),
    // 多模态证据：候选输出必须能说清「这条规则出自哪张图/哪段文字」。缺失时按「无证据」处理。
    evidence: readJson(path.join(outputDir, 'evidence.json'), { optional: true }),
    // 可选：人工修订记录（U9）。缺失时 humanRevisionRate 记 null，而不是 0。
    revisions: readJson(path.join(outputDir, 'revisions.json'), { optional: true }),
    // 可选：真实执行结果与人工接受缺口。离线 CI 没有它们，规则结论只能是 NOT_RUN。
    results: readJson(path.join(outputDir, 'results.json'), { optional: true }),
    accepted: readJson(path.join(outputDir, 'accepted.json'), { optional: true })
  }
  const missing = Object.entries(output).filter(([, value]) => value === null).map(([key]) => key)
  const missingFiles = REQUIRED_OUTPUT_FILES.filter((file) => !fs.existsSync(path.join(outputDir, file)))
  return { sampleId, document, index, gold, output, missing, missingFiles, outputDir }
}

/**
 * 运行清单：候选输出是谁、用哪个模型、哪一版 Prompt、从哪个提交跑出来的。
 *
 * 以前评测从**当前仓库**读 Prompt 版本，于是「历史输出」被盖上今天的版本号——
 * 换个模型或改一版提示词，报告里仍然写着同样的来源，事后无法判断指标变化的原因。
 */
export function loadRunManifest({ root, datasetVersion, runId }) {
  const file = path.join(datasetRoot(root, datasetVersion), 'outputs', runId, 'run-manifest.json')
  if (!fs.existsSync(file)) return { manifest: null, file, problems: [`缺少运行清单 run-manifest.json：无法证明 ${runId} 的模型与 Prompt 版本`] }
  const manifest = readJson(file)
  const problems = []
  for (const field of ['runId', 'datasetVersion', 'provider', 'model', 'promptVersions']) {
    if (manifest?.[field] === undefined || manifest?.[field] === null || manifest?.[field] === '') problems.push(`运行清单缺少 ${field}`)
  }
  for (const stage of ['scope', 'rules', 'planner', 'generator']) {
    if (!manifest?.promptVersions?.[stage]) problems.push(`运行清单缺少 promptVersions.${stage}`)
  }
  if (manifest?.runId && manifest.runId !== runId) problems.push(`运行清单 runId=${manifest.runId} 与目标 run ${runId} 不一致`)
  if (manifest?.datasetVersion && datasetVersion && manifest.datasetVersion !== datasetVersion) {
    problems.push(`运行清单 datasetVersion=${manifest.datasetVersion} 与数据集 ${datasetVersion} 不一致`)
  }
  return { manifest, file, problems }
}

/** 归一化候选输出：缺文件时用空结构 + missing 标记，调用方据此报「输出缺失」。 */
export function normalizeOutput(output = {}) {
  const rules = Array.isArray(output.rules?.rules) ? output.rules.rules : []
  const plan = output.plan && Array.isArray(output.plan.scenarios) ? output.plan.scenarios : []
  const coverage = Array.isArray(output.coverage?.rules) ? output.coverage.rules : []
  const mapCases = output.coverageMap?.cases && typeof output.coverageMap.cases === 'object' ? output.coverageMap.cases : {}
  const models = Array.isArray(output.models) ? output.models : []
  const gaps = Array.isArray(output.gaps?.gaps) ? output.gaps.gaps : []
  const caseOf = new Map(models.map((item) => [String(item.id || ''), item]))
  const cases = Object.entries(mapCases).map(([caseId, entry]) => {
    const model = caseOf.get(caseId) || {}
    return {
      id: caseId,
      scenarioId: String(entry?.scenarioId || ''),
      assertType: String(entry?.assertType || model.assert?.type || ''),
      reqs: Array.isArray(model.reqs) ? model.reqs.map(String) : [],
      steps: Array.isArray(model.steps) ? model.steps : [],
      expected: Array.isArray(model.expected) ? model.expected : [],
      // 预期 → 规则归属：这是规则级追溯的唯一来源，缺它就是「映射不真实」。
      declared: Object.fromEntries(Object.entries(entry?.expected || {}).map(([expectedId, value]) => [
        expectedId, { check: String(value?.check || ''), ruleId: String(value?.ruleId || ''), ref: value?.ref, pred: value?.pred, value: value?.value }]))
    }
  })
  return { rules, scenarios: plan, ruleGaps: Array.isArray(output.plan?.ruleGaps) ? output.plan.ruleGaps : [],
    coverage, mapCases, cases, gaps, results: output.results?.cases || {}, accepted: output.accepted?.accepted || {},
    models, revisions: output.revisions ?? null,
    // 证据缺失时不是空数组而是 null：空数组会被读成「一张图都没有」，从而把覆盖率算成 null 或满分。
    evidence: output.evidence && Array.isArray(output.evidence.items) ? output.evidence : null }
}

/**
 * 人工等价关系：goldKey → [候选编号]。
 * 允许一个标准答案对应多个候选（重复生成），也允许一个候选对应多个标准答案（错误合并），
 * 这两种情况分别记为 duplicate 与 merged，都算质量缺陷，不能被「匹配上了」掩盖。
 */
export function invertEquivalence(map = {}) {
  const forward = new Map()
  for (const [goldKey, ids] of Object.entries(map || {})) {
    forward.set(goldKey, (Array.isArray(ids) ? ids : [ids]).map(String).filter(Boolean))
  }
  return forward
}

/**
 * 严格一对一匹配。
 *
 * 旧实现按「标准规则 → 第一个候选」直接命中，同一个候选可以被两条标准规则重复使用。
 * 于是一条把两条规则合并成一条的输出拿到了 P=1 / R=1 —— 错误合并没有代价，
 * 而这正是最危险的一类错误：审核表上规则齐全，实际只验了一件事。
 *
 * 现在的口径：
 *   - 一个候选只能作为**一条**标准规则的有效命中；
 *   - 被多条标准规则同时认领的候选记为「错误合并」，不构成任何一条的有效命中
 *     （Precision 与 Recall 同时下降，合并无法靠另一条规则补分）；
 *   - 一条标准规则等价到多个候选时，除第一个外的候选记为「重复生成」。
 */
export function matchGold(goldKeys = [], equivalence = {}, genIds = []) {
  const forward = invertEquivalence(equivalence)
  const known = new Set(genIds.map(String))
  const claims = new Map()
  for (const goldKey of goldKeys) {
    for (const id of (forward.get(goldKey) || []).filter((candidate) => known.has(candidate))) {
      if (!claims.has(id)) claims.set(id, [])
      claims.get(id).push(goldKey)
    }
  }
  const matched = new Map()
  const missing = []
  const duplicates = []
  for (const goldKey of goldKeys) {
    const candidates = (forward.get(goldKey) || []).filter((id) => known.has(id))
    if (!candidates.length) { missing.push(goldKey); continue }
    if (candidates.length > 1) duplicates.push({ goldKey, ids: candidates.slice(1) })
    // 唯一认领才算命中：任何被两条以上标准规则认领的候选，归属不明，一律不算。
    const unique = candidates.filter((id) => (claims.get(id) || []).length === 1)
    if (unique.length) matched.set(goldKey, unique[0])
    else missing.push(goldKey)
  }
  const mergedDetail = [...claims.entries()].filter(([, keys]) => keys.length > 1)
    .map(([id, keys]) => ({ id, goldKeys: keys }))
  const used = new Set(matched.values())
  const extra = [...known].filter((id) => !used.has(id))
  return {
    matched, missing, extra, duplicates,
    mergedDetail,
    merged: mergedDetail.map((item) => ({ id: item.id, goldKeys: item.goldKeys, count: item.goldKeys.length }))
  }
}
