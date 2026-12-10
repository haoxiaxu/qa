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

export const squeeze = (value) => String(value ?? '').replace(/[\s\u3000]+/g, '').trim()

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
    equivalence: readJson(path.join(goldDir, 'equivalence.json'))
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
    // 可选：真实执行结果与人工接受缺口。离线 CI 没有它们，规则结论只能是 NOT_RUN。
    results: readJson(path.join(outputDir, 'results.json'), { optional: true }),
    accepted: readJson(path.join(outputDir, 'accepted.json'), { optional: true })
  }
  const missing = Object.entries(output).filter(([, value]) => value === null).map(([key]) => key)
  return { sampleId, document, index, gold, output, missing, outputDir }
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
    models }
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

/** 匹配结果：命中的 gold→gen、未命中的 gold、未被使用的 gen、错误合并。 */
export function matchGold(goldKeys = [], equivalence = {}, genIds = []) {
  const forward = invertEquivalence(equivalence)
  const known = new Set(genIds.map(String))
  const matched = new Map()
  const missing = []
  const usage = new Map()
  for (const goldKey of goldKeys) {
    const candidates = (forward.get(goldKey) || []).filter((id) => known.has(id))
    if (!candidates.length) { missing.push(goldKey); continue }
    matched.set(goldKey, candidates[0])
    usage.set(candidates[0], (usage.get(candidates[0]) || 0) + 1)
  }
  const merged = [...usage.entries()].filter(([, count]) => count > 1).map(([id, count]) => ({ id, goldKeys: count }))
  const used = new Set(matched.values())
  const extra = [...known].filter((id) => !used.has(id))
  return { matched, missing, extra, merged }
}
