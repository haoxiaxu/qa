/** One case contract shared by AI, table projection and runtime. No I/O or platform code. */
export const CASE_SCHEMA_VERSION = 3
export const EXECUTION_MODES = Object.freeze(['agent', 'script', 'manual'])
export const executionModeOf = (c) => c?.executionMode || 'script'
export const caseRequiresWrite = (c) => c?.sideEffects === 'write'
export const CASE_DIMENSIONS = Object.freeze(['positive', 'boundary', 'exception', 'permission', 'idempotent', 'consistency', 'tracking', 'visual'])
/**
 * Agent 预期的验证契约。
 *
 * 为什么预期值必须落在这里：值如果由执行期模型自己填，模型把「未收藏」同时写成
 * 预期和实际，程序就会得到一个恒真的检查。所以人审核的是 kind + value，
 * 执行器只能按同一组 kind/value 去浏览器读真实值，PASS/FAIL 由程序比较。
 *
 * 全部是通用浏览器能力，不为任何业务写解释器，因此不重新引入业务 Oracle。
 */
export const VERIFY_KINDS = Object.freeze(['visible', 'hidden', 'textEquals', 'textContains', 'valueEquals',
  'checked', 'count', 'attributeEquals', 'urlEquals', 'urlContains'])
const VERIFY_NO_VALUE = new Set(['visible', 'hidden'])
const VERIFY_NUMBER = new Set(['count'])
const VERIFY_BOOLEAN = new Set(['checked'])
const VERIFY_ATTRIBUTE = new Set(['attributeEquals'])
const VERIFY_FIELDS = ['kind', 'targetHint', 'value', 'attribute', 'requiresReload']
export const isObject = (x) => Boolean(x && typeof x === 'object' && !Array.isArray(x))
export const canonical = (x) => Array.isArray(x) ? x.map(canonical) : isObject(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canonical(x[k])])) : x
export const sameValue = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
const text = (x) => String(x ?? '').trim()
export function textLines(value) {
  if (Array.isArray(value)) return value.map(text).filter(Boolean)
  return text(value).split(/\r?\n/).map((s) => s.replace(/^\s*\d+[.、)]\s*/, '').trim()).filter(Boolean)
}

/**
 * 校验并规范化一条 Agent 预期的验证契约。
 *
 * 返回规范化后的契约（字符串 trim 过），校验失败直接抛错：
 * 这里宁可拒绝生成，也不允许「先跑起来再解释」。
 */
export function validateVerification(expected) {
  const id = expected?.id || '(无编号)'
  const verification = expected?.verification
  if (!isObject(verification)) throw new Error(`预期 ${id} 缺少 verification 验证契约`)
  const unknown = Object.keys(verification).filter((key) => !VERIFY_FIELDS.includes(key))
  if (unknown.length) throw new Error(`预期 ${id} 的 verification 有未知字段：${unknown.join('、')}`)
  if (!VERIFY_KINDS.includes(verification.kind)) throw new Error(`预期 ${id} 的验证类型不合法：${verification.kind}`)
  const hint = verification.targetHint === undefined ? undefined : text(verification.targetHint)
  if (verification.targetHint !== undefined && !hint) throw new Error(`预期 ${id} 的 targetHint 必须为非空字符串`)
  if (verification.requiresReload !== undefined && typeof verification.requiresReload !== 'boolean') {
    throw new Error(`预期 ${id} 的 requiresReload 必须为布尔值`)
  }
  const attribute = verification.attribute === undefined ? undefined : text(verification.attribute)
  if (VERIFY_ATTRIBUTE.has(verification.kind)) {
    if (!attribute) throw new Error(`预期 ${id} 的 attributeEquals 必须给出 attribute`)
    if (/token|password|secret|cookie/i.test(attribute)) throw new Error(`预期 ${id} 不能检查凭据类属性`)
  } else if (verification.attribute !== undefined) {
    throw new Error(`预期 ${id} 只有 attributeEquals 可以声明 attribute`)
  }
  const out = { kind: verification.kind }
  if (hint !== undefined) out.targetHint = hint
  if (VERIFY_NO_VALUE.has(verification.kind)) {
    if (verification.value !== undefined) throw new Error(`预期 ${id} 的 ${verification.kind} 不接受 value`)
  } else {
    if (verification.value === undefined) throw new Error(`预期 ${id} 缺少明确的验证值`)
    if (VERIFY_NUMBER.has(verification.kind) && !Number.isInteger(verification.value)) throw new Error(`预期 ${id} 的 count 验证值必须为非负整数`)
    if (VERIFY_BOOLEAN.has(verification.kind) && typeof verification.value !== 'boolean') throw new Error(`预期 ${id} 的 checked 验证值必须为布尔值`)
    if (!VERIFY_NUMBER.has(verification.kind) && !VERIFY_BOOLEAN.has(verification.kind) && typeof verification.value !== 'string') {
      throw new Error(`预期 ${id} 的验证值必须为字符串`)
    }
    if (VERIFY_NUMBER.has(verification.kind) && verification.value < 0) throw new Error(`预期 ${id} 的 count 验证值不能为负数`)
    if (!VERIFY_NUMBER.has(verification.kind) && !VERIFY_BOOLEAN.has(verification.kind)
      && verification.kind !== 'valueEquals' && !text(verification.value)) throw new Error(`预期 ${id} 的验证值不能为空`)
    out.value = typeof verification.value === 'string' ? text(verification.value) : verification.value
  }
  if (attribute !== undefined) out.attribute = attribute
  if (verification.requiresReload !== undefined) out.requiresReload = verification.requiresReload
  return out
}

/** 审核表「验证方式」列的人读文本；审核人看到的是执行器真正会做的比较。 */
export function verificationText(modelOrVerification) {
  const verification = modelOrVerification?.verification || modelOrVerification
  if (!isObject(verification) || !verification.kind) return ''
  const value = verification.value === undefined ? ''
    : `：${verification.kind === 'attributeEquals' ? `${verification.attribute}=` : ''}${String(verification.value)}`
  const hint = verification.targetHint ? `；定位提示：${verification.targetHint}` : ''
  const reload = verification.requiresReload === true ? '；刷新后验证' : ''
  return `${verification.kind}${value}${hint}${reload}`
}

export function normalizeCaseModel(raw, { legacy = false } = {}) {
  if (!isObject(raw)) throw new Error('用例模型必须是对象')
  const version = raw.schemaVersion ?? (legacy ? 1 : CASE_SCHEMA_VERSION)
  if (![1, 2, 3].includes(version) || (version === 1 && !legacy)) throw new Error('新用例必须使用 schemaVersion: 2 或 3')
  const mode = raw.executionMode || 'script'
  if (!EXECUTION_MODES.includes(mode) || (version < 3 && mode !== 'script')) throw new Error('executionMode 不合法；agent/manual 需要 schemaVersion: 3')
  const model = {
    schemaVersion: version,
    ...(raw.id ? { id: text(raw.id) } : {}),
    module: text(raw.module), title: text(raw.title), reqs: raw.reqs || [], tier: raw.tier, prio: raw.prio,
    dimension: raw.dimension || null, fingerprint: raw.fingerprint || '',
    preconditions: textLines(raw.preconditions), inputs: textLines(raw.inputs),
    steps: [], expected: [], assert: raw.assert
  }
  if (version === 3) {
    model.executionMode = mode
    if (!['read', 'write'].includes(raw.sideEffects)) throw new Error('schemaVersion: 3 必须声明 sideEffects: read/write')
    model.sideEffects = raw.sideEffects
    model.identity = raw.identity || 'admin'
    if (!['admin', 'provider', 'viewer', 'anonymous'].includes(model.identity)) throw new Error('identity 不合法')
    // 可选业务角色：只做序列化与格式校验，是否存在、环境是否配置由 preflight 判定。
    // 缺省时不写字段，历史用例的模型 JSON 与 Excel 保持原样。
    if (raw.businessRole !== undefined) {
      if (typeof raw.businessRole !== 'string' || !text(raw.businessRole)) throw new Error('businessRole 必须为非空字符串')
      model.businessRole = text(raw.businessRole)
    }
    // 可选数据引用：U3 只保证透传（U4 负责校验），避免未经 U4 时模型序列化把字段丢掉。
    if (raw.dataRefs !== undefined) {
      if (!Array.isArray(raw.dataRefs)) throw new Error('dataRefs 必须为数组')
      model.dataRefs = raw.dataRefs.map((item) => (isObject(item) ? { ...item } : item))
    }
    if (mode === 'agent' && raw.tier !== 'ui') throw new Error('首版 agent 仅支持 ui；其他端层使用 script/manual')
    if (mode === 'manual') {
      if (!text(raw.manualReason)) throw new Error('manual 必须填写 manualReason')
      model.manualReason = text(raw.manualReason)
    }
  }
  if (version === 1) {
    model.steps = textLines(raw.steps).map((s, i) => ({ id: `S${i + 1}`, text: s }))
    model.expected = textLines(raw.expected).map((s, i) => ({ id: `E${i + 1}`, text: s }))
    return model
  }
  for (const field of ['module', 'title']) if (typeof raw[field] !== 'string' || !raw[field].trim()) throw new Error(`${field} 必须为非空字符串`)
  if (!Array.isArray(raw.reqs) || raw.reqs.some((r) => typeof r !== 'string' || !r.trim())) throw new Error('reqs 必须为需求编号数组')
  if (!['ui','api','track','visual'].includes(raw.tier) || !['P0','P1','P2'].includes(raw.prio)) throw new Error('tier/prio 不合法')
  for (const field of ['preconditions','inputs']) if (!Array.isArray(raw[field]) || raw[field].some((x) => typeof x !== 'string' || !x.trim())) throw new Error(`${field} 必须为字符串数组`)
  if (!CASE_DIMENSIONS.includes(model.dimension)) throw new Error('用例必须显式指定合法 dimension')
  for (const field of ['steps', 'expected']) {
    if (!Array.isArray(raw[field]) || !raw[field].length) throw new Error(`${field} 必须是非空结构化数组`)
    const ids = new Set()
    model[field] = raw[field].map((item) => {
      if (!isObject(item) || !/^[A-Za-z][\w-]*$/.test(item.id || '') || !text(item.text)) throw new Error(`${field} 每项必须有 id 和 text`)
      if (ids.has(item.id)) throw new Error(`${field} 存在重复 id: ${item.id}`)
      const allowed = field === 'steps' ? ['id','text','action','args'] : ['id','text','check','verifies','ruleId','verification']
      if (Object.keys(item).some((k) => !allowed.includes(k))) throw new Error(`${field}.${item.id} 有未知字段`)
      if (item.ruleId !== undefined && (typeof item.ruleId !== 'string' || !text(item.ruleId))) throw new Error(`${field}.${item.id} 的 ruleId 必须为非空字符串`)
      ids.add(item.id)
      return { ...item, text: text(item.text) }
    })
  }
  if (mode !== 'script') {
    if (raw.assert != null) throw new Error('agent/manual 不使用固定 assert')
    for (const s of model.steps) if (s.action || s.args) throw new Error('agent/manual 步骤只使用自然语言')
    for (const e of model.expected) if (e.check || e.verifies) throw new Error('agent/manual 预期不能绑定固定 Oracle')
    if (mode === 'agent') {
      // 历史 schemaVersion 3 任务可能没有 verification：读取允许，执行前由 preflight 拦下并要求重新审核。
      for (const e of model.expected) {
        if (e.verification) e.verification = validateVerification(e)
        else if (!legacy) throw new Error(`预期 ${e.id} 缺少 verification 验证契约；新用例必须声明验证方式与已审核的预期值`)
      }
    } else {
      for (const e of model.expected) if (e.verification) throw new Error('manual 预期由人执行，不接受 verification')
    }
    model.assert = null
    return model
  }
  if (model.expected.some((e) => e.verification)) throw new Error('script 预期使用 check/verifies 执行，不接受 verification')
  if (!isObject(raw.assert) || typeof raw.assert.type !== 'string') throw new Error('缺少 assert.type')
  if (raw.assert.type === 'ui.expect') {
    const setup = model.steps.map((s) => {
      if (!text(s.action)) throw new Error(`步骤 ${s.id} 缺少可执行 action`)
      return { action: s.action, ...(s.args === undefined ? {} : { args: s.args }) }
    })
    const checks = model.expected.map((e) => {
      if (!isObject(e.check)) throw new Error(`预期 ${e.id} 缺少可执行 check`)
      return e.check
    })
    const compiled = { type: 'ui.expect', setup, checks }
    if (Object.keys(raw.assert).some((k) => !['type', 'setup', 'checks'].includes(k))) throw new Error('ui.expect 包含未知字段')
    for (const k of ['setup', 'checks']) {
      if (raw.assert[k] !== undefined && !sameValue(raw.assert[k], compiled[k])) throw new Error(`assert.${k} 与结构化用例内容不一致`)
    }
    model.assert = compiled
  } else {
    for (const s of model.steps) if (s.action || s.args) throw new Error('具名解释器的步骤由解释器执行，不能混入独立 action')
    for (const e of model.expected) {
      if (e.verification) throw new Error(`预期 ${e.id} 使用 check 执行，不接受 verification`)
      if (e.verifies !== raw.assert.type || e.check) throw new Error(`预期 ${e.id} 必须通过 verifies 绑定具名解释器 ${raw.assert.type}`)
    }
  }
  return model
}

export function projectCaseModel(model) {
  return {
    用例编号: model.id || '', 所属模块: model.module, 需求出处: model.reqs.join('、'), 用例标题: model.title,
    端层: ({ api: '接口', ui: '界面', track: '埋点', visual: '视觉' })[model.tier], 优先级: model.prio,
    前置条件: model.preconditions.join('；'), 输入数据: model.inputs.join('；'),
    测试步骤: model.steps.map((s, i) => `${i + 1}. ${s.text}`).join('\n'),
    预期结果: model.expected.map((s, i) => `${i + 1}. ${s.text}`).join('\n'),
    验证方式: model.expected.map((s) => verificationText(s)).filter(Boolean).join('\n'),
    断言定义: model.assert ? JSON.stringify(model.assert) : '', 模型定义: JSON.stringify(model), 测试维度: model.dimension || '',
    ...(model.schemaVersion === 3 ? { 执行模式: executionModeOf(model), 写操作: model.sideEffects === 'write' ? '是' : '否' } : {})
  }
}
