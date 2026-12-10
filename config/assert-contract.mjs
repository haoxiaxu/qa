import { validateOracleSpec } from './oracles.mjs'
import { EXPECT_PREDICATES, PAGE_REF } from './expects.mjs'
import { UI_REFS, UI_ACTION_NAMES, UI_WRITE_ACTIONS } from './ui-contract.mjs'
export const assertionRequiresWrite = (spec) => spec?.type === 'ui.intentRoute' || spec?.requiresWrite === true ||
  (spec?.type === 'ui.expect' && (spec.setup || []).some((s) => UI_WRITE_ACTIONS.includes(s.action)))
const object = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v))
const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim())
const booleanFields = new Set(['requireMascot','allowTruncate','requireModeSelect','requirePlaceholder','requireUpload','requireSend','assertExclusive','expectReply','expectNoNewMessage','expectReentrant','requireNews','forbidTable','forbidPlainTextOnly','forbidHorizontalScroll','expectNameMatch','forbidDuplicates','expectAppendOnly','forbidServerError','expectRecover','expectPersistAfterReload','expectNoFullReload','forbidCardStream','expectStructured','expectRadioGroup','forbidCrossCityChoice','confirmEnabled','expectCrossCityHint','forbidQuoteSheet','expectStayOpen','expectStayOnDetail','expectReopen','requiresWrite','expectDenied','requireList','expectHit','expectEmpty','expectTitleMatch','descending','stable','rejectInvalid','expectRecordIdMatch','requireOrgSwitch','requireNumeric','requireVisible','requireRows','requireExport','allowZero','expectSequential','expectDescending','expectUniqueOrg'])
const arrayFields = new Set(['names','contains','requireGroups','requireMenuItems','entries','fields','metrics','capabilityOptions','expectReplyLabel','expectImageParams','expectMessage','expectButtons','optionTexts','forbidInternalFields','exact','fuzzy','payloads','columns','pick','table','via','contains','forbid'])
const positiveNumbers = new Set(['minCards','maxLines','exactCards','timeoutMs','minRows','minOptions','maxOptions','maxDelta','tolerance','minLength'])

/**
 * 字段的取值类型 —— 供用例生成阶段的「动作/断言签名清单」直接给出，
 * 避免模型写出 `expectPrompt: true` 这类语法正确、契约不认的值。
 */
export function assertFieldType(name) {
  if (name === 'outcome') return 'normal|crossCity'
  if (name === 'action') return 'apply|quote'
  if (name === 'targetModule') return 'transfer|opportunity'
  if (name === 'expectRadioGroup') return 'string（单选组名称）'
  if (name === 'optionTexts') return '{yes:string,no:string}'
  if (name === 'expectPreset') return 'boolean|string'
  if (booleanFields.has(name)) return 'boolean'
  if (arrayFields.has(name)) return 'string[]'
  if (positiveNumbers.has(name) || name === 'maxLeaked') return 'int'
  return 'string'
}

/** Validate nested values as well as names, using the same contract at import and execution. */
export function validateAssertion(spec) {
  const errors = validateOracleSpec(spec)
  if (!object(spec)) return errors
  if (spec.type === 'ui.expect') {
    if (!Array.isArray(spec.setup) || !spec.setup.length) errors.push('ui.expect.setup 必须有明确的初始化动作')
    for (const [i, step] of (Array.isArray(spec.setup) ? spec.setup : []).entries()) {
      if (!object(step) || !UI_ACTION_NAMES.includes(step.action)) errors.push(`setup[${i}].action 未注册`)
      else {
        if (Object.keys(step).some((k) => !['action','args'].includes(k))) errors.push(`setup[${i}] 有未知字段`)
        if (step.args !== undefined && (!object(step.args) || Object.keys(step.args).length)) errors.push(`setup[${i}].args 当前动作不接受参数`)
      }
    }
    if (!Array.isArray(spec.checks) || spec.checks.length < 2) errors.push('ui.expect.checks 至少有两条独立断言')
    const seen = new Set()
    for (const [i, c] of (Array.isArray(spec.checks) ? spec.checks : []).entries()) {
      const at = `checks[${i}]`
      if (!object(c)) { errors.push(`${at} 必须是对象`); continue }
      if (Object.keys(c).some((k) => !['ref','pred','value'].includes(k))) errors.push(`${at} 有未知字段`)
      const rule = EXPECT_PREDICATES[c.pred]
      if (!rule) { errors.push(`${at}.pred 未注册`); continue }
      const url = ['urlContains','urlEquals'].includes(c.pred)
      if (url ? c.ref !== PAGE_REF : !UI_REFS.includes(c.ref)) errors.push(`${at}.ref 与谓词不匹配或未注册`)
      if (!rule.value && Object.hasOwn(c,'value')) errors.push(`${at} 不接受 value`)
      if (rule.value && c.value === undefined) errors.push(`${at} 缺少 value`)
      if (['count','countGte'].includes(c.pred)) {
        if (!Number.isInteger(c.value) || c.value < 0) errors.push(`${at}.value 必须为非负整数`)
      } else if (c.pred === 'attrEquals') {
        if (!object(c.value) || typeof c.value.name !== 'string' || !c.value.name || typeof c.value.value !== 'string' || Object.keys(c.value).some(k => !['name','value'].includes(k))) errors.push(`${at}.value 必须为 {name:string,value:string}`)
      } else if (rule.value && (typeof c.value !== 'string' || !c.value.trim())) errors.push(`${at}.value 必须为非空字符串`)
      if (url && typeof c.value === 'string' && (!c.value.startsWith('/') || c.value.startsWith('//') || /[?#]/.test(c.value))) errors.push(`${at}.value 必须是 pathname`)
      const key = JSON.stringify(c)
      if (seen.has(key)) errors.push(`${at} 重复断言不能算独立预期`)
      seen.add(key)
    }
    return errors
  }
  for (const [key, value] of Object.entries(spec)) {
    if (key === 'type') continue
    if (key === 'expectReplyLabel') { if (typeof value !== 'string' || !value.trim()) errors.push(`${key} 必须为非空字符串`); continue }
    if (['expectImageParams','forbidUnrelated'].includes(key)) { if (typeof value !== 'boolean') errors.push(`${key} 必须为 boolean`); continue }
    if (key === 'expectRadioGroup') { if (typeof value !== 'string' || !value.trim()) errors.push(`${key} 必须为非空字符串`); continue }
    if (key === 'optionTexts') { if (!object(value) || typeof value.yes !== 'string' || typeof value.no !== 'string' || Object.keys(value).some(k => !['yes','no'].includes(k))) errors.push(`${key} 必须为 {yes:string,no:string}`); continue }
    if (booleanFields.has(key)) {
      if (typeof value !== 'boolean') errors.push(`${key} 必须为 boolean`)
    } else if (arrayFields.has(key)) {
      if (!strings(value)) errors.push(`${key} 必须为字符串数组`)
      if (Array.isArray(value) && !value.length && !['entries','capabilityOptions'].includes(key)) errors.push(`${key} 不得为空数组`)
    } else if (positiveNumbers.has(key) || key === 'maxLeaked') {
      if (!Number.isInteger(value) || value < (key === 'maxLeaked' ? 0 : 1)) errors.push(`${key} 必须为有效整数`)
    } else if (key === 'rules') {
      if (spec.type === 'api.searchSort') {
        if (!Array.isArray(value) || !value.length || value.some(v => !Number.isInteger(v))) errors.push('rules 必须为非空整数数组')
      } else if (!object(value) || !Object.keys(value).length || Object.values(value).some(v => !strings(v) || !v.length)) errors.push('rules 必须是档位到非空字段数组的映射')
    } else if (key === 'expectPreset') {
      if (typeof value !== 'boolean' && typeof value !== 'string') errors.push('expectPreset 必须为 boolean 或 string')
    } else if (typeof value !== 'string' || !value.trim()) errors.push(`${key} 必须为非空字符串`)
  }
  if (spec.outcome !== undefined && !['normal','crossCity'].includes(spec.outcome)) errors.push('outcome 必须为 normal/crossCity')
  if (spec.action !== undefined && !['apply','quote'].includes(spec.action)) errors.push('action 必须为 apply/quote')
  if (spec.targetModule !== undefined && !['transfer','opportunity'].includes(spec.targetModule)) errors.push('targetModule 必须为 transfer/opportunity')
  if (spec.choice !== undefined && !['yes','no','close','cancel'].includes(spec.choice)) errors.push('choice 不合法')
  return errors
}
