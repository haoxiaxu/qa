/**
 * AI 独立漏测评审（U2）。
 *
 * 定位：模型生成的用例「看起来覆盖了需求」，但没有任何独立机制回答「漏了什么」。
 * 这里让一个独立角色（design-review）只做评审、只输出缺口，不写用例正文；
 * 每条缺口必须带需求原文引用，并由程序用 rules.mjs 的 normalize 做原文命中复核。
 * 模型不能自证引用正确：命中不了的缺口直接丢弃并计入 rejectedCount，不写进审核附件。
 *
 * 输出 design-review.json，不修改 plan.json / models.json。U1 的工作簿在文件存在时展示，
 * 但本模块不依赖 U1，也不要求先合并 U1。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { callQaChat } from '../lib/qa-ai.mjs'
import { runPython } from '../lib/python.mjs'
import { normalize } from './rules.mjs'
import { DESIGN_REVIEW_PROMPT_VERSION } from './prompt-versions.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tasksRoot = () => path.resolve(String(process.env.QA_TASK_ROOT || '').trim() || path.join(ROOT, 'reports/workflows'))

export const GAP_TYPES = Object.freeze([
  'MISSING_BEHAVIOR',        // 未覆盖的需求行为
  'MERGED_SCENARIO',         // 被合并的独立场景
  'UNVERIFIABLE_EXPECTATION',// 不可验证的预期
  'UNSOURCED_EXPECTATION',   // 缺少原文依据的预期
  'DUPLICATE_CASE',          // 重复用例
  'MISSING_ROLE'             // 未覆盖的业务角色
])
export const GAP_SEVERITIES = Object.freeze(['HIGH', 'MEDIUM', 'LOW'])
export const MIN_QUOTE_LENGTH = 4

/**
 * 评审可引用的原文语料：需求正文 + 前置/后置条件块，按 blockId 去重。
 * 只使用 index.json 已经确认的范围，不把未选中的原文塞进来。
 */
export function sourceCorpus(index = {}) {
  const out = []
  const seen = new Set()
  const add = (blockId, text) => {
    const id = String(blockId || '').trim()
    const body = String(text || '').trim()
    if (!id || !body || seen.has(id)) return
    seen.add(id)
    out.push({ blockId: id, text: body })
  }
  for (const requirement of index.requirements || []) {
    add(requirement.blockId, requirement.text)
    for (const item of requirement.context || []) add(item.blockId, item.text)
  }
  for (const block of index.blocks || []) add(block.id, block.text)
  return out
}

function caseSummary(c) {
  return {
    id: c.id,
    title: c.title,
    dimension: c.dimension,
    executionMode: c.executionMode,
    reqs: c.reqs || [],
    expected: (c.expected || []).map((item) => ({
      id: item.id,
      text: item.text,
      verification: item.verification || (item.check ? { kind: item.check.type } : null) || null
    })),
    assertType: c.assert?.type || null
  }
}

export function buildReviewMessages({ index = {}, rules = [], plan = null, cases = [] } = {}) {
  const corpus = sourceCorpus(index)
  const scenarios = Array.isArray(plan?.scenarios) ? plan.scenarios : []
  const system = [
    '你是独立需求评审员，不是用例生成器。你的唯一任务是找出「已有用例相对需求原文仍然遗漏或不可验证的地方」。',
    '只允许输出缺口，禁止输出完整测试用例正文、步骤脚本或重写后的需求。',
    '每条缺口必须给出 sourceBlockId 与 sourceQuote：sourceQuote 必须是该 blockId 原文块中逐字出现的连续片段，不得改写、概括或拼接多个块。',
    '找不到原文依据的怀疑不要输出；宁可少报，也不能编造引用。',
    `允许的 type：${GAP_TYPES.join('、')}；severity：${GAP_SEVERITIES.join('、')}。`,
    '只输出 JSON，不要解释。'
  ].join('\n')
  const user = [
    `需求的原文块（只能从这里引用，sourceBlockId 填块编号，sourceQuote 必须是该块内的连续原文）：`,
    corpus.map((block) => `[${block.blockId}] ${block.text}`).join('\n') || '（无）',
    '',
    `业务规则：${JSON.stringify(rules)}`,
    `已有场景：${JSON.stringify(scenarios.map((s) => ({ id: s.id, title: s.title, dimension: s.dimension,
      dimensions: s.dimensions || [], rules: s.rules || [], expected: s.expected || [] })))}`,
    `已有用例摘要：${JSON.stringify(cases.map(caseSummary))}`,
    '',
    '输出 {"reviewId":"DR-001","gaps":[{"type":"MISSING_BEHAVIOR","description":"...","sourceBlockId":"B0001","sourceQuote":"...",' +
      '"relatedRuleIds":[],"relatedScenarioIds":[],"severity":"HIGH"}],"rejectedCount":0}'
  ].join('\n')
  return { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], corpus }
}

export function parseReviewJson(content) {
  let text = String(content || '').trim()
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) text = fence[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('design-review 未返回 JSON 对象')
  try { return JSON.parse(text.slice(start, end + 1)) } catch (e) {
    throw new Error(`design-review 返回的 JSON 无法解析：${e.message}`)
  }
}

/**
 * 程序复核：逐条检查原文引用。未命中的缺口丢弃并计入 rejectedCount。
 * 不信任模型自报的 rejectedCount。
 */
export function verifyReview(doc, { corpus = [], rules = [], scenarios = [] } = {}) {
  const byBlock = new Map((corpus || []).map((block) => [String(block?.blockId || ''), normalize(block?.text || '')]))
  const ruleIds = new Set((rules || []).map((rule) => String(rule?.id || '')))
  const scenarioIds = new Set((scenarios || []).map((scene) => String(scene?.id || '')))
  const gaps = []
  const rejected = []
  const list = Array.isArray(doc?.gaps) ? doc.gaps : []
  list.forEach((gap, index) => {
    const quote = String(gap?.sourceQuote || '').trim()
    const quoteKey = normalize(quote)
    const description = String(gap?.description || '').trim()
    if (!quote) { rejected.push({ index, reason: '缺少 sourceQuote' }); return }
    if (quoteKey.length < MIN_QUOTE_LENGTH) { rejected.push({ index, reason: `sourceQuote 过短（<${MIN_QUOTE_LENGTH} 字）` }); return }
    // 原文引用必须在「单个原文块」内逐字命中：拼接全部块再匹配，跨块拼出来的伪引用也会命中。
    // 给了 sourceBlockId 就只认那一块；没给则要求唯一命中，命中多个块按无法定位丢弃。
    const declared = String(gap?.sourceBlockId || '').trim()
    let blockId = ''
    if (declared) {
      if (!byBlock.has(declared)) { rejected.push({ index, reason: `sourceBlockId ${declared} 不在原文块清单中` }); return }
      if (!byBlock.get(declared).includes(quoteKey)) { rejected.push({ index, reason: `sourceQuote 未在指定原文块 ${declared} 中命中` }); return }
      blockId = declared
    } else {
      const hits = (corpus || []).filter((block) => normalize(block?.text || '').includes(quoteKey))
      if (!hits.length) { rejected.push({ index, reason: 'sourceQuote 未在任一需求原文中命中' }); return }
      if (hits.length > 1) { rejected.push({ index, reason: `sourceQuote 命中 ${hits.length} 个原文块，无法唯一定位；请提供 sourceBlockId` }); return }
      blockId = String(hits[0].blockId || '')
    }
    if (!description) { rejected.push({ index, reason: '缺少 description' }); return }
    const type = String(gap?.type || '').trim()
    if (!GAP_TYPES.includes(type)) { rejected.push({ index, reason: `未知缺口类型：${type || '(空)'}` }); return }
    const severity = GAP_SEVERITIES.includes(String(gap?.severity || '').trim()) ? String(gap.severity).trim() : 'MEDIUM'
    gaps.push({
      type,
      description,
      sourceQuote: quote,
      sourceBlockId: blockId,
      relatedRuleIds: (Array.isArray(gap?.relatedRuleIds) ? gap.relatedRuleIds : []).map(String).filter((id) => ruleIds.has(id)),
      relatedScenarioIds: (Array.isArray(gap?.relatedScenarioIds) ? gap.relatedScenarioIds : []).map(String).filter((id) => scenarioIds.has(id)),
      severity
    })
  })
  return {
    schemaVersion: 1,
    reviewId: String(doc?.reviewId || 'DR-001'),
    gaps,
    rejectedCount: rejected.length,
    rejected
  }
}

export async function runDesignReview({ dir, index, rules = [], plan = null, cases = [], chat = callQaChat, taskId = '' } = {}) {
  const { messages, corpus } = buildReviewMessages({ index, rules, plan, cases })
  const result = await chat({
    role: 'design-review', taskDir: dir, label: 'design-review', retries: 0,
    responseFormat: { type: 'json_object' }, messages
  })
  if (result && typeof result === 'object' && result.finishReason === 'length') {
    throw new Error('design-review 输出被截断（finish_reason=length）')
  }
  const raw = typeof result === 'string' ? result : result?.content
  const reviewed = verifyReview(parseReviewJson(raw), { corpus, rules, scenarios: plan?.scenarios || [] })
  return {
    ...reviewed,
    taskId: taskId || path.basename(dir || ''),
    generatedAt: new Date().toISOString(),
    promptVersion: DESIGN_REVIEW_PROMPT_VERSION,
    model: result?.record?.model || null,
    advisory: true,
    input: { requirements: (index?.requirements || []).length, rules: rules.length,
      scenarios: (plan?.scenarios || []).length, cases: cases.length },
    rejectedCount: reviewed.rejectedCount
  }
}

function readJson(file, fallback) {
  if (!file || !fs.existsSync(file)) return fallback
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function taskDirOf(id) {
  if (!/^[\w-]+$/.test(id || '')) throw new Error('任务编号非法')
  const dir = path.join(tasksRoot(), id)
  if (!fs.existsSync(path.join(dir, 'task.json'))) throw new Error(`找不到任务 ${id}`)
  return dir
}

export async function main(argv = process.argv.slice(2)) {
  let taskId = ''
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--task') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('--task 缺少值')
      taskId = argv[++i]
    } else if (argv[i] === '--help' || argv[i] === '-h') {
      console.log('用法：node scripts/workflow/design-review.mjs --task <任务号>')
      return null
    } else throw new Error(`未知参数：${argv[i]}`)
  }
  if (!taskId) throw new Error('必须指定 --task <任务号>')
  const dir = taskDirOf(taskId)
  const index = readJson(path.join(dir, 'index.json'), {})
  const rules = readJson(path.join(dir, 'rules.json'), { rules: [] }).rules || []
  const plan = readJson(path.join(dir, 'plan.json'), null)
  const cases = readJson(path.join(dir, 'models.json'), [])
  const doc = await runDesignReview({ dir, index, rules, plan, cases, taskId })
  fs.writeFileSync(path.join(dir, 'design-review.json'), `${JSON.stringify(doc, null, 2)}\n`)
  // 安全刷新：只增删「设计评审」工作表，不改用例总表与审核结论。
  // 已批准的任务不再动工作簿，避免审批哈希失效；评审结果仍落 design-review.json。
  let sheet = { ok: false, skipped: true, reason: '没有 review.xlsx' }
  const xlsx = path.join(dir, 'review.xlsx')
  if (fs.existsSync(xlsx)) {
    if (fs.existsSync(path.join(dir, 'approved.xlsx'))) {
      sheet = { ok: false, skipped: true, reason: '任务已批准，不改动 review.xlsx；评审结果仅写入 design-review.json' }
    } else {
      try {
        const code = runPython('scripts/case-table/design_review_sheet.py',
          ['--xlsx', xlsx, '--review', path.join(dir, 'design-review.json')])
        sheet = code === 0 ? { ok: true } : { ok: false, reason: `design_review_sheet.py 退出码 ${code}` }
      } catch (error) { sheet = { ok: false, reason: error.message } }
    }
  }
  console.log(JSON.stringify({ taskId, gaps: doc.gaps.length, rejectedCount: doc.rejectedCount,
    reviewId: doc.reviewId, promptVersion: doc.promptVersion, sheet }))
  return doc
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`design-review 失败：${error.message}`)
    process.exitCode = 1
  })
}
