/**
 * AI 用例草稿的公共口径：维度、指纹、校验规则。
 *
 * 设计原则（与 docs/ai-workflow.md 一致）：
 *   1. 工程不内置模型。`plan` 产出「写什么」的上下文包，`draft` 是外部 AI 的产出物，
 *      本目录只负责**规整与校验**，不替 AI 做判断。
 *   2. 草稿不是事实源。只有过校验、经人审阅、`merge` 进表之后才成为用例；
 *      表仍然是唯一事实源，`expandCatalog()` 只读表。
 *   3. 校验口径只在这里写一份。plan / validate / merge 三个脚本共用，
 *      避免出现「计划里允许、合并时拒绝」的两套规则。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MODULES, MODULE_PREFIXES, moduleOfSection } from '../../config/modules.mjs'
import { ORACLE_TYPES } from '../../config/oracles.mjs'
import { expandCatalog } from '../lib/catalog.mjs'
import { CORPUS } from '../../src/data/corpus.ts'
import { normalizeCaseModel } from '../../src/domain/case-model.mjs'
import { resolveCaseData } from '../../src/data/references.mjs'
import { validateAssertion, assertionRequiresWrite } from '../../config/assert-contract.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** 验证维度：一条需求至少要覆盖「正常」，高优先级再加「边界/异常」之一 */
export const DIMENSIONS = {
  positive: '功能正常',
  boundary: '边界值',
  exception: '异常/非法输入',
  permission: '权限/越权',
  idempotent: '重复提交/幂等',
  consistency: '数据一致性',
  tracking: '埋点',
  visual: '视觉/布局'
}

/** 维度 → 标题关键词，用于从已有用例反推「这条需求验过哪些维度」 */
const DIMENSION_HINTS = {
  positive: [],
  boundary: ['空', '超长', '最大', '最小', '边界', '截断', '首屏', '条数'],
  exception: ['异常', '非法', '错误', '不存在', '注入', '特殊字符', '失败', '500'],
  permission: ['权限', '越权', '无权', '未登录', '角色'],
  idempotent: ['重复', '幂等', '并发', '二次', '再次'],
  consistency: ['刷新', '同步', '一致', '持久化', '回写', '跨页'],
  tracking: ['埋点', '上报', '事件'],
  visual: ['样式', '布局', '展示', '渲染', '视觉', '对齐']
}

export const ROOT_DIR = ROOT
export const INDEX_FILE = process.env.QA_REQUIREMENT_INDEX || path.join(ROOT, 'docs', 'requirements', 'index.json')
export const DRAFT_DIR = path.join(ROOT, 'reports', 'case-drafts')

export function loadIndex() {
  return JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'))
}

/** 当前表里的用例（展开成扁平数组），用于去重与「已覆盖维度」判断 */
export function currentCases() {
  return expandCatalog()
}

/** 从标题猜维度；猜不准就是 positive，宁可少算覆盖也不虚报 */
export function inferDimensions(title) {
  const hit = []
  for (const [dim, words] of Object.entries(DIMENSION_HINTS)) {
    if (words.some((w) => String(title).includes(w))) hit.push(dim)
  }
  return hit.length ? hit : ['positive']
}

/** 需求 → 已关联用例（编号数组） */
export function coverageMap(cases = currentCases()) {
  const map = new Map()
  for (const c of cases) {
    for (const r of c.reqs || []) {
      if (!map.has(r)) map.set(r, [])
      map.get(r).push(c)
    }
  }
  return map
}

/**
 * 指纹：`<需求编号>|<维度>|<行为键>`。
 * 行为键由 AI 给，要求是「同一个行为换个说法也得到同一个键」，
 * 用来挡「AI 换个措辞重复生成同一条用例」。
 *
 * 需求编号带三位版本段（`REQ-181-311-02`），也接受升级前的旧形态（`REQ-311-02`），
 * 否则历史草稿与已合并用例的指纹会全部判定为格式错误。
 */
export const FINGERPRINT_RE =
  /^(?:REQ-\d{3}-\d{3,5}-\d{2,}|PUB-\d{3}-\d{2}|EVT-\d{3}-\d{2}|REQ-\d{3,5}-\d{2,}|EVT-\d{2,}|PUB-\d{2,})\|(positive|boundary|exception|permission|idempotent|consistency|tracking|visual)\|[A-Za-z0-9_]{2,40}$/

/** 表头（与 scripts/case-table/read_xlsx.py 的 COLS 对齐；新增列不影响读取） */
export const TABLE_HEADERS = [
  '序号', '用例编号', '所属模块', '需求出处', '需求摘要', '用例标题',
  '端层', '优先级', '参数组', '前置条件', '测试步骤', '输入数据', '预期结果',
  '断言定义', '执行状态', '执行结果', '缺陷编号', '备注'
]

/** 允许出现在草稿里的引用前缀；其余业务字面量一律拒绝 */
const ALLOWED_PREFIXES = ['$CORPUS.', '$PARAM.', '$ENV.', '$SAMPLE.', '$DATA.']

const DATE_RE = /\b\d{4}-\d{2}(-\d{2})?\b/
const LONG_ID_RE = /\b\d{12,}\b/
const URL_RE = /https?:\/\/[^\s"']+/

function walkStrings(value, out = []) {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) value.forEach((v) => walkStrings(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => walkStrings(v, out))
  return out
}

function checkCoupling(value, where, errors) {
  for (const s of walkStrings(value)) {
    if (ALLOWED_PREFIXES.some((p) => s.startsWith(p))) continue
    // 规则编号形如 RULE-0034-01，尾段会被 \d{4}-\d{2} 误判成日期，跳过纯规则编号。
    if (/^RULE-\d{3,5}-\d{2}$/.test(s)) continue
    if (DATE_RE.test(s)) errors.push(`${where}: 出现写死日期「${s}」，请改成 $PARAM.* 或「字段名」`)
    else if (LONG_ID_RE.test(s)) errors.push(`${where}: 出现写死 ID「${s}」，请改成 $SAMPLE.* 或由样本夹具取`)
    else if (URL_RE.test(s)) errors.push(`${where}: 出现写死地址「${s}」，环境地址只能来自 .env`)
  }
}

/**
 * 校验一条草稿。
 *
 * @returns {{ errors: string[], warnings: string[], normalized?: object }}
 *   有 errors 时 normalized 为空；只有 warnings 时仍可合并。
 */
export function validateDraft(raw, { index, cases, allowNewType = false } = {}) {
  const errors = []
  const warnings = []
  const idx = index || loadIndex()
  const all = cases || currentCases()
  const at = raw && raw.title ? `《${raw.title}》` : '（无标题）'

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { errors: ['草稿不是 JSON 对象'], warnings }
  }

  // ── 基本字段 ────────────────────────────────────────────────
  const moduleName = String(raw.module || '').trim()
  const prefix = MODULE_PREFIXES.find((p) => MODULES[p].name === moduleName) || ''
  if (!prefix) {
    errors.push(`${at}: 模块「${moduleName}」不在 config/modules.mjs（可选：${MODULE_PREFIXES.map((p) => MODULES[p].name).join('、')}）`)
  }

  const title = String(raw.title || '').trim()
  if (!title) errors.push(`${at}: 标题为空`)
  else {
    if (title.length > 60) errors.push(`${at}: 标题超过 60 字（表格列宽放不下，评审会截断）`)
    if (/@/.test(title)) errors.push(`${at}: 标题里不要写标签（@P0/@ui 由 tier/prio 生成）`)
    if (title.includes('｜')) errors.push(`${at}: 标题里不要用「｜」，它是参数化实例的分隔符`)
  }

  const reqs = Array.isArray(raw.reqs) ? raw.reqs.map((r) => String(r).trim()).filter(Boolean) : []
  if (!reqs.length) errors.push(`${at}: reqs 为空（每条用例必须挂需求编号；范围外请走暂缓/豁免，不要在草稿里编）`)
  const known = new Set(idx.requirements.map((r) => r.id))
  for (const r of reqs) if (!known.has(r)) errors.push(`${at}: 需求编号 ${r} 不存在于 docs/requirements/index.json`)
  for (const r of reqs) {
    const requirement = idx.requirements.find((x) => x.id === r)
    // 模块归属必须按需求所属版本查：同名章节号在不同版本归属不同模块。
    const owner = requirement?.section ? moduleOfSection(requirement.section, requirement.version) : null
    if (owner && owner.name !== moduleName) errors.push(`${at}: 需求 ${r} 属于模块 ${owner.name}，不属于 ${moduleName}`)
  }

  const tier = String(raw.tier || '').trim()
  if (!['api', 'ui', 'track', 'visual'].includes(tier)) errors.push(`${at}: tier="${tier}" 不合法（api/ui/track/visual）`)
  if (!['P0', 'P1', 'P2'].includes(String(raw.prio))) errors.push(`${at}: prio="${raw.prio}" 不合法（P0/P1/P2）`)

  const dim = String(raw.dimension || '').trim()
  if (!(dim in DIMENSIONS)) errors.push(`${at}: dimension="${dim}" 不在 ${Object.keys(DIMENSIONS).join('/')} 中`)

  // ── 断言 ────────────────────────────────────────────────────
  let model
  try { model = normalizeCaseModel(raw) } catch (e) { errors.push(`${at}: ${e.message}`) }
  const a = model?.assert || raw.assert
  if (model?.schemaVersion === 3 && model.sideEffects === 'read' && assertionRequiresWrite(a)) errors.push(`${at}: 固定断言包含写操作，sideEffects 不能声明为 read`)
  if (model && model.executionMode && model.executionMode !== 'script') {
    if (raw.newOracle) errors.push(`${at}: agent/manual 不需要 newOracle`)
  } else if (!a || typeof a !== 'object' || Array.isArray(a)) {
    errors.push(`${at}: 缺少 assert（只跑链路不验语义的用例不允许进表）`)
  } else {
    const type = String(a.type || '').trim()
    if (!type) errors.push(`${at}: assert.type 为空`)
    else if (ORACLE_TYPES[type]) {
      const def = ORACLE_TYPES[type]
      if (def.tier !== tier) errors.push(`${at}: assert.type=${type} 属于 ${def.tier} 层，但 tier=${tier}`)
      for (const field of def.required || []) {
        if (!(field in a)) errors.push(`${at}: assert 缺少必填字段 ${field}（${type} 要求 ${def.required.join('/')}）`)
      }
      const extra = Object.keys(a).filter((k) => k !== 'type' && !(def.required || []).includes(k) && !(def.optional || []).includes(k))
      if (extra.length) errors.push(`${at}: assert 里有未注册字段 ${extra.join('、')}`)
      try {
        errors.push(...validateAssertion(resolveCaseData(a, at)).map((x) => `${at}: ${x}`))
      } catch (e) { errors.push(`${at}: ${e.message}`) }
    } else {
      // 新断言类型：必须先有人写解释器，草稿只能提「建议」，不能直接合并
      const proposed = raw.newOracle
      if (!proposed || !proposed.name || !proposed.summary) {
        errors.push(`${at}: assert.type=${type} 未注册，且没有 newOracle { name, summary, required } 说明要新增什么解释器`)
      } else if (proposed.name !== type) {
        errors.push(`${at}: newOracle.name=${proposed.name} 与 assert.type=${type} 不一致`)
      } else if (!allowNewType) {
        warnings.push(`${at}: 需要新增解释器 ${type}（${proposed.summary}），本次不参与合并`)
      }
    }
  }

  // ── 步骤与预期 ──────────────────────────────────────────────
  const steps = model?.steps || []
  const inputs = Array.isArray(raw.inputs) ? raw.inputs.filter((s) => String(s).trim()) : []
  const expected = model?.expected || []
  if (!steps.length) errors.push(`${at}: 缺少结构化测试步骤`)
  if (!inputs.length) warnings.push(`${at}: 输入数据为空，确认是否确实没有输入`)
  if (!expected.length) errors.push(`${at}: 缺少结构化预期结果`)
  for (const field of ['preconditions','inputs']) {
    if (!Array.isArray(raw[field]) || raw[field].some((v) => typeof v !== 'string' || !v.trim())) errors.push(`${at}: ${field} 必须是字符串数组`)
  }

  // ── 数据耦合 ────────────────────────────────────────────────
  checkCoupling({ title, steps, inputs, expected, assert: a }, at, errors)

  // ── 指纹与去重 ──────────────────────────────────────────────
  const fp = String(raw.fingerprint || '').trim()
  if (!FINGERPRINT_RE.test(fp)) {
    errors.push(`${at}: fingerprint 不合规（形如 REQ-311-04|boundary|emptyKeyword）`)
  } else {
    const reqOfFp = fp.split('|')[0]
    if (reqs.length && !reqs.includes(reqOfFp)) errors.push(`${at}: fingerprint 的需求编号 ${reqOfFp} 不在 reqs 里`)
  }

  const sameReqTitle = all.filter((c) => (c.reqs || []).some((r) => reqs.includes(r)))
  const dupTitle = sameReqTitle.find((c) => c.title.trim() === title)
  if (dupTitle) errors.push(`${at}: 与表里 ${dupTitle.id} 同标题（换措辞不算新用例，请确认是否真的不同行为）`)
  if (all.some((c) => c.fingerprint === fp)) errors.push(`${at}: 指纹已存在于用例表：${fp}`)

  if (!errors.length) {
    return {
      errors,
      warnings,
      normalized: {
        ...model,
        module: moduleName,
        prefix,
        title,
        reqs,
        tier,
        prio: String(raw.prio),
        dimension: dim,
        preconditions: Array.isArray(raw.preconditions) ? raw.preconditions : [],
        steps,
        inputs,
        expected,
        assert: a,
        fingerprint: fp,
        why: String(raw.why || '').trim(),
        newOracle: raw.newOracle || null
      }
    }
  }
  return { errors, warnings }
}

/** 读 JSONL（容忍空行与 BOM） */
export function readJsonl(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const out = []
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim()
    if (!t || t.startsWith('//') || t.startsWith('#')) return
    try {
      out.push({ line: i + 1, value: JSON.parse(t) })
    } catch (e) {
      out.push({ line: i + 1, value: null, error: `第 ${i + 1} 行不是合法 JSON：${e.message}` })
    }
  })
  return out
}

/** 批次目录：reports/case-drafts/<YYYYMMDD-HHmmss> */
export function newBatchDir() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const name = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  const dir = path.join(DRAFT_DIR, name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** 语料键清单，写进提示词，AI 只能从这里取业务值 */
export function corpusKeys() {
  return Object.keys(CORPUS)
}

export { ROOT, MODULES, MODULE_PREFIXES, ORACLE_TYPES, CORPUS }
