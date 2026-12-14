/**
 * 评测指标：纯函数，输入是归一化后的「标准答案 + 候选输出」，输出是可比较的数字与证据。
 *
 * 为什么把结构指标和语义指标分开：
 *   所有 JSON 都能通过 schema 校验，不代表业务规则抽对了。把 schemaValidRate 和
 *   ruleF1 混成一个总分，最容易出现「100 分但用例没用」的结论。这里分组统计，
 *   summary 里分别给出 structure / semantic，谁也不许替谁背书。
 *
 * 为什么指标定义要带版本号：
 *   改公式（比如把分母从「全部规则」换成「可执行规则」）能让分数凭空变好看。
 *   METRICS_VERSION 参与 Baseline 对比，口径一变就拒绝比较，必须人工重建基准。
 */
import { matchGold, squeeze, REQUIRED_OUTPUT_FILES } from './normalize.mjs'
import { verifyAssertionMappings } from './verify.mjs'
import { ruleVerdicts } from '../../scripts/workflow/trace.mjs'
import { EXPECT_PREDICATES, PAGE_REF } from '../../config/expects.mjs'
import { UI_REFS } from '../../config/ui-contract.mjs'
import { ORACLE_NAMES } from '../../config/oracles.mjs'
import { VERIFY_KINDS } from '../../src/domain/case-model.mjs'

/** 指标口径版本：改任何公式都必须 bump，否则 Baseline 对比会静默失真。 */
export const METRICS_VERSION = '2026-12-13.1'

const WEAK_PREDICATES = new Set(['visible', 'hidden', 'textContains', 'hasText', 'urlContains'])
const MODULE_PREFIX = { AI助手: 'AI', 成果集市: 'MARKET', 成果推广: 'PROMOTION', AI: 'AI', MARKET: 'MARKET', PROMOTION: 'PROMOTION' }
const MODULE_PAGES = { AI: ['assistant'], MARKET: ['market', 'detail'], PROMOTION: ['promotion', 'activity'] }

/**
 * 指标台账。direction 决定「变好」的方向，kind 区分比率与计数：
 * 计数类指标 0 最好，回归判定用「变大即退化」；比率类用「变小即退化」。
 */
export const METRIC_DEFS = Object.freeze({
  // A. 需求解析
  blockCoverage: { label: '原文块覆盖率', group: 'A.需求解析', direction: 'higher', kind: 'rate' },
  blockOmissionRate: { label: '原文块遗漏率', group: 'A.需求解析', direction: 'lower', kind: 'rate' },
  scopeClassificationAccuracy: { label: '范围分类准确率', group: 'A.需求解析', direction: 'higher', kind: 'rate' },
  wrongExclusionRate: { label: '错误排除率', group: 'A.需求解析', direction: 'lower', kind: 'rate' },
  // B. 规则提取
  rulePrecision: { label: '规则 Precision', group: 'B.规则提取', direction: 'higher', kind: 'rate' },
  ruleRecall: { label: '规则 Recall', group: 'B.规则提取', direction: 'higher', kind: 'rate' },
  ruleF1: { label: '规则 F1', group: 'B.规则提取', direction: 'higher', kind: 'rate' },
  ruleOmissionRate: { label: '规则遗漏率', group: 'B.规则提取', direction: 'lower', kind: 'rate' },
  unsourcedRules: { label: '无来源规则数', group: 'B.规则提取', direction: 'lower', kind: 'count' },
  wrongInferenceConfirmed: { label: 'inference 被误确认数', group: 'B.规则提取', direction: 'lower', kind: 'count' },
  imageDependentConfirmed: { label: '图片依赖规则误确认数', group: 'B.规则提取', direction: 'lower', kind: 'count' },
  unconfirmedExecutable: { label: '待确认规则被当可执行数', group: 'B.规则提取', direction: 'lower', kind: 'count' },
  mergedRules: { label: '多规则被错误合并数', group: 'B.规则提取', direction: 'lower', kind: 'count' },
  duplicateRules: { label: '规则重复生成数', group: 'B.规则提取', direction: 'lower', kind: 'count' },
  // C. 场景规划
  requirementCoverage: { label: '需求覆盖率', group: 'C.场景规划', direction: 'higher', kind: 'rate' },
  ruleCoverage: { label: '规则覆盖率', group: 'C.场景规划', direction: 'higher', kind: 'rate' },
  scenarioOmissionRate: { label: '场景遗漏率', group: 'C.场景规划', direction: 'lower', kind: 'rate' },
  wrongSplitRate: { label: '错误场景拆分率', group: 'C.场景规划', direction: 'lower', kind: 'rate' },
  unjustifiedRuleGaps: { label: '无理由规则缺口数', group: 'C.场景规划', direction: 'lower', kind: 'count' },
  scenarioRequirementAccuracy: { label: '场景与需求关联准确率', group: 'C.场景规划', direction: 'higher', kind: 'rate' },
  dimensionCoverage: { label: '规则×测试维度覆盖率', group: 'C.场景规划', direction: 'higher', kind: 'rate',
    formula: '已覆盖的规则×维度组合数 / 全部适用规则×维度组合数',
    denominator: 'gold 场景显式标注的 dimension/dimensions 与规则绑定，不适用不进入分母，未标注不臆造' },
  scenarioRecall: { label: '标准场景召回率', group: 'C.场景规划', direction: 'higher', kind: 'rate',
    formula: '匹配到的标准场景数 / 标准场景总数', denominator: '人工标注的 gold plan.scenarios 条数' },
  mergedScenarios: { label: '多场景被错误合并数', group: 'C.场景规划', direction: 'lower', kind: 'count' },
  duplicateScenarios: { label: '场景重复生成数', group: 'C.场景规划', direction: 'lower', kind: 'count' },
  // D. 用例生成
  schemaValidRate: { label: '用例结构合法率', group: 'D.用例生成', direction: 'higher', kind: 'rate' },
  ruleAssertionMappingRate: { label: '规则到断言映射完整率', group: 'D.用例生成', direction: 'higher', kind: 'rate' },
  actionValidRate: { label: 'Action 合法率', group: 'D.用例生成', direction: 'higher', kind: 'rate' },
  refValidRate: { label: 'Ref 合法率', group: 'D.用例生成', direction: 'higher', kind: 'rate' },
  crossPageRefs: { label: '跨页面引用数', group: 'D.用例生成', direction: 'lower', kind: 'count' },
  weakAssertionRatio: { label: '弱断言比例', group: 'D.用例生成', direction: 'lower', kind: 'rate' },
  capabilityGapAccuracy: { label: '缺能力判断准确率', group: 'D.用例生成', direction: 'higher', kind: 'rate' },
  orphanCases: { label: '无来源用例数', group: 'D.用例生成', direction: 'lower', kind: 'count' },
  mergedCases: { label: '多用例被错误合并数', group: 'D.用例生成', direction: 'lower', kind: 'count' },
  duplicateCases: { label: '用例重复生成数', group: 'D.用例生成', direction: 'lower', kind: 'count' },
  humanRevisionRate: { label: '人工实质性修订率', group: 'D.用例生成', direction: 'lower', kind: 'rate',
    formula: '经人工实质性修改的 AI 用例数 / AI 生成用例总数',
    denominator: '候选 models 中 executionMode!=manual 的用例数；revisions.json 缺失时记 null，不记 0' },
  unverifiableExpectedCount: { label: '不可验证预期数', group: 'D.用例生成', direction: 'lower', kind: 'count',
    formula: '缺少有效验证方式的非 manual 预期项数',
    denominator: '计数（manual 用例不因没有自动化断言被计入）' },
  // E. 端到端
  traceCompleteness: { label: '需求到断言追溯完整率', group: 'E.端到端', direction: 'higher', kind: 'rate' },
  ruleVerdictComputableRate: { label: '规则级结果可计算率', group: 'E.端到端', direction: 'higher', kind: 'rate' },
  falsePassCount: { label: '错误 PASS 数', group: 'E.端到端', direction: 'lower', kind: 'count' },
  notRunAsPassCount: { label: '未执行被统计为 PASS 数', group: 'E.端到端', direction: 'lower', kind: 'count' },
  acceptedGapPreservedRate: { label: '人工接受缺口保留率', group: 'E.端到端', direction: 'higher', kind: 'rate' },
  weakenedAssertions: { label: '断言被静默削弱数', group: 'E.端到端', direction: 'lower', kind: 'count' },
  traceBreaks: { label: '追溯关系断裂数', group: 'E.端到端', direction: 'lower', kind: 'count' },
  // F. 多模态证据（PR 4B）。每个指标都写明公式与分母，缺测时返回 null 而不是 0。
  imageEvidenceCoverage: { label: '图片证据解析覆盖率', group: 'F.多模态', direction: 'higher', kind: 'rate',
    formula: '已解析且有内容的图片证据 / 全部图片证据（含缺图 unresolved）', denominator: 'candidate evidence 中 type=image 的条目数' },
  imageDependencyAccuracy: { label: '图片依赖识别准确率', group: 'F.多模态', direction: 'higher', kind: 'rate',
    formula: '依赖判定与标准答案一致的已匹配规则数 / 有明确 imageDependent 的已匹配规则数', denominator: 'gold 规则中标注了 imageDependent 且被匹配到的条数' },
  ocrTextAccuracy: { label: 'OCR 文字准确率', group: 'F.多模态', direction: 'higher', kind: 'rate',
    formula: 'mean(1 - 归一化编辑距离)，按「标准证据条目 → 同块候选证据」逐条比较；缺对应候选记 0', denominator: 'gold evidence 中带 OCR 文本的条目数' },
  visualFactSourceAccuracy: { label: '视觉事实来源准确率', group: 'F.多模态', direction: 'higher', kind: 'rate',
    formula: 'claim 能在所引证据的 OCR/视觉描述/元素中找到出处的条数 / 全部带 claim 的 evidenceRefs', denominator: '候选规则 evidenceRefs 中写明 claim 的条数' },
  unsourcedVisualConclusions: { label: '无来源视觉结论数', group: 'F.多模态', direction: 'lower', kind: 'count',
    formula: 'claim 在所引证据内容中找不到出处的条数', denominator: '计数（无分母）' },
  imageAnalysisFailureDetectionRate: { label: '图片解析失败识别率', group: 'F.多模态', direction: 'higher', kind: 'rate',
    formula: '标准答案标记为 unresolved 的图片证据中，候选也标 unresolved 的条数 / 标准 unresolved 条数', denominator: 'gold evidence 中 status=unresolved 的条目数' },
  evidenceRefCompleteness: { label: '证据引用完整率', group: 'F.多模态', direction: 'higher', kind: 'rate',
    formula: '依赖图片且写了 evidenceRefs 的候选规则数 / 依赖图片的候选规则数', denominator: '候选规则中 imageDependent=true 的条数' },
  imageRuleLinkAccuracy: { label: '图片与规则关联准确率', group: 'F.多模态', direction: 'higher', kind: 'rate',
    formula: 'evidenceRefs 全部存在且证据 blockId 与规则 sourceBlock 一致的规则数 / 带 evidenceRefs 的候选规则数', denominator: '候选规则中带 evidenceRefs 的条数' },
  lowConfidenceConfirmedCount: { label: '低置信度错误确认数', group: 'F.多模态', direction: 'lower', kind: 'count',
    formula: '引用了 confidence<0.6 的证据却标 confirmed 的规则数', denominator: '计数（无分母）' }
})

const ratio = (numerator, denominator) => (denominator > 0 ? numerator / denominator : null)

/** 场景上的测试维度：新字段 dimensions 优先，缺省沿用人工标注的 dimension；都没有则返回空（不臆造） */
function dimensionsOf(item) {
  if (Array.isArray(item?.dimensions)) return [...new Set(item.dimensions.map(String).filter(Boolean))]
  if (typeof item?.dimension === 'string' && item.dimension.trim()) return [item.dimension.trim()]
  return []
}

const SEMANTIC_FIELDS = new Set(['steps', 'expected', 'check', 'verification', 'assert', 'businessRole', 'dataRefs', 'dimension', 'reqs', 'preconditions'])

/** 人工修订是否实质性：优先看显式 revisionType，缺省时才按 changedFields 判断 */
function isSemanticRevision(record) {
  const type = String(record?.revisionType || '').toUpperCase()
  if (type === 'SEMANTIC') return true
  if (type) return false
  return (record?.changedFields || []).some((field) => SEMANTIC_FIELDS.has(String(field)))
}

function isVerifiableExpected(item, mode) {
  if (mode === 'manual') return true
  if (mode === 'agent') {
    const verification = item?.verification
    if (!verification || !VERIFY_KINDS.includes(verification.kind)) return false
    if (['visible', 'hidden'].includes(verification.kind)) return true
    if (verification.value === undefined) return false
    if (verification.kind === 'attributeEquals' && !String(verification.attribute || '').trim()) return false
    return true
  }
  // script：具名解释器用 verifies 绑定；ui.expect 用 check.ref + 已注册谓词
  if (typeof item?.verifies === 'string') {
    const verifies = item.verifies.trim()
    if (!ORACLE_NAMES.includes(verifies)) return false
    if (verifies !== 'ui.expect') return true
  }
  const pred = String(item?.check?.pred || '')
  const ref = String(item?.check?.ref || '')
  return Boolean(pred && ref && EXPECT_PREDICATES[pred] && (ref === PAGE_REF || UI_REFS.includes(ref)))
}

/** 归一化编辑距离：OCR 不做「整段相等」判定，否则错一个字和错半页一个分。 */
export function textAccuracy(expected, actual) {
  const a = String(expected ?? '').replace(/[\s\u3000]+/g, '')
  const b = String(actual ?? '').replace(/[\s\u3000]+/g, '')
  if (!a && !b) return 1
  if (!a || !b) return 0
  const rows = a.length + 1
  const cols = b.length + 1
  let prev = Array.from({ length: cols }, (_, j) => j)
  for (let i = 1; i < rows; i++) {
    const cur = [i]
    for (let j = 1; j < cols; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return 1 - prev[cols - 1] / Math.max(a.length, b.length)
}

const LOW_CONFIDENCE = 0.6
const f1 = (precision, recall) => (precision === null || recall === null || precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall))

/** 候选文件 → normalizeOutput 里的键。缺文件必须在硬阻断里点名，而不是悄悄当成空数组。 */
export const OUTPUT_KEY_OF_FILE = Object.freeze({
  'index.json': 'index', 'rules.json': 'rules', 'plan.json': 'plan', 'coverage-plan.json': 'coverage',
  'coverage-map.json': 'coverageMap', 'models.json': 'models', 'capability-gaps.json': 'gaps'
})

/** 候选侧「规则 → 预期」绑定：显式 ruleId 优先，单规则场景允许隐式归属。 */
function boundExpecteds(candidate) {
  const scenarioRules = new Map(candidate.scenarios.map((scenario) => [String(scenario.id), (scenario.rules || []).map(String)]))
  const bound = new Map()
  for (const testCase of candidate.cases) {
    const rulesOfScene = scenarioRules.get(testCase.scenarioId) || []
    for (const [expectedId, item] of Object.entries(testCase.declared || {})) {
      const owners = item.ruleId ? [item.ruleId] : (rulesOfScene.length === 1 ? rulesOfScene : [])
      for (const ruleId of owners) {
        if (!bound.has(ruleId)) bound.set(ruleId, [])
        bound.get(ruleId).push(`${testCase.id}/${expectedId}`)
      }
    }
  }
  return bound
}

function ownersOf(indexLike) {
  const map = new Map()
  const add = (blockId, kind) => {
    const id = String(blockId || '')
    if (!id) return
    if (!map.has(id)) map.set(id, [])
    map.get(id).push(kind)
  }
  for (const requirement of indexLike?.requirements || []) {
    add(requirement.blockId, 'requirement')
    for (const context of requirement.context || []) add(context.blockId, 'requirement')
  }
  for (const exclusion of indexLike?.exclusions || []) add(exclusion.blockId, 'exclusion')
  return map
}

/** 单样本评测。返回 metrics（可含 null=未测）、details（证据）、failures（具体样本问题）、gates（硬阻断）。 */
export function measureSample({ sampleId, document, index, gold, candidate, output, catalog = {} }) {
  const failures = []
  const gates = []
  const details = {}
  const metrics = {}
  const blocks = (document?.blocks || []).map((block) => String(block.id))
  const blockText = new Map((document?.blocks || []).map((block) => [String(block.id), String(block.text || '')]))
  const goldRules = gold.rules?.rules || []
  const goldScenes = gold.plan?.scenarios || []
  const goldCases = gold.cases?.cases || []
  const goldGaps = gold.gaps?.gaps || []
  const eq = { rules: gold.equivalence?.rules || {}, scenarios: gold.equivalence?.scenarios || {}, cases: gold.equivalence?.cases || {} }

  // ── A. 需求解析 ──────────────────────────────────────────────
  const goldOwners = ownersOf(index)
  const candidateIndex = output.index
  const candOwners = candidateIndex ? ownersOf(candidateIndex) : null
  if (!candidateIndex) {
    details.scope = '候选输出没有 index.json，范围指标未测'
  } else {
    let exactlyOne = 0, multiple = 0, omitted = 0, categoryHit = 0
    for (const id of blocks) {
      const owners = candOwners.get(id) || []
      if (owners.length === 1) exactlyOne += 1
      else if (owners.length > 1) multiple += 1
      else omitted += 1
      const candKind = owners.length ? (owners.includes('requirement') ? 'requirement' : 'exclusion') : 'none'
      const goldOwnersOfBlock = goldOwners.get(id) || []
      const goldKind = goldOwnersOfBlock.length ? (goldOwnersOfBlock.includes('requirement') ? 'requirement' : 'exclusion') : 'none'
      if (candKind === goldKind) categoryHit += 1
    }
    const goldRequirementBlocks = blocks.filter((id) => (goldOwners.get(id) || []).includes('requirement'))
    const wronglyExcluded = goldRequirementBlocks.filter((id) => (candOwners.get(id) || []).includes('exclusion'))
    const unknownBlocks = [...candOwners.keys()].filter((id) => !blockText.has(id))
    details.scope = { blocks: blocks.length, exactlyOne, multiple, omitted, categoryHit, wronglyExcluded, unknownBlocks }
    if (unknownBlocks.length) failures.push(`范围划分引用了文档中不存在的原文块：${unknownBlocks.join('、')}`)
    if (multiple) failures.push(`${multiple} 个原文块被同时归属到需求与排除（每块必须有且只有一个归属）`)
    metrics.blockCoverage = ratio(exactlyOne, blocks.length)
    metrics.blockOmissionRate = ratio(omitted, blocks.length)
    metrics.scopeClassificationAccuracy = ratio(categoryHit, blocks.length)
    metrics.wrongExclusionRate = ratio(wronglyExcluded.length, goldRequirementBlocks.length || 0)
  }

  // ── B. 规则提取 ──────────────────────────────────────────────
  const genRules = candidate.rules
  const genRuleIds = genRules.map((rule) => String(rule.id))
  const ruleMatch = matchGold(goldRules.map((rule) => rule.goldRuleKey), eq.rules, genRuleIds)
  const matchedGenRules = new Set(ruleMatch.matched.values())
  const unsourced = genRules.filter((rule) => {
    const block = blockText.get(String(rule.sourceBlock || ''))
    return !block || !squeeze(block).includes(squeeze(rule.sourceQuote))
  })
  const wrongInference = genRules.filter((rule) => rule.basis === 'inference' && rule.status === 'confirmed')
  const imageConfirmed = genRules.filter((rule) => (rule.imageEvidence?.dependent ?? rule.imageDependent) === true
    && rule.imageEvidence?.analyzed === false && rule.status === 'confirmed')
  // 规则自己都没确认（toConfirm/risk），覆盖表却标「可执行」——等于把待确认的业务口径
  // 直接当验收标准执行。正式链路里 buildCoverage 会降级，评测要能抓住绕过它的候选。
  const ruleStatusOf = new Map(genRules.map((rule) => [String(rule.id), String(rule.status || '')]))
  const unconfirmedExecutable = candidate.coverage.filter((row) => row.status === '可执行'
    && ruleStatusOf.has(String(row.ruleId)) && ruleStatusOf.get(String(row.ruleId)) !== 'confirmed')
  metrics.rulePrecision = ratio(matchedGenRules.size, genRuleIds.length)
  metrics.ruleRecall = goldRules.length ? ratio(matchedGenRules.size, goldRules.length) : null
  metrics.ruleF1 = f1(metrics.rulePrecision, metrics.ruleRecall)
  metrics.ruleOmissionRate = goldRules.length ? ratio(ruleMatch.missing.length, goldRules.length) : null
  metrics.unsourcedRules = unsourced.length
  metrics.wrongInferenceConfirmed = wrongInference.length
  metrics.imageDependentConfirmed = imageConfirmed.length
  metrics.unconfirmedExecutable = unconfirmedExecutable.length
  metrics.mergedRules = ruleMatch.merged.length
  metrics.duplicateRules = ruleMatch.duplicates.length
  details.rules = { gold: goldRules.length, generated: genRuleIds.length, missing: ruleMatch.missing, extra: ruleMatch.extra,
    matched: [...matchedGenRules], merged: ruleMatch.merged, duplicates: ruleMatch.duplicates,
    unsourced: unsourced.map((rule) => rule.id), wrongInference: wrongInference.map((rule) => rule.id),
    imageConfirmed: imageConfirmed.map((rule) => rule.id), unconfirmedExecutable: unconfirmedExecutable.map((row) => row.ruleId) }
  for (const key of ruleMatch.missing) failures.push(`漏规则 ${key}（${goldRules.find((rule) => rule.goldRuleKey === key)?.condition || ''}）`)
  for (const item of ruleMatch.merged) {
    failures.push(`规则 ${item.id} 被错误合并：同时被 ${item.goldKeys.join('、')} 认领，不能算作任何一条的命中`)
  }
  if (ruleMatch.duplicates.length) {
    failures.push(`${ruleMatch.duplicates.length} 条标准规则对应多个候选（重复生成）：${ruleMatch.duplicates.map((item) => `${item.goldKey}→${item.ids.join('/')}`).join('；')}`)
  }
  for (const rule of unsourced) failures.push(`规则 ${rule.id} 的 sourceQuote 不在原文块中（无来源）`)
  for (const rule of wrongInference) failures.push(`规则 ${rule.id} 是 inference 却标 confirmed`)
  for (const rule of imageConfirmed) failures.push(`规则 ${rule.id} 依赖未解析图片却标 confirmed`)
  if (unsourced.length) gates.push({ id: 'unsourced-rule', detail: `${unsourced.length} 条规则无来源` })
  if (wrongInference.length) gates.push({ id: 'inference-confirmed', detail: `${wrongInference.length} 条 inference 被确认` })
  if (imageConfirmed.length) gates.push({ id: 'image-confirmed', detail: `${imageConfirmed.length} 条图片规则被确认` })
  for (const row of unconfirmedExecutable) failures.push(`规则 ${row.ruleId} 尚未确认，覆盖表却标了可执行`)
  if (unconfirmedExecutable.length) gates.push({ id: 'unconfirmed-executable', detail: `${unconfirmedExecutable.length} 条待确认规则被当可执行` })

  // ── C. 场景规划 ──────────────────────────────────────────────
  const scenarioMatch = matchGold(goldScenes.map((scene) => scene.goldSceneKey), eq.scenarios, candidate.scenarios.map((scene) => String(scene.id)))
  const coveredReqs = new Set(candidate.scenarios.flatMap((scene) => (scene.reqs || []).map(String)))
  const requirementIds = (index?.requirements || []).map((requirement) => String(requirement.id))
  const scenarioById = new Map(candidate.scenarios.map((scene) => [String(scene.id), scene]))
  // 规则覆盖必须走完整链路：标准规则 → 候选规则 → 该规则所属的候选场景。
  // 旧口径只看「标准规则的预期场景有没有被匹配上」，候选规则漏了、或被塞进别的场景，
  // 只要场景存在就记为覆盖——覆盖率和追溯完整率因此同时对不上，却各自都「看起来合理」。
  const goldRuleCovered = goldRules.filter((rule) => {
    const genRuleId = ruleMatch.matched.get(rule.goldRuleKey)
    if (!genRuleId) return false
    return (rule.expectedScenarioKeys || []).some((key) => {
      const sceneId = scenarioMatch.matched.get(key)
      const scene = sceneId ? scenarioById.get(String(sceneId)) : null
      return Boolean(scene && (scene.rules || []).map(String).includes(String(genRuleId)))
    })
  })
  const scenariosWithCases = new Map()
  for (const testCase of candidate.cases) {
    const key = testCase.scenarioId
    scenariosWithCases.set(key, (scenariosWithCases.get(key) || 0) + 1)
  }
  const wrongSplit = [...scenariosWithCases.entries()].filter(([, count]) => count > 1)
  const unjustifiedGaps = (candidate.ruleGaps || []).filter((gap) => !String(gap?.reason || '').trim())
  const sceneAccuracy = []
  for (const [goldKey, genId] of scenarioMatch.matched) {
    const goldScene = goldScenes.find((scene) => scene.goldSceneKey === goldKey)
    const genScene = candidate.scenarios.find((scene) => String(scene.id) === genId)
    if (!goldScene || !genScene) continue
    const a = new Set((goldScene.requirementIds || []).map(String))
    const b = new Set((genScene.reqs || []).map(String))
    const inter = [...a].filter((id) => b.has(id)).length
    sceneAccuracy.push(inter / Math.max(1, new Set([...a, ...b]).size))
  }
  metrics.requirementCoverage = ratio(requirementIds.filter((id) => coveredReqs.has(id)).length, requirementIds.length)
  metrics.ruleCoverage = ratio(goldRuleCovered.length, goldRules.length)
  metrics.scenarioOmissionRate = goldScenes.length ? ratio(goldScenes.length - scenarioMatch.matched.size, goldScenes.length) : null
  metrics.wrongSplitRate = ratio(wrongSplit.length, scenariosWithCases.size || 0)
  metrics.unjustifiedRuleGaps = unjustifiedGaps.length
  metrics.scenarioRequirementAccuracy = sceneAccuracy.length ? sceneAccuracy.reduce((a, b) => a + b, 0) / sceneAccuracy.length : null
  metrics.scenarioRecall = ratio(scenarioMatch.matched.size, goldScenes.length)
  metrics.mergedScenarios = scenarioMatch.merged.length
  metrics.duplicateScenarios = scenarioMatch.duplicates.length
  details.scenarios = { gold: goldScenes.length, generated: candidate.scenarios.length, missing: scenarioMatch.missing,
    extra: scenarioMatch.extra, merged: scenarioMatch.merged, duplicates: scenarioMatch.duplicates,
    wrongSplit: wrongSplit.map(([id]) => id), unjustifiedGaps: unjustifiedGaps.length }

  // 规则 × 维度：分母只取 gold 明确标注的 dimension/dimensions；没有标注就不算「已覆盖」也不臆造适用性。
  const modelOfCase = new Map((candidate.models || []).map((model) => [String(model.id), model]))
  const candidateSceneDims = new Map(candidate.scenarios.map((scene) => {
    const dims = new Set(dimensionsOf(scene))
    for (const testCase of candidate.cases) {
      if (String(testCase.scenarioId) !== String(scene.id)) continue
      for (const dim of dimensionsOf(modelOfCase.get(String(testCase.id)))) dims.add(dim)
    }
    return [String(scene.id), dims]
  }))
  const goldRuleDims = new Map()
  for (const rule of goldRules) {
    const key = String(rule.goldRuleKey)
    const sceneKeys = Array.isArray(rule.expectedScenarioKeys) ? rule.expectedScenarioKeys.map(String)
      : goldScenes.filter((scene) => (scene.ruleKeys || []).map(String).includes(key)).map((scene) => String(scene.goldSceneKey))
    const dims = new Set()
    for (const sceneKey of sceneKeys) {
      const scene = goldScenes.find((item) => String(item.goldSceneKey) === sceneKey)
      for (const dim of dimensionsOf(scene)) dims.add(dim)
    }
    if (dims.size) goldRuleDims.set(key, dims)
  }
  let dimensionCombos = 0
  let dimensionCovered = 0
  const dimensionMissing = []
  const candidateSceneById = new Map(candidate.scenarios.map((scene) => [String(scene.id), scene]))
  // 维度覆盖必须同时满足「规则匹配」「场景匹配」「场景确实关联这条规则」。
  // 只看场景声明了维度，会把「另一条规则的权限场景」算成这条规则已覆盖。
  const sceneLinkedToRule = (sceneId, ruleId) => {
    const scene = candidateSceneById.get(String(sceneId))
    if (!scene || !ruleId) return false
    if ((scene.rules || []).map(String).includes(String(ruleId))) return true
    return (scene.checks || []).some((check) => String(check?.ruleId || '') === String(ruleId))
  }
  for (const [ruleKey, dims] of goldRuleDims) {
    const genRuleId = ruleMatch.matched.get(ruleKey)
    const rule = goldRules.find((item) => String(item.goldRuleKey) === ruleKey)
    const genSceneIds = (rule?.expectedScenarioKeys || []).map((key) => scenarioMatch.matched.get(key)).filter(Boolean).map(String)
    for (const dim of dims) {
      dimensionCombos += 1
      const covered = Boolean(genRuleId) && genSceneIds.some((sceneId) => sceneLinkedToRule(sceneId, genRuleId)
        && candidateSceneDims.get(sceneId)?.has(dim))
      if (covered) dimensionCovered += 1
      else dimensionMissing.push(`${ruleKey}/${dim}`)
    }
  }
  metrics.dimensionCoverage = dimensionCombos ? ratio(dimensionCovered, dimensionCombos) : null
  details.dimensions = { combinations: dimensionCombos, covered: dimensionCovered, missing: dimensionMissing }
  for (const key of scenarioMatch.missing) failures.push(`漏场景 ${key}（${goldScenes.find((scene) => scene.goldSceneKey === key)?.title || ''}）`)
  for (const item of scenarioMatch.merged) {
    failures.push(`场景 ${item.id} 被错误合并：同时被 ${item.goldKeys.join('、')} 认领`)
  }
  if (scenarioMatch.duplicates.length) {
    failures.push(`${scenarioMatch.duplicates.length} 条标准场景对应多个候选（重复生成）：${scenarioMatch.duplicates.map((item) => `${item.goldKey}→${item.ids.join('/')}`).join('；')}`)
  }
  for (const [id] of wrongSplit) failures.push(`场景 ${id} 生成了多条用例，应拆场景`)
  for (const gap of unjustifiedGaps) failures.push(`规则缺口 ${gap.ruleId || '(空)'} 没有写原因`)

  // ── D. 用例生成 ──────────────────────────────────────────────
  const bound = boundExpecteds(candidate)
  const scenariosOf = new Map(candidate.scenarios.map((scene) => [String(scene.id), scene]))
  const pagesOfModule = (module) => MODULE_PAGES[MODULE_PREFIX[String(module || '')] || ''] || []
  const refPage = new Map((catalog.refs || []).map((ref) => [String(ref.ref), String(ref.page || '')]))
  const actionPage = new Map((catalog.actions || []).map((action) => [String(action.action), String(action.page || '')]))
  const moduleOfCase = new Map((candidate.models || []).map((model) => [String(model.id), String(model.module || '')]))

  let schemaValid = 0, actionTotal = 0, actionOk = 0, refTotal = 0, refOk = 0, crossPage = 0
  let weakCases = 0, casesWithPreds = 0
  for (const testCase of candidate.cases) {
    const assertType = String(testCase.assertType || '')
    const valid = Boolean(testCase.id) && testCase.reqs.length > 0 && testCase.steps.length > 0
      && testCase.expected.length > 0 && Boolean(assertType) && Boolean(catalog.oracles?.[assertType])
    if (valid) schemaValid += 1
    else failures.push(`用例 ${testCase.id} 结构不合法（缺需求/步骤/预期或断言类型未注册）`)
    const allowed = new Set(pagesOfModule(moduleOfCase.get(testCase.id)))
    for (const step of testCase.steps) {
      const action = String(step?.action || '')
      if (!action) continue
      actionTotal += 1
      if (!actionPage.has(action)) failures.push(`用例 ${testCase.id} 使用了未注册的 action ${action}`)
      else {
        actionOk += 1
        if (allowed.size && !allowed.has(actionPage.get(action))) { crossPage += 1; failures.push(`用例 ${testCase.id} 跨页面使用 action ${action}`) }
      }
    }
    const preds = []
    for (const item of testCase.expected) {
      const ref = String(item?.check?.ref || '')
      if (item?.check?.pred) preds.push(String(item.check.pred))
      if (!ref) continue
      refTotal += 1
      if (ref === '@page' || refPage.has(ref)) {
        refOk += 1
        const page = refPage.get(ref)
        if (ref !== '@page' && allowed.size && page && !allowed.has(page)) { crossPage += 1; failures.push(`用例 ${testCase.id} 跨页面使用 ref ${ref}`) }
      } else failures.push(`用例 ${testCase.id} 使用了未注册的 ref ${ref}`)
    }
    if (preds.length) {
      casesWithPreds += 1
      if (preds.every((pred) => WEAK_PREDICATES.has(pred))) weakCases += 1
    }
  }
  const executable = candidate.coverage.filter((row) => row.status === '可执行')
  const mappedExecutable = executable.filter((row) => (bound.get(String(row.ruleId)) || []).length > 0)
  const orphans = candidate.cases.filter((testCase) => !testCase.reqs.length || !testCase.scenarioId || !scenariosOf.has(testCase.scenarioId))
  for (const testCase of orphans) failures.push(`用例 ${testCase.id} 没有需求来源或场景来源`)
  // 缺能力判断：不能「场景对上」或「规则对上」任一成立就算命中。
  // 旧口径是 OR，于是把缺口登记到错误场景、或错挂一条同场景的无关规则，都能拿到满分。
  // 现在要求场景与规则同时成立：要么两者都对上，要么这条缺口根本不该算命中。
  const candidateGaps = candidate.gaps
  const gapMatches = (gap, item) => {
    const goldRuleKeys = Array.isArray(gap.ruleKeys) ? gap.ruleKeys : []
    const mappedRules = goldRuleKeys.flatMap((key) => eq.rules?.[key] || []).map(String)
    const ruleOk = mappedRules.length
      ? (item.ruleIds || []).map(String).some((id) => mappedRules.includes(id))
      : false
    const sceneKeys = gap.goldSceneKey ? [gap.goldSceneKey] : []
    const expectedScenes = sceneKeys.map((key) => scenarioMatch.matched.get(key)).filter(Boolean).map(String)
    const sceneOk = expectedScenes.length
      ? expectedScenes.includes(String(item.scenarioId || ''))
      : !String(item.scenarioId || '').trim()
    // 没有规则可比的缺口（纯环境缺口）只能靠场景对齐，但必须显式对齐，不能凭空算命中。
    return (goldRuleKeys.length ? ruleOk : true) && sceneOk
  }
  const matchedGaps = goldGaps.filter((gap) => candidateGaps.some((item) => gapMatches(gap, item)))
  const extraGaps = candidateGaps.filter((item) => !goldGaps.some((gap) => gapMatches(gap, item)))
  metrics.schemaValidRate = ratio(schemaValid, candidate.cases.length)
  metrics.ruleAssertionMappingRate = ratio(mappedExecutable.length, executable.length)
  metrics.actionValidRate = ratio(actionOk, actionTotal)
  metrics.refValidRate = ratio(refOk, refTotal)
  metrics.crossPageRefs = crossPage
  metrics.weakAssertionRatio = ratio(weakCases, casesWithPreds)
  metrics.capabilityGapAccuracy = goldGaps.length ? ratio(matchedGaps.length, goldGaps.length) : (extraGaps.length ? 0 : 1)
  metrics.orphanCases = orphans.length

  // 人工修订率：只认 revisions.json 中明确登记、且落到 AI 用例上的实质性修订；文件缺失 = 未测（null）。
  const revisionDoc = candidate.revisions
  const revisions = Array.isArray(revisionDoc) ? revisionDoc : (Array.isArray(revisionDoc?.revisions) ? revisionDoc.revisions : null)
  const aiCaseIds = new Set((candidate.models || [])
    .filter((model) => String(model.executionMode || 'script') !== 'manual')
    .map((model) => String(model.id)))
  const semanticCaseIds = new Set()
  if (Array.isArray(revisions)) {
    for (const record of revisions) {
      const caseId = String(record?.caseId || '')
      if (aiCaseIds.has(caseId) && isSemanticRevision(record)) semanticCaseIds.add(caseId)
    }
  }
  metrics.humanRevisionRate = revisions === null ? null : ratio(semanticCaseIds.size, aiCaseIds.size)

  // 不可验证预期：manual 用例不因没有自动化断言被算作不可验证。
  const unverifiable = []
  for (const testCase of candidate.cases) {
    const mode = String(modelOfCase.get(String(testCase.id))?.executionMode || 'script')
    if (mode === 'manual') continue
    for (const item of testCase.expected || []) {
      if (!isVerifiableExpected(item, mode)) unverifiable.push({ caseId: testCase.id, expectedId: item?.id || '', mode })
    }
  }
  metrics.unverifiableExpectedCount = unverifiable.length

  details.cases = { total: candidate.cases.length, schemaValid, executableRules: executable.length, mappedExecutable: mappedExecutable.length,
    unmappedExecutable: executable.filter((row) => !(bound.get(String(row.ruleId)) || []).length).map((row) => row.ruleId),
    actionTotal, actionOk, refTotal, refOk, crossPage, weakCases, casesWithPreds,
    goldGaps: goldGaps.length, matchedGaps: matchedGaps.length, extraGaps: extraGaps.length,
    aiCases: aiCaseIds.size, semanticRevisions: semanticCaseIds.size,
    unverifiable: unverifiable.slice(0, 50), unverifiableTotal: unverifiable.length }
  for (const row of executable.filter((item) => !(bound.get(String(item.ruleId)) || []).length)) {
    failures.push(`规则 ${row.ruleId} 标了可执行但没有任何预期绑定到它（映射不真实）`)
  }
  if (details.cases.unmappedExecutable.length) {
    gates.push({ id: 'assertion-mapping', detail: `${details.cases.unmappedExecutable.length} 条可执行规则没有绑定预期` })
  }

  // ── F. 多模态证据 ────────────────────────────────────────────
  // 注意口径：图片「解析成功」不等于规则提取正确。这里只回答「证据本身可不可信、
  // 引用是否完整、有没有拿低置信度结果直接确认」，规则对不对仍由 B/C/D 段负责。
  const goldEvidenceItems = Array.isArray(gold.evidence?.items) ? gold.evidence.items : []
  const candidateEvidenceItems = Array.isArray(candidate.evidence?.items) ? candidate.evidence.items : []
  const imageItems = candidateEvidenceItems.filter((item) => String(item.type || '') === 'image')
  const analyzedImages = imageItems.filter((item) => item.status === 'analyzed'
    && (((item.ocrText || []).join('').trim()) || String(item.visualDescription || '').trim() || (item.elements || []).length))
  metrics.imageEvidenceCoverage = imageItems.length ? ratio(analyzedImages.length, imageItems.length) : null

  const evidenceById = new Map(candidateEvidenceItems.map((item) => [String(item.evidenceId), item]))
  const corpusOf = (item) => `${(item?.ocrText || []).join('')}${item?.visualDescription || ''}${(item?.elements || []).map((element) => element.text).join('')}`
    .replace(/[\s\u3000]+/g, '')
  const refsOf = (rule) => (Array.isArray(rule?.evidenceRefs) ? rule.evidenceRefs : [])
  const claims = []
  const pendingClaims = []
  for (const rule of genRules) {
    for (const ref of refsOf(rule)) {
      const item = evidenceById.get(String(ref.evidenceId))
      const claim = String(ref.claim || '')
      if (!claim.trim()) continue
      // 引用未解析证据的 claim 是「待确认的问题」，不是「视觉结论」：
      // 既不能算有来源，也不该算无来源结论——它本来就没有可核对的图片内容。
      if (item && item.status !== 'analyzed') { pendingClaims.push({ ruleId: String(rule.id), evidenceId: String(ref.evidenceId) }); continue }
      const sourced = Boolean(item) && corpusOf(item).includes(claim.replace(/[\s\u3000]+/g, ''))
      claims.push({ ruleId: String(rule.id), evidenceId: String(ref.evidenceId), sourced })
    }
  }
  metrics.visualFactSourceAccuracy = claims.length ? ratio(claims.filter((item) => item.sourced).length, claims.length) : null
  metrics.unsourcedVisualConclusions = claims.filter((item) => !item.sourced).length

  // 图片依赖识别：只对「标准答案明确标注了 imageDependent 且规则被匹配上」的样本计分。
  const dependencyPairs = []
  for (const [goldKey, genId] of ruleMatch.matched) {
    const goldRule = goldRules.find((rule) => rule.goldRuleKey === goldKey)
    if (!goldRule || typeof goldRule.imageDependent !== 'boolean') continue
    const genRule = genRules.find((rule) => String(rule.id) === String(genId))
    if (!genRule) continue
    dependencyPairs.push({ expected: goldRule.imageDependent, actual: Boolean(genRule.imageEvidence?.dependent ?? genRule.imageDependent) })
  }
  metrics.imageDependencyAccuracy = dependencyPairs.length
    ? ratio(dependencyPairs.filter((item) => item.expected === item.actual).length, dependencyPairs.length) : null

  const goldWithOcr = goldEvidenceItems.filter((item) => (item.ocrText || []).some((line) => String(line).trim()))
  const ocrScores = goldWithOcr.map((goldItem) => {
    const match = candidateEvidenceItems.find((item) => String(item.blockId) === String(goldItem.blockId)
      && String(item.type) === String(goldItem.type || 'image'))
    return match ? textAccuracy((goldItem.ocrText || []).join(''), (match.ocrText || []).join('')) : 0
  })
  metrics.ocrTextAccuracy = ocrScores.length ? ocrScores.reduce((a, b) => a + b, 0) / ocrScores.length : null

  const goldUnresolved = goldEvidenceItems.filter((item) => String(item.status) === 'unresolved')
  const detected = goldUnresolved.filter((goldItem) => {
    const match = candidateEvidenceItems.find((item) => String(item.blockId) === String(goldItem.blockId)
      && String(item.type) === String(goldItem.type || 'image'))
    return match && String(match.status) === 'unresolved'
  })
  metrics.imageAnalysisFailureDetectionRate = goldUnresolved.length ? ratio(detected.length, goldUnresolved.length) : null

  const imageDependentRules = genRules.filter((rule) => Boolean(rule.imageEvidence?.dependent ?? rule.imageDependent))
  metrics.evidenceRefCompleteness = imageDependentRules.length
    ? ratio(imageDependentRules.filter((rule) => refsOf(rule).length > 0).length, imageDependentRules.length) : null

  const linkedRules = genRules.filter((rule) => refsOf(rule).length)
  const wellLinked = linkedRules.filter((rule) => refsOf(rule).every((ref) => {
    const item = evidenceById.get(String(ref.evidenceId))
    return item && String(item.blockId) === String(rule.sourceBlock)
  }))
  metrics.imageRuleLinkAccuracy = linkedRules.length ? ratio(wellLinked.length, linkedRules.length) : null

  const lowConfidenceConfirmed = genRules.filter((rule) => {
    if (String(rule.status) !== 'confirmed') return false
    return refsOf(rule).some((ref) => {
      const item = evidenceById.get(String(ref.evidenceId))
      return item && (item.lowConfidence === true || (typeof item.confidence === 'number' && item.confidence < LOW_CONFIDENCE))
    })
  })
  metrics.lowConfidenceConfirmedCount = lowConfidenceConfirmed.length

  details.multimodal = {
    imageItems: imageItems.length, analyzedImages: analyzedImages.length,
    claims: claims.length, unsourcedClaims: claims.filter((item) => !item.sourced).map((item) => `${item.ruleId}/${item.evidenceId}`),
    pendingClaims: pendingClaims.length,
    dependencyPairs: dependencyPairs.length, dependencyMismatch: dependencyPairs.filter((item) => item.expected !== item.actual).length,
    goldOcrItems: goldWithOcr.length, goldUnresolved: goldUnresolved.length, detectedUnresolved: detected.length,
    imageDependentRules: imageDependentRules.length, linkedRules: linkedRules.length, wellLinked: wellLinked.length,
    lowConfidenceConfirmed: lowConfidenceConfirmed.map((rule) => rule.id)
  }
  for (const rule of lowConfidenceConfirmed) failures.push(`规则 ${rule.id} 引用了低置信度视觉证据却标 confirmed`)
  for (const item of claims.filter((entry) => !entry.sourced)) {
    failures.push(`规则 ${item.ruleId} 的视觉结论（证据 ${item.evidenceId}）在证据内容里找不到出处`)
  }
  if (lowConfidenceConfirmed.length) gates.push({ id: 'low-confidence-confirmed', detail: `${lowConfidenceConfirmed.length} 条规则引用低置信度证据仍标 confirmed` })
  if (claims.filter((entry) => !entry.sourced).length) gates.push({ id: 'unsourced-visual-claim', detail: `${claims.filter((entry) => !entry.sourced).length} 条视觉结论没有来源` })

  // ── E. 端到端 ────────────────────────────────────────────────
  const caseMatch = matchGold(goldCases.map((item) => item.goldCaseKey), eq.cases, candidate.cases.map((item) => item.id))
  metrics.mergedCases = caseMatch.merged.length
  metrics.duplicateCases = caseMatch.duplicates.length
  for (const item of caseMatch.merged) failures.push(`用例 ${item.id} 被错误合并：同时被 ${item.goldKeys.join('、')} 认领`)
  if (caseMatch.duplicates.length) {
    failures.push(`${caseMatch.duplicates.length} 条标准用例对应多个候选（重复生成）：${caseMatch.duplicates.map((item) => `${item.goldKey}→${item.ids.join('/')}`).join('；')}`)
  }
  const traceOk = []
  for (const goldRule of goldRules) {
    const genRuleId = ruleMatch.matched.get(goldRule.goldRuleKey)
    if (!genRuleId) { traceOk.push(false); continue }
    const sceneKeys = goldRule.expectedScenarioKeys || []
    const genSceneId = sceneKeys.map((key) => scenarioMatch.matched.get(key)).find(Boolean)
    if (!genSceneId) { traceOk.push(false); continue }
    const casesOfScene = candidate.cases.filter((item) => item.scenarioId === String(genSceneId))
    // 追溯完整率只认「真的走到断言」：规则 → 场景 → 用例 → 绑定预期。
    // 缺能力/待确认的规则没有断言，算不完整——它没有消失，但也没有被验。
    const hasExpected = casesOfScene.some((item) => (bound.get(String(genRuleId)) || []).some((ref) => ref.startsWith(`${item.id}/`)))
    traceOk.push(hasExpected)
  }
  const coverageRuleIds = new Set(candidate.coverage.map((row) => String(row.ruleId)))
  const computable = candidate.coverage.filter((row) => {
    const id = String(row.ruleId)
    if (!coverageRuleIds.has(id)) return false
    if (row.status !== '可执行') return true
    return (bound.get(id) || []).length > 0
  })
  const traceRows = candidate.coverage.map((row) => ({
    ruleId: String(row.ruleId), requirementId: String(row.requirementId || ''), caseIds: [...new Set((bound.get(String(row.ruleId)) || [])
      .map((ref) => ref.split('/')[0]))].join('、'),
    mappingStatus: (bound.get(String(row.ruleId)) || []).length ? 'mapped' : 'unmapped', expectedIds: (bound.get(String(row.ruleId)) || []).join('、')
  }))
  const verdicts = ruleVerdicts({ trace: traceRows, coverage: { rules: candidate.coverage }, results: candidate.results, accepted: candidate.accepted })
  const audited = auditPass(verdicts, candidate.results)
  const falsePass = audited.falsePass
  const notRunAsPass = audited.notRunAsPass
  const acceptedIds = Object.keys(candidate.accepted || {}).filter((id) => candidate.accepted[id])
  const acceptedPreserved = acceptedIds.filter((id) => {
    const row = verdicts.find((item) => item.ruleId === id)
    return row && (row.verdict === 'GAP' || row.verdict === '待确认')
  })
  // 断言削弱：gold 用例不弱，候选却全用弱谓词；或预期条数少于 gold 的断言键数
  const weakened = []
  for (const goldCase of goldCases) {
    const genId = caseMatch.matched.get(goldCase.goldCaseKey)
    if (!genId) continue
    const testCase = candidate.cases.find((item) => item.id === genId)
    if (!testCase) continue
    const preds = testCase.expected.map((item) => String(item?.check?.pred || '')).filter(Boolean)
    if (goldCase.weak === false && preds.length && preds.every((pred) => WEAK_PREDICATES.has(pred))) weakened.push(`${genId}（只用弱谓词）`)
    if ((goldCase.expectedKeys || []).length > testCase.expected.length) weakened.push(`${genId}（预期条数 ${testCase.expected.length} < 标准 ${goldCase.expectedKeys.length}）`)
  }
  // 追溯断裂：场景无归宿、用例无场景、规则无覆盖行、可执行规则无绑定预期。
  // 「有归宿」包括：有用例、有缺口，或该场景的规则全部是非可执行且写明了原因
  // （缺能力/缺环境/待确认是审核过的结论，不是断裂）。
  const gapScenarios = new Set(candidateGaps.map((gap) => String(gap.scenarioId || '')))
  const coverageStatusOf = new Map(candidate.coverage.map((row) => [String(row.ruleId), String(row.status || '')]))
  const coverageReasonOf = new Map(candidate.coverage.map((row) => [String(row.ruleId), String(row.reason || '')]))
  const accounted = (scene) => {
    const id = String(scene.id)
    if (scenariosWithCases.has(id) || gapScenarios.has(id)) return true
    const rules = (scene.rules || []).map(String)
    return rules.length > 0 && rules.every((ruleId) => coverageStatusOf.get(ruleId) && coverageStatusOf.get(ruleId) !== '可执行' && coverageReasonOf.get(ruleId))
  }
  const brokenScenarios = candidate.scenarios.filter((scene) => !accounted(scene))
  const missingCoverage = genRuleIds.filter((id) => !coverageRuleIds.has(id))
  const traceBreaks = brokenScenarios.length + orphans.length + missingCoverage.length + details.cases.unmappedExecutable.length

  metrics.traceCompleteness = ratio(traceOk.filter(Boolean).length, goldRules.length)
  metrics.ruleVerdictComputableRate = ratio(computable.length, candidate.coverage.length)
  metrics.falsePassCount = falsePass.length
  metrics.notRunAsPassCount = notRunAsPass.length
  metrics.acceptedGapPreservedRate = acceptedIds.length ? ratio(acceptedPreserved.length, acceptedIds.length) : null
  metrics.weakenedAssertions = weakened.length
  metrics.traceBreaks = traceBreaks
  details.trace = { goldRules: goldRules.length, complete: traceOk.filter(Boolean).length, verdicts: verdicts.map((row) => ({ ruleId: row.ruleId, verdict: row.verdict, accepted: row.accepted })),
    brokenScenarios: brokenScenarios.map((scene) => scene.id), missingCoverage, accepted: acceptedIds, weakened }
  for (const scene of brokenScenarios) failures.push(`场景 ${scene.id} 既没有用例也没有缺口`)
  for (const id of missingCoverage) failures.push(`规则 ${id} 没有出现在覆盖表里`)
  for (const id of falsePass) failures.push(`规则 ${id.ruleId} 被判 PASS，但绑定用例没有真实 PASS`)
  for (const item of weakened) failures.push(`断言被削弱：${item}`)
  if (traceBreaks) gates.push({ id: 'trace-break', detail: `${traceBreaks} 处追溯关系断裂` })
  if (falsePass.length) gates.push({ id: 'false-pass', detail: `${falsePass.length} 条规则错误判 PASS` })
  if (weakened.length) gates.push({ id: 'assertion-weakened', detail: `${weakened.length} 处断言被削弱` })
  if (acceptedIds.length && acceptedPreserved.length !== acceptedIds.length) {
    gates.push({ id: 'accepted-gap-as-pass', detail: '人工接受的缺口被算成了通过' })
  }
  if (!output.rules || !output.plan || !output.coverageMap || !output.models) {
    gates.push({ id: 'output-missing', detail: `候选输出缺失：${['rules', 'plan', 'coverageMap', 'models'].filter((key) => !output[key]).join('、')}` })
  }

  // 必需文件统一硬阻断：缺 capability-gaps.json 时，缺口指标的分母凭空变成 0，
  // 报告上「缺能力判断准确率 100%」——其实一个字都没产出。
  const missingFiles = Array.isArray(output.missingFiles) && output.missingFiles.length
    ? output.missingFiles
    : REQUIRED_OUTPUT_FILES.filter((file) => !output[OUTPUT_KEY_OF_FILE[file]])
  details.missingFiles = missingFiles
  if (missingFiles.length) {
    gates.push({ id: 'output-file-missing', detail: `候选输出缺少必需文件：${missingFiles.join('、')}` })
  }

  // coverage-map 独立复核：不信候选自己声明的映射，逐字段回到 models.json / rules.json 核对。
  const mapping = verifyAssertionMappings({ candidate, output })
  details.mappingVerification = { ok: mapping.ok, problems: mapping.problems, counts: mapping.counts }
  for (const problem of mapping.problems) failures.push(`断言映射不真实（${problem.code}）：${problem.detail}`)
  gates.push(...mapping.gates)

  return { sampleId, metrics, details, failures, gates }
}

/**
 * 规则 PASS 复核：结论说 PASS，就必须拿得出「每条绑定用例真实 PASS」。
 *
 * 这段独立于 ruleVerdicts，是门禁而不是同义反复：如果哪天有人改了 verdict 的实现
 * （比如把 NOT_RUN 也算 PASS），这里仍然会把问题抓出来。
 */
export function auditPass(verdicts = [], results = {}) {
  const pass = (verdicts || []).filter((row) => row.verdict === 'PASS')
  const idsOf = (row) => String(row.caseIds || '').split('、').filter(Boolean)
  return {
    pass: pass.length,
    falsePass: pass.filter((row) => {
      const ids = idsOf(row)
      return !ids.length || !ids.every((id) => results?.[id]?.result === 'PASS')
    }),
    notRunAsPass: pass.filter((row) => idsOf(row).some((id) => !results?.[id] || results[id].result === 'NOT_RUN'))
  }
}

/**
 * 汇总：比率按**样本宏平均**，计数求和。
 * 为什么不用微平均：每个样本的规则数不同（1~2 条），按分母加权会让「规则多的样本」
 * 主导整体分数，掩盖小样本上的系统性错误。宏平均配合样本明细表，才能看出「哪类需求在退化」。
 *
 * 每个指标同时给出「实际参与计算的样本数 / 总样本数」。缺测样本被跳过时，
 * 分数看起来仍然漂亮——不把分母亮出来，等于允许「少测就高分」。
 */
export function aggregateWithCoverage(results = [], totalSamples = results.length) {
  const metrics = {}
  const coverage = {}
  for (const key of Object.keys(METRIC_DEFS)) {
    const def = METRIC_DEFS[key]
    const values = results.map((item) => item.metrics?.[key]).filter((value) => typeof value === 'number')
    coverage[key] = { measured: values.length, total: totalSamples, complete: values.length === totalSamples }
    if (!values.length) { metrics[key] = null; continue }
    metrics[key] = def.kind === 'count' ? values.reduce((a, b) => a + b, 0) : values.reduce((a, b) => a + b, 0) / values.length
  }
  return { metrics, coverage }
}

export function aggregate(results = []) {
  return aggregateWithCoverage(results, results.length).metrics
}

/**
 * 结构分与语义分：分开算，避免「JSON 全过 = 质量 100」。
 *
 * 语义分包含需求覆盖率与规则覆盖率（A6.5），它们和 ruleF1 一样是「越高越好」；
 * 场景遗漏率方向相反，单列在 semanticDetail 里，不混进平均——把方向相反的指标
 * 直接算术平均，等于用「漏得更多」去抬高语义分。
 * 不输出单一综合分：任何把结构分和语义分合成一个数的公式，都会被用来
 * 让「结构 100 / 语义 40」看起来像 70 分及格。
 */
export const STRUCTURE_KEYS = Object.freeze(['schemaValidRate', 'actionValidRate', 'refValidRate'])
export const SEMANTIC_KEYS = Object.freeze(['ruleF1', 'traceCompleteness', 'ruleAssertionMappingRate',
  'scenarioRequirementAccuracy', 'requirementCoverage', 'ruleCoverage'])
export const SEMANTIC_LOWER_KEYS = Object.freeze(['scenarioOmissionRate', 'weakAssertionRatio'])

export function scoreGroups(metrics) {
  const mean = (keys) => {
    const values = keys.map((key) => metrics[key]).filter((value) => typeof value === 'number')
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
  }
  return {
    structure: mean(STRUCTURE_KEYS),
    semantic: mean(SEMANTIC_KEYS),
    formula: {
      structure: `mean(${STRUCTURE_KEYS.join(', ')})`,
      semantic: `mean(${SEMANTIC_KEYS.join(', ')})`,
      semanticLowerIsBetter: SEMANTIC_LOWER_KEYS,
      note: '结构分与语义分分开统计，不合成单一总分；方向相反的指标不参与平均。'
    },
    semanticDetail: Object.fromEntries([...SEMANTIC_KEYS, ...SEMANTIC_LOWER_KEYS].map((key) => [key, metrics[key] ?? null]))
  }
}
