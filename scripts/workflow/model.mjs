import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { validateDraft, readJsonl } from '../ai/lib.mjs'
import { projectCaseModel, executionModeOf, caseRequiresWrite } from '../../src/domain/case-model.mjs'
import { MODULES } from '../../config/modules.mjs'
import { assertionRequiresWrite, assertFieldType } from '../../config/assert-contract.mjs'
import { UI_REFS, UI_ACTION_NAMES, UI_WRITE_ACTIONS } from '../../config/ui-contract.mjs'
import { EXPECT_PREDICATES } from '../../config/expects.mjs'
import { normalizeDimensions } from '../../config/design-dimensions.mjs'
import { ORACLE_TYPES } from '../../config/oracles.mjs'
import { weakAssertion } from './coverage.mjs'
import { validateRuleScenarios } from './trace.mjs'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/**
 * 动作/元素签名清单 —— 生成阶段唯一需要读的一份契约。
 *
 * 为什么预生成：模型要写 `steps[].action` 就必须知道每个动作能干什么、带什么参数；
 * 让它在源码里翻 `src/pages/*.ts`，每批要多花几分钟且经常反复读同一个文件。
 * 这里把注册表解析成一页 JSON，随批次输入一次性给出。
 */
export function actionCatalog(root = PROJECT_ROOT, { optional = false } = {}) {
  if (optional) {
    try { return actionCatalog(root) }
    catch (error) { return { pages: [], refs: [], actions: [], oracles: {}, predicates: {}, shapes: {}, unavailable: error.message } }
  }
  const source = fs.readFileSync(path.join(root, 'src/pages/elements.ts'), 'utf8')
  const refsBlock = source.slice(source.indexOf('export const UI_ELEMENTS'), source.indexOf('export type ActionContext'))
  const refs = []
  for (const m of refsBlock.matchAll(/^\s*'([\w.]+)':\s*\((\w+)\)\s*=>\s*([^\n,]+),?\s*$/gm)) {
    const expr = m[3].trim()
    const page = (new RegExp(`^${m[2]}\\.(\\w+)`).exec(expr) || [])[1] || null
    refs.push({ ref: m[1], page, element: page ? expr.replace(new RegExp(`^${m[2]}\\.${page}\\.?`), '') : expr })
  }
  const actionsBlock = source.slice(source.indexOf('export const UI_ACTIONS'))
  const heads = []
  const head = /^\s*'([\w.]+)':\s*async\s*\(([^)]*)\)\s*=>\s*\{/gm
  let m
  while ((m = head.exec(actionsBlock))) heads.push({ name: m[1], signature: m[2], index: m.index, bodyStart: head.lastIndex })
  const actions = heads.map((h, i) => {
    const body = actionsBlock.slice(h.bodyStart, i + 1 < heads.length ? heads[i + 1].index : actionsBlock.length)
    const call = /pages\.(\w+)\.(\w+)\(([^)]*)\)/.exec(body)
    return {
      action: h.name, page: call ? call[1] : null,
      impl: call ? `${call[1]}.${call[2]}(${call[3].split(',').map((s) => s.trim()).filter(Boolean).join(', ').replace(/pages\./g, '')})` : body.replace(/\s+/g, ' ').trim().slice(0, 60),
      args: /,\s*args\b/.test(h.signature) ? ['args'] : [],
      write: UI_WRITE_ACTIONS.includes(h.name)
    }
  })
  if (refs.map((r) => r.ref).sort().join('|') !== [...UI_REFS].sort().join('|')) throw new Error('元素注册表与 config/ui-contract.mjs 不一致，无法生成动作清单')
  if (actions.map((a) => a.action).sort().join('|') !== [...UI_ACTION_NAMES].sort().join('|')) throw new Error('动作注册表与 config/ui-contract.mjs 不一致，无法生成动作清单')
  return {
    pages: [...new Set(refs.map((r) => r.page).concat(actions.map((a) => a.page)).filter(Boolean))],
    refs, actions,
    predicates: Object.fromEntries(Object.entries(EXPECT_PREDICATES).map(([k, v]) => [k, v.summary])),
    // 断言解释器的完整签名：名字、层级、必填/可选字段及其取值类型。缺这一份，模型就会
    // 写出「用了 ui.intentDialog 却没给 outcome/action」「expectPrompt 给了 true」这类必然被拒的用例。
    // ui.expect 是例外：它的 setup/checks 不是手写字段，而是由 steps[].action 与 expected[].check
    // 编译出来的（见 src/domain/case-model.mjs）。把 ORACLE_TYPES 里的 required:['checks'] 原样
    // 交给模型，它会照具名解释器的样子写 assert:{type,checks} 并丢掉步骤 action——
    // 「步骤 S1 缺少可执行 action + assert 缺少必填字段 checks」这组必然被拒的用例就是这么来的。
    oracles: Object.fromEntries(Object.entries(ORACLE_TYPES).map(([k, v]) => [k, k === 'ui.expect'
      ? { tier: v.tier, summary: v.summary, form: 'compiled', assertFields: ['type'],
        from: { setup: 'steps[].action', checks: 'expected[].check' } }
      : { tier: v.tier, summary: v.summary,
        required: Object.fromEntries((v.required || []).map((f) => [f, assertFieldType(f)])),
        optional: Object.fromEntries((v.optional || []).map((f) => [f, assertFieldType(f)])) }])),
    shapes: {
      'ui.expect': 'assert 里只写 {"type":"ui.expect"}；setup 由 steps[].action 编译、checks 由 expected[].check 编译，不要手写这两个字段。steps 每步必须有 action（取自 catalog.actions），expected 每项必须有 check={ref,pred,value?}，至少 2 条互不相同的 check',
      'named-oracle': 'steps 只写 {id,text}，不带 action/args（解释器自己打开页面）；expected 只写 {id,text,verifies:"<assert.type>"}，不带 check；assert 按 catalog.oracles[type].required 给字段、按 optional 选字段，字段值必须符合括号里的类型'
    }
  }
}

export const digest = (v) => createHash('sha256').update(typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)).digest('hex')
export const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
export function write(f, value) {
  fs.mkdirSync(path.dirname(f), { recursive: true })
  const tmp = `${f}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n')
  fs.renameSync(tmp, f)
}
export function modulesOf(value = Object.keys(MODULES).join(',')) {
  const aliases = Object.fromEntries(Object.entries(MODULES).flatMap(([key, item]) => [[key, key], [item.name, key], [item.name.replace(/\s/g, ''), key]]))
  return [...new Set(String(value).split(/[,，、]/).map((s) => {
    const prefix = aliases[s.trim()] || aliases[s.trim().replace(/\s/g, '')]
    if (!prefix) throw new Error(`未知模块：${s}；支持 ${Object.keys(MODULES).join('、')}`)
    return prefix
  }))]
}
export function documentVersion(file, explicit) {
  const version = explicit || path.parse(file).name.match(/(?:^|[^\d])(\d+\.\d+(?:\.\d+)?)(?![\d.])/)?.[1]
  if (!version || !/^\d+\.\d+(?:\.\d+)?$/.test(version)) throw new Error('无法确定文档版本，请传 --version，例如 --version 1.8')
  const parts = version.split('.')
  if (parts.length === 2) parts.push('0')
  if (parts.some((p) => !/^\d$/.test(p))) throw new Error('当前需求编号支持各段为一位数字的三段版本号')
  return parts.join('.')
}

/** AI selects source blocks; requirement wording always comes from the document itself. */
const BOILERPLATE_FIELD = /^(优先级|输入\/前置条件|功能描述|输出\/后置条件)\s*\|/
// 前置/后置条件不是独立需求，但它们是执行用例必需的信息：挂到所属功能下面，不能直接丢弃。
const CONTEXT_FIELD = /^(输入\/前置条件|输出\/后置条件)\s*\|/
// docx 取出的章节标题常带编号前缀和页码尾巴（"3.1. AI助手5"），只认裸标题会让它们
// 被当成需求带进规划，白占场景与生成配额。前后缀都限定在「纯编号/纯页码」，真实
// 需求文本（"输入/前置条件 | 点击悬浮框AI助手"）不会被吃掉。
const SECTION_TITLE_ONLY = /^(?:\d+(?:\.\d+)*[.、]?\s*)?(AI助手|成果集市|成果推广|活动详情页)\s*\d{0,3}$/

function isBoilerplateBlock(text) {
  const value = String(text).trim()
  return SECTION_TITLE_ONLY.test(value) || BOILERPLATE_FIELD.test(value) || /^补充说明\s*\|\s*$/.test(value)
}

export function buildIndex(document, scope, task) {
  if (!Array.isArray(scope.blocks)) throw new Error('scope.json 缺少 blocks 数组')
  const source = new Map(document.blocks.map((b) => [b.id, b]))
  const seen = new Set(), requirements = [], exclusions = []
  // 原文顺序决定「这条前置条件属于哪个功能」：scope 按批次返回，不能假设已经有序。
  const ordered = [...scope.blocks].sort((a, b) => Number(String(a.id).slice(1)) - Number(String(b.id).slice(1)))
  let lastRequirement = null
  let pendingContext = []
  function endGroup() {
    for (const item of pendingContext) {
      exclusions.push({ blockId: item.blockId, text: `${item.label} | ${item.text}`,
        reason: '前置条件没有可挂靠的功能块，需人工确认归属' })
    }
    pendingContext = []
    lastRequirement = null
  }
  for (const row of ordered) {
    const block = source.get(row.id)
    if (!block || seen.has(row.id)) throw new Error(`范围划分包含未知或重复原文段落：${row.id}`)
    seen.add(row.id)
    const value = String(block.text).trim()
    const match = CONTEXT_FIELD.exec(value)
    if (/^功能描述\s*\|/.test(value) || SECTION_TITLE_ONLY.test(value)
      || (lastRequirement && (lastRequirement.section !== block.section || (row.module && row.module !== lastRequirement.prefix)))) endGroup()
    if (match && row.module && task.modules.includes(row.module)) {
      const label = match[1], text = value.replace(CONTEXT_FIELD, '').trim()
      const context = { blockId: row.id, label, text }
      if (label === '输入/前置条件') {
        if (lastRequirement) endGroup()
        pendingContext.push({ ...context, prefix: row.module, section: block.section })
      } else if (lastRequirement) lastRequirement.context.push(context)
      else exclusions.push({ blockId: row.id, text: value, reason: '后置条件缺少同模块的前序需求' })
      continue
    }
    // 标题和模板字段即使被模型选中也不是可测试需求，进排除清单而不是生成空场景。
    if (row.module && isBoilerplateBlock(block.text)) {
      exclusions.push({ blockId: row.id, text: block.text, reason: '章节标题或模板字段，非可测试需求（索引阶段自动排除）' })
      continue
    }
    if (row.module) {
      if (!task.modules.includes(row.module)) throw new Error(`${row.id} 被分配到未选择的模块 ${row.module}`)
      const requirement = { id: `REQ-${task.version.replaceAll('.', '')}-${row.id.slice(1)}-01`,
        blockId: row.id, version: task.version, section: block.section, module: MODULES[row.module].name,
        prefix: row.module, text: block.text, priority: row.priority === '高' ? '高' : '中', context: [] }
      // 前置条件写在功能块之前时，挂给紧随其后的第一条需求，不能丢。
      if (pendingContext.some((item) => item.prefix !== row.module || item.section !== block.section)) endGroup()
      requirement.context.push(...pendingContext.splice(0).map(({ blockId, label, text }) => ({ blockId, label, text })))
      // 同一功能内后续段落也需要入口信息。原文块只归属首条需求，避免规则编号冲突。
      const entry = lastRequirement?.entryConditions || requirement.context.map((item) => item.text).filter(Boolean)
      if (entry.length) requirement.entryConditions = entry
      requirements.push(requirement)
      lastRequirement = requirement
    } else {
      if (!String(row.reason || '').trim()) throw new Error(`${row.id} 排除范围必须说明原因`)
      exclusions.push({ blockId: row.id, text: block.text, reason: row.reason })
    }
  }
  endGroup()
  if (seen.size !== source.size) throw new Error(`范围划分遗漏 ${source.size - seen.size} 段原文，不能静默跳过`)
  if (!requirements.length) throw new Error('文档没有选中模块的需求，请检查范围划分')
  const notes = task.modules.filter((p) => !requirements.some((r) => r.prefix === p))
    .map((p) => `${MODULES[p].name}：当前文档未识别到独立需求，本任务不声称覆盖该模块；可补充需求文档后重新启动。`)
  return { schemaVersion: 1, version: task.version, requirements, exclusions, notes }
}

export function validatePlan(plan, index, { rules = [] } = {}) {
  if (plan.schemaVersion !== 1 || !Array.isArray(plan.scenarios) || !plan.scenarios.length) throw new Error('Planner 未输出有效的 plan.json')
  const known = new Set(index.requirements.map((r) => r.id))
  const knownRules = new Set(rules.map((rule) => rule.id))
  // 场景 ID 必须唯一：缺口与用例都按 scenarioId 绑定，重号会把两条用例的错误信息串到一起。
  const scenarioIds = new Set()
  for (const s of plan.scenarios) {
    const id = String(s.id || '').trim()
    if (!id) throw new Error(`场景「${s.title || '(无标题)'}」缺少 id`)
    if (scenarioIds.has(id)) throw new Error(`场景 id 重复：${id}`)
    scenarioIds.add(id)
    if (!s.title || !Array.isArray(s.reqs) || !s.reqs.length || s.reqs.some((r) => !known.has(r))) throw new Error('规划场景缺少标题或使用未知需求')
    // 设计维度（U1）：可选，但一旦声明就必须是合法、去重后的键；不合法直接拒绝，不能静默过滤。
    if (s.dimensions !== undefined) {
      if (!Array.isArray(s.dimensions) || !s.dimensions.length) throw new Error(`场景 ${id} 的 dimensions 必须是非空数组`)
      const normalized = normalizeDimensions(s.dimensions)
      if (normalized.length !== s.dimensions.length) throw new Error(`场景 ${id} 的 dimensions 含未定义维度或重复项：${JSON.stringify(s.dimensions)}`)
    }
    for (const k of ['steps', 'expected', 'observed']) if (!Array.isArray(s[k]) || !s[k].length || s[k].some((x) => typeof x !== 'string' || !x.trim())) throw new Error(`规划场景缺少 ${k}，必须保留真实页面观察和需求预期`)
    if (knownRules.size) {
      if (!Array.isArray(s.rules) || !s.rules.length || s.rules.some((id) => !knownRules.has(id))) throw new Error(`场景 ${s.id || s.title} 缺少规则或使用未知规则`)
      if (!Array.isArray(s.checks) || !s.checks.length || s.checks.some((c) => !c || !knownRules.has(c.ruleId))) throw new Error(`场景 ${s.id || s.title} 的检查没有绑定本任务规则`)
    }
  }
  for (const id of known) if (!plan.scenarios.some((s) => s.reqs.includes(id))) throw new Error(`规划遗漏需求 ${id}`)
  // 每条规则要么落到场景，要么在 plan.ruleGaps 里明确登记缺口——不能静默漏掉。
  if (knownRules.size) {
    const problems = validateRuleScenarios(plan, rules)
    if (problems.length) throw new Error(problems.join('\n'))
  }
}

export function validateCases(file, index, options = {}) {
  const { coverage } = options
  const cases = [], issues = [], fingerprints = new Set(), titles = new Set(), seq = {}
  const entries = readJsonl(file)
  // 分批生成时，每一批只对该批场景涉及的需求负责。缺省仍然要求覆盖整份 index——
  // 最终合并校验必须走缺省分支，否则「少生成一整页需求」会被逐批校验悄悄放过。
  const required = options.require ? new Set(options.require) : new Set(index.requirements.map((r) => r.id))
  for (const id of required) if (!index.requirements.some((r) => r.id === id)) throw new Error(`校验范围包含未知需求 ${id}`)
  if (!entries.length && !(Array.isArray(options.gaps) && options.gaps.length)) throw new Error('Generator 没有生成用例')
  for (const entry of entries) {
    if (entry.error) { issues.push(entry.error); continue }
    // Task ownership comes from reviewed source selection, not the repository's historical chapter map.
    const context = { requirements: index.requirements.map((r) => ({ ...r, section: '' })) }
    const result = validateDraft(entry.value, { index: context, cases: [] })
    issues.push(...result.errors)
    if (!result.normalized || result.normalized.newOracle) {
      if (result.normalized?.newOracle) issues.push(`断言 ${result.normalized.assert.type} 需先实现并注册`)
      continue
    }
    const c = result.normalized
    for (const id of c.reqs) if (index.requirements.find((r) => r.id === id)?.module !== c.module) issues.push(`${c.title}：需求 ${id} 的模块不一致`)
    const title = `${c.prefix}|${c.title}`
    if (fingerprints.has(c.fingerprint) || titles.has(title)) issues.push(`${c.title}：指纹或标题重复`)
    fingerprints.add(c.fingerprint); titles.add(title)
    seq[c.prefix] = (seq[c.prefix] || 0) + 1
    cases.push({ ...c, id: `${c.prefix}-${String(seq[c.prefix]).padStart(3, '0')}` })
  }
  const gaps = Array.isArray(options.gaps) ? options.gaps : []
  const checksByFp = new Map((options.checks || []).map((item) => [item.fingerprint, item.checks || {}]))
  const gappedRules = new Set(gaps.flatMap((gap) => gap.ruleIds || []))
  const scoped = coverage && Array.isArray(coverage.rules)
    ? coverage.rules.filter((row) => !options.require || required.has(row.requirementId))
    : []
  const rulesByReq = new Map()
  for (const row of scoped) {
    rulesByReq.set(row.requirementId, [...(rulesByReq.get(row.requirementId) || []), row])
  }
  // 缺口记录本身也要可机检：没有 ruleIds 或没有 requiredCapability 的缺口等于「没写清楚」。
  const knownRuleIds = new Set(scoped.map((row) => row.ruleId))
  for (const gap of gaps) {
    if (!String(gap.scenarioId || '').trim()) issues.push('能力缺口缺少 scenarioId')
    if (!Array.isArray(gap.ruleIds) || !gap.ruleIds.length) issues.push(`场景 ${gap.scenarioId || '(空)'} 的缺口没有关联规则`)
    for (const ruleId of gap.ruleIds || []) {
      if (knownRuleIds.size && !knownRuleIds.has(ruleId)) issues.push(`场景 ${gap.scenarioId || '(空)'} 的缺口关联了未知规则 ${ruleId}`)
    }
    if (!['missingCapability', 'designUnclear'].includes(gap.kind)) issues.push(`场景 ${gap.scenarioId || '(空)'} 的缺口类型不合法`)
    if (gap.kind === 'designUnclear' && !String(gap.reason || '').trim()) issues.push(`场景 ${gap.scenarioId} 必须写清需求未明确的内容`)
    if (!String(gap.requiredCapability || '').trim()) issues.push(`场景 ${gap.scenarioId || '(空)'} 的缺口没有写 requiredCapability`)
  }
  for (const r of index.requirements) {
    if (!required.has(r.id) || cases.some((c) => c.reqs.includes(r.id))) continue
    // 规则全部由缺口承接时，不再要求「必须有可执行用例」；缺口会计入覆盖缺口，不计通过。
    const rows = rulesByReq.get(r.id) || []
    const fullyGapped = rows.length > 0 && rows.every((row) => gappedRules.has(row.ruleId))
    if (!fullyGapped) issues.push(`需求 ${r.id} 缺少用例`)
  }
  // 规则级校验：只证明「需求编号被引用」还不够，标了可执行的规则必须真有用例落到它的需求上。
  if (scoped.length) {
    for (const row of scoped) {
      if (row.status === '可执行' && !gappedRules.has(row.ruleId) && !cases.some((c) => c.reqs.includes(row.requirementId))) {
        issues.push(`规则 ${row.ruleId} 标了可执行，但没有任何用例覆盖需求 ${row.requirementId}`)
      }
    }
    for (const c of cases) {
      // 分批校验时 draft 里还有前面批次已经通过的用例：只对本批负责的用例做规则归属检查。
      if (options.require && !c.reqs.some((id) => required.has(id))) continue
      if (executionModeOf(c) !== 'script') continue
      const rows = scoped.filter((row) => c.reqs.includes(row.requirementId)
        && row.status === '可执行' && !gappedRules.has(row.ruleId))
      if (!rows.length) {
        issues.push(`${c.id}：需求没有对应的可执行业务规则，不能在规则覆盖之外执行`)
        continue
      }
      // 检查映射既可能是字符串（`E1: "ui.expect"`），也可能是带规则归属的对象
      // （`E1: {check:"ui.expect", ruleId:"RULE-0001-02"}`）；统一取检查标识再比对。
      const mapped = Object.values(checksByFp.get(c.fingerprint) || {})
        .map((value) => (value && typeof value === 'object' ? String(value.check || '') : String(value || '')))
        .filter(Boolean)
      const assertType = String(c.assert?.type || '')
      for (const row of rows) {
        for (const check of row.checks || []) {
          const oracleType = String(check).split('.').slice(0, 2).join('.')
          if (oracleType === 'ui.expect') {
            // 声明式断言由多个谓词组成，只要用例本身就是 ui.expect 且给出了映射即可。
            if (assertType !== 'ui.expect') issues.push(`${c.id}：assert.type=${assertType} 无法执行规则要求的 ${check}`)
            continue
          }
          if (assertType !== oracleType) issues.push(`${c.id}：assert.type=${assertType} 无法执行规则要求的 ${check}`)
          if (!mapped.includes(check) && !mapped.some((item) => String(item).startsWith(`${check}.`))) {
            issues.push(`${c.id}：规则 ${row.ruleId} 的检查 ${check} 没有落到任何预期`)
          }
        }
        const weak = weakAssertion(row, c)
        if (weak) issues.push(`${c.id}：${weak}`)
      }
    }
  }
  // 场景级校验：用例必须有场景来源，且只能引用所属场景的需求。
  // coverage-map 在这里参与校验（不再是「校验完再生成」），缺映射的用例一律拒绝。
  const maps = options.maps
  const scenarioList = Array.isArray(options.scenarios) ? options.scenarios : []
  if (maps && maps.cases) {
    const scenarioById = new Map(scenarioList.map((scenario) => [scenario.id, scenario]))
    for (const c of cases) {
      if (options.require && !c.reqs.some((id) => required.has(id))) continue
      const entry = maps.cases[c.id]
      if (!entry) { issues.push(`${c.id}：coverage-map 没有这条用例的映射，无法证明场景来源`); continue }
      const scenarioId = String(entry.scenarioId || '').trim()
      if (!scenarioId) { issues.push(`${c.id}：coverage-map 没有 scenarioId，用例没有场景来源`); continue }
      const scenario = scenarioById.get(scenarioId)
      if (!scenario) { issues.push(`${c.id}：映射到不存在的场景 ${scenarioId}`); continue }
      // 多规则场景必须逐条声明「这条预期验的是哪条规则」，否则规则级追溯只能是猜测。
      const scenarioRuleIds = (scenario.rules || []).map(String).filter(Boolean)
      if (scenarioRuleIds.length > 1) {
        const declared = Object.entries(checksByFp.get(c.fingerprint) || {})
        const unbound = declared.filter(([, value]) => !(value && typeof value === 'object' && String(value.ruleId || '').trim()))
          .map(([key]) => key)
        if (unbound.length) {
          issues.push(`${c.id}：场景 ${scenarioId} 有 ${scenarioRuleIds.length} 条规则，checks 里的预期 ${unbound.join('、')} 必须写 ruleId，不能把全部预期关联给所有规则`)
        }
      }
      for (const id of c.reqs) {
        if (!(scenario.reqs || []).includes(id)) issues.push(`${c.id}：需求 ${id} 不在场景 ${scenarioId} 的范围内`)
      }
    }
  }
  if (issues.length) throw new Error(issues.join('\n'))
  return cases
}

export function workbookRows(cases, index, { roleReview = [] } = {}) {
  const roleByCase = new Map((roleReview || []).map((entry) => [entry.caseId, entry]))
  return cases.map((c) => {
    const role = roleByCase.get(c.id)
    return { ...projectCaseModel(c),
      需求摘要: c.reqs.map((id) => index.requirements.find((r) => r.id === id)?.text || '').join('\n'),
      写操作: caseRequiresWrite(c) || assertionRequiresWrite(c.assert) ? '是' : c.sideEffects === 'read' ? '否' : '以步骤为准',
      // 业务角色不是执行期才关心的事：审核表就要能回答「这条用例用谁执行、能看多大范围、账号配没配」。
      业务角色: role?.label || (c.businessRole ? String(c.businessRole) : ''),
      数据范围: role?.dataScope || '',
      角色配置状态: role ? (role.status === 'BLOCKED' ? `阻塞：${(role.reasons || []).join('；')}` : '就绪') : '',
      执行状态: '未执行', 参数组: '', 备注: c.fingerprint }
  })
}

/**
 * 范围排除审核：索引里的每一条排除都必须被人工明确确认。
 *
 * 为什么不能自动确认：排除项决定「这段原文不作为验收依据」。索引阶段的自动排除
 * （章节标题、模板字段）只是规则推断，不等于业务确认；漏掉一条需求原文，
 * 后面所有追溯链都会「证明得很完整」，但证明的是一份不完整的需求。
 *
 * 三种处置：
 *   确认排除 → 允许继续，记录审核意见；
 *   纳入需求 → 不允许静默继续，必须重新划分范围（重新生成索引）；
 *   空/其他 → 阻止正式执行。
 */
export function inspectExclusions(review, index) {
  const expected = Array.isArray(index?.exclusions) ? index.exclusions : []
  if (!expected.length) return { rows: [], confirmed: [], skipped: 0 }
  const rows = Array.isArray(review?.exclusions) ? review.exclusions : []
  if (!rows.length) throw new Error('审核表的「范围排除对照」为空：范围排除项必须逐条人工确认')
  const squeeze = (value) => String(value ?? '').replace(/\s+/g, '')
  const byId = new Map()
  const duplicates = []
  for (const row of rows) {
    const blockId = String(row?.['原文块编号'] || '').trim()
    if (!blockId) continue
    // 同一块出现两行时，后一行会静默覆盖前一行——「签了一行确认排除、另一行写纳入需求」
    // 这种自相矛盾的表必须拒绝，不能靠 Map 的覆盖顺序决定结论。
    if (byId.has(blockId)) { duplicates.push(blockId); continue }
    byId.set(blockId, row)
  }
  const problems = []
  if (duplicates.length) problems.push(`范围排除对照出现重复原文块：${[...new Set(duplicates)].join('、')}`)
  const confirmed = []
  for (const item of expected) {
    const row = byId.get(item.blockId)
    if (!row) { problems.push(`${item.blockId} 没有出现在「范围排除对照」中`); continue }
    // 排除项原文与原因必须与 index.json 一致：改掉原文内容或原因，等于把「被排除的那段话」
    // 换成另一段话再签字，审批哈希保护的是 index.json，不是这张表。
    if (row['原文内容'] !== undefined && row['原文内容'] !== null && squeeze(row['原文内容']) !== squeeze(item.text)) {
      problems.push(`${item.blockId} 的「原文内容」与索引不一致（审核表被改写），请重新生成审核表`)
      continue
    }
    if (row['排除原因'] !== undefined && row['排除原因'] !== null && squeeze(row['排除原因']) !== squeeze(item.reason)) {
      problems.push(`${item.blockId} 的「排除原因」与索引不一致（审核表被改写），请重新生成审核表`)
      continue
    }
    const decision = String(row['人工审核结论'] || '').trim()
    if (decision === '纳入需求') {
      problems.push(`${item.blockId} 被判定为应纳入需求：必须重新调整需求范围（重新划分范围/重新 qa:start）后再生成用例，不能静默忽略`)
      continue
    }
    if (decision !== '确认排除') {
      problems.push(`${item.blockId} 的排除结论为「${decision || '空'}」，必须明确选择「确认排除」后才能正式执行`)
      continue
    }
    confirmed.push({ blockId: item.blockId, reason: String(row['审核意见'] || '').trim() || item.reason })
  }
  const known = new Set(expected.map((item) => item.blockId))
  for (const blockId of byId.keys()) {
    if (!known.has(blockId)) problems.push(`范围排除对照出现索引之外的原文块 ${blockId}（表与索引不一致）`)
  }
  if (problems.length) throw new Error(`范围排除审核未通过：\n${problems.join('\n')}`)
  return { rows: expected.map((item) => ({ blockId: item.blockId, text: item.text, reason: item.reason,
    decision: '确认排除', opinion: confirmed.find((c) => c.blockId === item.blockId)?.reason || '' })), confirmed }
}

/**
 * 规则级人工审核：审核表「规则验证对照」必须逐条签署。
 *
 * 为什么规则也要签字：需求覆盖对照只能证明「这条需求有用例」，证明不了
 * 「这条业务规则被某条断言验过」。规则表是唯一把 ruleId → expectedId → 断言
 * 摆在一起的地方；不签字就等于让模型自己宣布「规则都验了」。
 *
 * 三种处置：
 *   通过     —— 必须已有绑定预期（mappingStatus=mapped），否则「通过」是空话；
 *   接受缺口 —— 只对非可执行规则成立，且必须写原因；只加 accepted 标记，
 *              不改变 coverage 状态，后续规则结论仍然是 GAP；
 *   不通过   —— 直接阻止批准。
 */
export function inspectRuleTrace(review, traceRows = []) {
  const expected = Array.isArray(traceRows) ? traceRows.filter((row) => String(row?.ruleId || '').trim()) : []
  if (!expected.length) return { rows: [], decisions: [], accepted: {} }
  const rows = Array.isArray(review?.ruleTrace) ? review.ruleTrace : []
  if (!rows.length) throw new Error('审核表的「规则验证对照」为空：每条业务规则都必须逐条签署')
  const byId = new Map()
  for (const row of rows) {
    const id = String(row?.['规则编号'] || '').trim()
    if (!id) continue
    if (byId.has(id)) throw new Error(`「规则验证对照」出现重复规则编号：${id}`)
    byId.set(id, row)
  }
  const problems = []
  const decisions = []
  const accepted = {}
  for (const item of expected) {
    const ruleId = String(item.ruleId).trim()
    const row = byId.get(ruleId)
    if (!row) { problems.push(`${ruleId} 没有出现在「规则验证对照」中`); continue }
    const decision = String(row['人工审核结论'] || '').trim()
    const opinion = String(row['审核意见'] || '').trim()
    const snapshot = { ruleId, requirementId: String(item.requirementId || ''),
      coverageStatus: String(item.coverageStatus || ''), mappingStatus: String(item.mappingStatus || ''),
      expectedIds: String(item.expectedIds || ''), decision, opinion }
    if (decision === '不通过') {
      problems.push(`${ruleId} 人工判定不通过：${opinion || '未填写理由'}`)
      continue
    }
    if (decision === '接受缺口') {
      // 接受缺口是「知道这里没验，但接受」，不是「把没验的规则当验过」。
      if (item.coverageStatus === '可执行' || item.mappingStatus === 'mapped') {
        problems.push(`${ruleId} 的覆盖状态为「${item.coverageStatus || '未知'}」且有绑定预期，不属于缺口，不能选「接受缺口」`)
        continue
      }
      if (!opinion) { problems.push(`${ruleId} 接受缺口必须填写原因`); continue }
      accepted[ruleId] = true
      decisions.push({ ...snapshot, accepted: true })
      continue
    }
    if (decision !== '通过') {
      problems.push(`${ruleId} 的审核结论为「${decision || '空'}」，必须选择通过 / 不通过 / 接受缺口`)
      continue
    }
    if (item.mappingStatus !== 'mapped' || !String(item.expectedIds || '').trim()) {
      problems.push(`${ruleId} 没有任何绑定到它的预期，不能判定通过（规则与断言映射不真实）`)
      continue
    }
    decisions.push({ ...snapshot, accepted: false })
  }
  const known = new Set(expected.map((item) => String(item.ruleId).trim()))
  for (const ruleId of byId.keys()) {
    if (!known.has(ruleId)) problems.push(`「规则验证对照」出现规则表之外的规则 ${ruleId}（表与规则不一致）`)
  }
  if (problems.length) throw new Error(`规则级审核未通过：\n${problems.join('\n')}`)
  return { rows: expected.map((item) => ({ ...item, decision: decisions.find((d) => d.ruleId === item.ruleId)?.decision || '',
    opinion: decisions.find((d) => d.ruleId === item.ruleId)?.opinion || '' })), decisions, accepted }
}

/**
 * 多模态证据签署（PR 4B）。
 *
 * 已解析的视觉证据必须由人勾选「通过 / 不通过 / 待补充证据」。空着等于没人看过：
 * 一条依赖图片的规则就这样被当成验收依据，正是本阶段要堵的口子。
 * 「待补充证据」不是通过——它把规则留在待确认，直到证据补齐。
 */
export function inspectEvidence(review, evidence = null) {
  const rows = Array.isArray(review?.multimodal) ? review.multimodal : []
  if (!rows.length) return { rows: [], confirmed: [] }
  const decisions = []
  const problems = []
  for (const row of rows) {
    const id = String(row?.证据编号 || '').trim()
    if (!id) continue
    const decision = String(row?.人工审核结论 || '').trim()
    const note = String(row?.审核意见 || '').trim()
    if (!decision) problems.push(`证据 ${id} 未填写人工审核结论`)
    else if (decision === '不通过') problems.push(`证据 ${id} 人工判定不通过：${note || '(未写原因)'}`)
    else if (decision === '待补充证据') problems.push(`证据 ${id} 待补充证据，不能作为正式验收依据`)
    else if (decision !== '通过') problems.push(`证据 ${id} 的人工审核结论非法：${decision}`)
    decisions.push({ evidenceId: id, decision, note })
  }
  if (problems.length) throw new Error(`多模态证据审核未通过：\n${problems.join('\n')}`)
  return { rows: decisions, confirmed: decisions.filter((row) => row.decision === '通过').map((row) => row.evidenceId) }
}

export function inspectReview(review, index, options = {}) {
  const active = [], excluded = [], changes = [], ids = new Set()
  for (const row of review.rows) {
    const id = row.用例编号
    if (!id || ids.has(id)) throw new Error(`审核表存在空或重复用例编号：${id}`)
    ids.add(id)
    if (row.审核结论 === '不执行') {
      if (!String(row.审核意见 || '').trim()) throw new Error(`${id} 不执行必须填写审核意见`)
      excluded.push({ id, reason: row.审核意见 }); continue
    }
    const model = JSON.parse(row.模型定义 || 'null')
    if (!model || model.id !== id) throw new Error(`${id} 缺少匹配的模型定义；请用 qa:revise 重新生成`)
    const projected = projectCaseModel(model)
    if (row.审核结论 === '修改' || row.审核意见 || Object.entries(projected).some(([k, v]) => String(row[k] ?? '').replace(/\r\n/g, '\n') !== String(v))) changes.push({ id, row })
    active.push(model)
  }
  if (!active.length) throw new Error('审核表没有可执行用例')
  const known = new Set(index.requirements.map((r) => r.id))
  for (const c of active) if (c.reqs.some((id) => !known.has(id))) throw new Error(`${c.id} 引用了任务以外的需求`)
  const gaps = index.requirements.filter((r) => !active.some((c) => c.reqs.includes(r.id)))
  for (const r of gaps) {
    const decision = review.coverage.find((x) => x.需求编号 === r.id)
    if (decision?.审核处理 !== '不测试' || !String(decision.原因 || '').trim()) throw new Error(`需求 ${r.id} 没有执行用例；请在需求覆盖对照填写“不测试”和原因，或修订用例`)
  }
  // 检出修改时先回到重编译，不在这里判排除项/规则：否则「改了一条预期」会被签署项卡住，
  // 而重编译后生成的又是一张新的待确认表。签署只在真正批准时发生。
  if (changes.length) {
    return { active, excluded, changes, gaps: gaps.map((r) => ({ id: r.id, reason: review.coverage.find((x) => x.需求编号 === r.id).原因 })),
      exclusions: [], exclusionRows: [], ruleReview: null }
  }
  // 排除项未确认时不能进入正式执行；这一步在批准时做，而不是生成时做——
  // 生成阶段的任务是「把缺口摆出来」，批准阶段才是「人签字」。
  const exclusionReview = inspectExclusions(review, index)
  const ruleReview = inspectRuleTrace(review, options.ruleTrace)
  const evidenceReview = inspectEvidence(review, options.evidence)
  return { active, excluded, changes, gaps: gaps.map((r) => ({ id: r.id, reason: review.coverage.find((x) => x.需求编号 === r.id).原因 })),
    exclusions: exclusionReview.confirmed, exclusionRows: exclusionReview.rows, ruleReview, evidenceReview }
}
