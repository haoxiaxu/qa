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
 * 规则编号由工作流按原文块分配，避免多批生成时模型给出重复编号。
 */

const normalize = (value) => String(value ?? '').replace(/\s+/g, '').trim()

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
    parts.push({ blockId: id, text: block.text, imageRefs: block.imageRefs || [], unresolvedImageRef: Boolean(block.unresolvedImageRef) })
  }
  return parts
}

export function validateRules(doc, document, index) {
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
    const at = id || '(空编号)'
    if (!/^RULE-[A-Za-z0-9-]+$/.test(id)) problems.push(`${at}：规则编号不合法`)
    if (ids.has(id)) problems.push(`${at}：规则编号重复`)
    ids.add(id)
    const block = blocks.get(rule.sourceBlock)
    if (!block) {
      problems.push(`${at}：引用了不存在的原文块 ${rule.sourceBlock || '(空)'}`)
      continue
    }
    if (!owned.has(rule.sourceBlock)) problems.push(`${at}：原文块 ${rule.sourceBlock} 不属于任何需求`)
    const quote = String(rule.sourceQuote || '').trim()
    if (!quote) problems.push(`${at}：缺少 sourceQuote，无法回到原文`)
    else if (!normalize(block.text).includes(normalize(quote))) {
      problems.push(`${at}：sourceQuote 不在 ${rule.sourceBlock} 原文中，不能改写需求`)
    }
    for (const field of ['condition', 'expected']) {
      const value = String(rule[field] || '').trim()
      if (!value) problems.push(`${at}：缺少 ${field}`)
      else if (/[\r\n]/.test(value)) problems.push(`${at}：${field} 不能换行，一条规则只写一个条件/结果`)
      else if (value.length > 300) problems.push(`${at}：${field} 超过 300 字，疑似把多条规则合成一条`)
    }
    if (!['requirement', 'inference'].includes(rule.basis)) problems.push(`${at}：basis 必须为 requirement/inference`)
    if (!['confirmed', 'toConfirm', 'risk'].includes(rule.status)) problems.push(`${at}：status 必须为 confirmed/toConfirm/risk`)
    if (rule.basis === 'inference' && rule.status === 'confirmed') {
      problems.push(`${at}：原文没有规定的内容（inference）不能标 confirmed`)
    }
    if (block.unresolvedImageRef && !(block.imageRefs || []).length && rule.status === 'confirmed') {
      problems.push(`${at}：依赖未解析的图示，不能标 confirmed，需补图或标 toConfirm`)
    }
    byBlock.set(rule.sourceBlock, (byBlock.get(rule.sourceBlock) || 0) + 1)
  }

  for (const requirement of requirements) {
    if (!blocksOf(requirement).some((id) => byBlock.has(id))) {
      problems.push(`需求 ${requirement.id} 没有拆出任何规则`)
    }
  }
  if (problems.length) throw new Error(`业务规则校验未通过：\n${problems.join('\n')}`)
  return rules
}
