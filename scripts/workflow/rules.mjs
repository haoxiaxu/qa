/**
 * 业务规则拆解的结构校验。
 *
 * 规划阶段需要的是「一条规则 = 一个条件 + 一个可核对结果」，而不是「一段需求原文」。
 * 这里只做结构校验，不替模型判断业务：
 *   - 原文引用必须能在原文块里找到（防止模型把需求改写成自己好写的版本）；
 *   - 每个需求块至少要拆出一条规则（否则规划会漏功能）；
 *   - 推断内容（原文没规定的默认值、必选校验、重复提交）只能标 toConfirm/risk；
 *   - 依赖未解析图示的规则不能标 confirmed。
 *
 * ## 为什么 basis/status 必须显式
 *
 * 旧实现把「缺失」当成默认值：`basis ?? requirement`、`status ?? (inference ? toConfirm : confirmed)`。
 * 一行漏字段的模型输出就这样被补成「原文要求且已确认」——审核表上看起来有出处，
 * 实际上是模型自己编的，而且不需要任何人确认。现在缺失、非法一律拒绝本批，
 * 不再用默认值把不完整的输出升级成 confirmed。
 *
 * 规则编号由工作流按原文块分配，避免多批生成时模型给出重复编号。
 */
import { checkBelongsToOracle } from '../../config/oracle-checks.mjs'
import { validateEvidenceRefs } from './evidence/evidence-validator.mjs'

export const normalize = (value) => String(value ?? '').replace(/\s+/g, '').trim()

/** 规则依据与状态的取值域。缺一不可，不做默认值兜底。 */
export const RULE_BASES = Object.freeze(['requirement', 'inference'])
export const RULE_STATUSES = Object.freeze(['confirmed', 'toConfirm', 'risk'])
/** 原文里出现这些词，说明规则真正依赖的是图里的内容，不是文字。 */
const FIGURE_WORDS = /(如图|如下图|如上图|见图|图示|截图|弹窗如上)/

/** 规则编号：RULE-<原文块号>-<序号>，与 blockId 绑定，跨批次也不会撞号。 */
export function ruleIdOf(blockId, seq) {
  return `RULE-${String(blockId).replace(/^B/i, '')}-${String(seq).padStart(2, '0')}`
}

/** 需求及其前置/后置条件对应的原文块 id。 */
export function blocksOf(requirement) {
  return [requirement.blockId, ...(requirement.context || []).map((item) => item.blockId)].filter(Boolean)
}

/** 某个需求可用的原文（正文 + 前置/后置条件），供提示词与规则校验共用。 */
export function requirementSource(requirement, blocks) {
  const byId = blocks instanceof Map ? blocks : new Map((blocks || []).map((b) => [b.id, b]))
  const parts = []
  for (const id of blocksOf(requirement)) {
    const block = byId.get(id)
    if (!block) continue
    parts.push({ blockId: id, text: block.text, imageRefs: block.imageRefs || [], unresolvedImageRef: Boolean(block.unresolvedImageRef),
      imageAnalyzed: imageEvidenceOf(block).analyzed })
  }
  return parts
}

/**
 * 图片证据：只有真的被 OCR/视觉模型读过才算解析。
 *
 * `imageRefs[].exported` 只说明文件导出成功，不能当成「内容已被理解」——
 * 这正是上一版把图片规则标成 confirmed 的原因。
 */
export function imageEvidenceOf(block) {
  const refs = Array.isArray(block?.imageRefs) ? block.imageRefs : []
  const analyzedRefs = refs.filter((ref) => ref && (ref.analyzed === true || ref.vision === true || ref.ocr === true))
  const analyzed = Boolean(block?.imageAnalyzed) || (refs.length > 0 && analyzedRefs.length === refs.length)
  return {
    hasImage: refs.length > 0, analyzed, unresolved: Boolean(block?.unresolvedImageRef),
    refs: refs.map((ref) => ({ relationId: ref.relationId || '', name: ref.name || '', target: ref.target || '',
      exported: Boolean(ref.exported), analyzed: ref.analyzed === true || ref.vision === true || ref.ocr === true }))
  }
}

/**
 * 规则是否依赖图片内容；依赖时给出原因（写进 rule.reason 与审核表）。
 *
 * 判定口径（PR 4B 收紧）：
 *   1. 规则自己声明 imageDependent=true —— 模型看得到图片关系与解析状态，它最清楚；
 *   2. 原文块提到图示却没有内嵌图片（unresolved）—— 依赖必然成立；
 *   3. 块里有图但**没有解析** —— 一律按「依赖图片」处理。
 *      「没写如图」不能证明规则与图无关：正常写法是正文写半句、图里补全字段与默认值，
 *      关键词只是提示，不是证据。旧实现把「没有关键词」当成「不依赖」，正是图片规则
 *      被误确认的入口。要判不依赖，必须先有解析结果，或由人工显式确认。
 * 声明 false 但 1/2/3 成立时返回 contradiction，由调用方拒绝——
 * 模型不能靠「我说不依赖」绕过未解析图片。
 */
export function imageDependencyOf(block, quote = '', declared) {
  const evidence = imageEvidenceOf(block)
  const keyword = FIGURE_WORDS.test(`${quote} ${block?.text || ''}`)
  const declaredTrue = declared === true
  const declaredFalse = declared === false
  if (evidence.unresolved) {
    return { dependent: true, analyzed: false, declared,
      contradiction: declaredFalse,
      reason: '正文提到图示但该块没有内嵌图片' }
  }
  if (!evidence.hasImage) {
    // 声明依赖图片，但块里根本没有图片：要么声错了，要么图片没导出。
    return declaredTrue
      ? { dependent: true, analyzed: false, declared, reason: '规则声明依赖图片，但该块没有可解析的图片' }
      : { dependent: false, analyzed: true, reason: '', declared }
  }
  if (evidence.analyzed) {
    // 已解析：以规则声明为准；声明 true 时内容可核对，声明 false 也不再是「无证据的猜测」。
    return { dependent: declaredTrue, analyzed: true, reason: '', declared }
  }
  // 有图但没解析：无法证明与图无关，按依赖处理。关键词只用于把原因写得更具体。
  return { dependent: true, analyzed: false, declared,
    contradiction: declaredFalse,
    reason: keyword
      ? '图片未解析（正文提到图示，仅导出文件不算已理解）'
      : '图片未解析，且无法证明本规则与该图无关；按依赖图片处理，需人工确认或补齐解析结果' }
}

/** 单条规则的字段校验。返回问题列表；空数组表示可以入库。 */
function ruleProblems(rule, { block, requirementId, expectRequirement = true, evidence = null } = {}) {
  const problems = []
  const id = String(rule?.id || '').trim()
  const at = id || `规则(${rule?.sourceBlock || '空块'})`
  const condition = String(rule?.condition || '').trim()
  const expected = String(rule?.expected || '').trim()
  if (!/^RULE-[A-Za-z0-9-]+$/.test(id)) problems.push(`${at}：规则编号不合法`)
  if (!String(rule?.sourceBlock || '').trim()) problems.push(`${at}：缺少 sourceBlock`)
  if (!expectRequirement) problems.push(`${at}：原文块 ${rule?.sourceBlock || '(空)'} 不属于本任务任何需求`)
  else if (!requirementId) problems.push(`${at}：原文块 ${rule?.sourceBlock || '(空)'} 不属于本批需求`)
  // basis/status 必须显式来自模型输出：不在这两个取值域里就直接拒绝，不做默认值。
  if (!RULE_BASES.includes(rule?.basis)) problems.push(`${at}：basis 必须明确为 requirement 或 inference（收到 ${JSON.stringify(rule?.basis ?? null)}）`)
  if (!RULE_STATUSES.includes(rule?.status)) problems.push(`${at}：status 必须明确为 confirmed/toConfirm/risk（收到 ${JSON.stringify(rule?.status ?? null)}）`)
  if (rule?.basis === 'inference' && rule?.status === 'confirmed') {
    problems.push(`${at}：原文没有规定的内容（inference）不能标 confirmed`)
  }
  const quote = String(rule?.sourceQuote || '').trim()
  if (!quote) problems.push(`${at}：缺少 sourceQuote，无法回到原文`)
  else if (block && !normalize(block.text).includes(normalize(quote))) {
    problems.push(`${at}：sourceQuote 不在 ${rule.sourceBlock} 原文中，不能改写需求`)
  }
  for (const field of ['condition', 'expected']) {
    const value = field === 'condition' ? condition : expected
    if (!value) problems.push(`${at}：缺少 ${field}`)
    else if (/[\r\n]/.test(value)) problems.push(`${at}：${field} 不能换行，一条规则只写一个条件/结果`)
    else if (value.length > 300) problems.push(`${at}：${field} 超过 300 字，疑似把多条规则合成一条`)
  }
  // 图片：没有视觉解析证据时不能 confirmed；状态由调用方降级或拒绝，这里只给结论。
  if (block) {
    if (rule?.imageDependent !== undefined && typeof rule.imageDependent !== 'boolean') {
      problems.push(`${at}：imageDependent 必须是布尔值（收到 ${JSON.stringify(rule.imageDependent)}）`)
    }
    const declared = typeof rule?.imageDependent === 'boolean' ? rule.imageDependent : undefined
    const dependency = imageDependencyOf(block, quote, declared)
    if (dependency.contradiction) {
      problems.push(`${at}：${dependency.reason}，却声明 imageDependent=false；依赖图片的规则不能靠声明绕过图片证据`)
    } else if (dependency.dependent && rule?.status === 'confirmed') {
      problems.push(`${at}：${dependency.reason}，依赖图片的规则不能标 confirmed，请标 toConfirm 并写明待解析原因`)
    }
    if (dependency.dependent && !String(rule?.reason || '').trim()) {
      problems.push(`${at}：${dependency.reason}，必须写 reason 说明待确认原因`)
    }
    // 有证据文档时，依赖图片的规则必须指出「哪张图、图里哪一点」支持它。
    // 否则审核表只能写「这条规则来自图片」，没人能复核。
    if (evidence && dependency.dependent) {
      const refs = Array.isArray(rule?.evidenceRefs) ? rule.evidenceRefs : []
      if (!refs.length) problems.push(`${at}：依赖图片的证据，但没有任何 evidenceRefs（必须写明哪张图、图里哪一点支持这条规则）`)
    }
  }
  if (evidence && Array.isArray(rule?.evidenceRefs) && rule.evidenceRefs.length) {
    for (const problem of validateEvidenceRefs([rule], evidence)) problems.push(problem)
  }
  return problems
}

/**
 * 一批规则的结构校验 + 编号分配（纯函数）。
 *
 * 与 validateRules 的分工：这里是「本批模型输出能不能入库」，**不替模型补默认值**；
 * validateRules 是「整份 rules.json 与 document/index 是否自洽」。
 *
 * @returns {Array} 规范化后的规则（带 id/requirementId/imageEvidence）
 */
export function normalizeRuleBatch(rawRules, { requirementIds, ownedBy, blocks, evidence = null } = {}) {
  const list = Array.isArray(rawRules) ? rawRules : []
  if (!list.length) throw new Error('模型没有返回任何规则')
  const byId = blocks instanceof Map ? blocks : new Map((blocks || []).map((b) => [b.id, b]))
  const expect = new Set(requirementIds || [])
  const problems = []
  const perBlock = new Map()
  const batch = []
  for (const rule of list) {
    const sourceBlock = String(rule?.sourceBlock || '').trim()
    const requirementId = ownedBy?.get(sourceBlock) || ''
    if (!sourceBlock) { problems.push('规则缺少 sourceBlock'); continue }
    if (!requirementId) { problems.push(`规则引用了不属于本批需求的原文块 ${sourceBlock}`); continue }
    if (expect.size && !expect.has(requirementId)) { problems.push(`规则越批引用了 ${requirementId}`); continue }
    const block = byId.get(sourceBlock)
    if (!block) { problems.push(`规则引用了不存在的原文块 ${sourceBlock}`); continue }
    const seq = (perBlock.get(sourceBlock) || 0) + 1
    perBlock.set(sourceBlock, seq)
    const evidenceRefs = (Array.isArray(rule?.evidenceRefs) ? rule.evidenceRefs : [])
      .map((ref) => ({ evidenceId: String(ref?.evidenceId || '').trim(), type: String(ref?.type || '').trim(),
        claim: String(ref?.claim || '').trim() }))
    const candidate = {
      id: ruleIdOf(sourceBlock, seq), requirementId, sourceBlock,
      sourceQuote: String(rule?.sourceQuote || '').trim(),
      condition: String(rule?.condition || '').trim(),
      expected: String(rule?.expected || '').trim(),
      basis: rule?.basis,
      status: rule?.status,
      reason: String(rule?.reason || '').trim(),
      ...(evidenceRefs.length ? { evidenceRefs } : {}),
      // 模型显式声明的图片依赖：有它就以它为准（再由图片证据交叉校验），
      // 没有就退回「块证据 + 关键词」的保守推断。两种来源都记进 imageEvidence。
      ...(typeof rule?.imageDependent === 'boolean' ? { imageDependent: rule.imageDependent } : {})
    }
    const found = ruleProblems(candidate, { block, requirementId, evidence })
    if (found.length) { problems.push(...found); continue }
    const dependency = imageDependencyOf(block, candidate.sourceQuote, candidate.imageDependent)
    batch.push({ ...candidate, imageEvidence: { blockId: sourceBlock, ...imageEvidenceOf(block),
      dependent: dependency.dependent, declared: candidate.imageDependent ?? null } })
  }
  // 每条需求至少一条规则：整批一起算，避免某条需求被静默漏掉。
  const covered = new Set(batch.map((rule) => rule.requirementId))
  for (const id of requirementIds || []) if (!covered.has(id)) problems.push(`需求 ${id} 没有拆出规则`)
  if (problems.length) throw new Error(problems.join('\n'))
  return batch
}

/** 整份 rules.json 与原文/需求索引的自洽校验（入库后再跑一次，防止跨批拼接出错）。 */
export function validateRules(doc, document, index, evidence = null) {
  const rules = Array.isArray(doc?.rules) ? doc.rules : []
  if (!rules.length) throw new Error('rules.json 没有规则，不能进入场景规划')
  const blocks = new Map((document.blocks || []).map((block) => [block.id, block]))
  const requirements = index.requirements || []
  const problems = []
  const ids = new Set()
  const byBlock = new Map()
  const owned = new Set(requirements.flatMap((requirement) => blocksOf(requirement)))

  for (const rule of rules) {
    const id = String(rule?.id || '').trim()
    if (ids.has(id)) problems.push(`${id || '(空编号)'}：规则编号重复`)
    ids.add(id)
    const block = blocks.get(rule.sourceBlock)
    if (!block) {
      problems.push(`${id || '(空编号)'}：引用了不存在的原文块 ${rule.sourceBlock || '(空)'}`)
      continue
    }
    problems.push(...ruleProblems(rule, {
      block, requirementId: rule.requirementId || '', expectRequirement: owned.has(rule.sourceBlock), evidence
    }))
    // 已落盘的图片依赖标记必须与图片证据一致：把 dependent 改成 false 是绕过
    // 「未解析图片不能 confirmed」最省事的一条路，这里直接拒绝。
    const declared = typeof rule?.imageDependent === 'boolean' ? rule.imageDependent : undefined
    const dependency = imageDependencyOf(block, rule.sourceQuote, declared)
    const persisted = rule?.imageEvidence?.dependent
    if (typeof persisted === 'boolean' && persisted !== dependency.dependent) {
      problems.push(`${id || '(空编号)'}：图片依赖标记（${persisted}）与图片证据（${dependency.dependent}）不一致，疑似被改写`)
    }
    byBlock.set(rule.sourceBlock, (byBlock.get(rule.sourceBlock) || 0) + 1)
  }

  for (const requirement of requirements) {
    if (!blocksOf(requirement).some((id) => byBlock.has(id))) problems.push(`需求 ${requirement.id} 没有拆出任何规则`)
  }
  if (problems.length) throw new Error(`业务规则校验未通过：\n${problems.join('\n')}`)
  return rules
}

/**
 * 规则覆盖到的检查标识 → 断言能力校验（供 trace 校验复用）。
 * 只做一件事：规则声明的检查必须是真实可执行能力，而不是自造的名字。
 */
export function checkCoverageOf(rule, assertType) {
  const results = []
  for (const check of rule?.checks || []) {
    results.push({ check: String(check), ...checkBelongsToOracle(check, assertType) })
  }
  return results
}
