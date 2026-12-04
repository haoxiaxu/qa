/**
 * 测试步骤 / 输入数据 / 预期结果 的**生成规则**。
 *
 * 为什么要有这一层
 * ----------------
 * 用例表里「测试步骤」「预期结果」两列原本留空，写着「由执行人按用例补」。
 * 这不是谨慎，是把活推给执行人：168 条用例的执行人各不相同，没人是靠记忆
 * 写出可复现步骤的，最后必然变成「点一下、看看对不对」——跑完了也说不清测了什么。
 *
 * 而这三列其实**不需要人写**：信息全在已有数据里——
 *   - 端层（api/ui/track/visual）决定「以什么方式发起、在哪里观察」；
 *   - 需求单元的 `kind` + 正文决定「验什么、看哪里」；
 *   - 用例参数化时的 args 决定「输入数据」；
 *   - 章节的「前置条件 / 后置条件」就是场景。
 *
 * 所以这里按端层给出一套**可复现的通用骨架**，再用需求正文按 `kind` 做特化。
 * 三条硬规矩：
 *   1. 步骤必须可复现：每条都写「做什么 + 在哪看」，不写「检查是否正确」这种废话；
 *   2. 预期必须可判定：要么给出可比对的字段/取值，要么明确写出「与需求原文一致」的比对对象；
 *   3. 推不出来的地方**不编**，显式写成 `【人工补充】…`，让缺口可见，
 *      而不是用一段看起来很像的套话糊过去。
 *
 * 这个模块同时被两处使用，保证「表里写的」和「实际要做的」是同一份规则：
 *   - scripts/case-table/build_xlsx.py（经 node 取 JSON，Python 只排版）
 *   - spec 生成 / 评审时的人工对照
 */

/** 端层 → 发起方式的一句话说明，供步骤与前置条件共用 */
export const TIER_ACTION = {
  api: '调用接口',
  ui: '在页面上操作',
  track: '在页面上触发上报',
  visual: '在页面上截图比对'
}

const KIND_LABEL = {
  rule: '业务规则',
  field: '字段/结构',
  action: '操作',
  validation: '校验',
  permission: '权限',
  data: '数据',
  display: '展示',
  interaction: '交互',
  track: '埋点',
  attr: '公共属性',
  event: '埋点事件',
  '\u0000default': '需求'
}

/** 把需求正文切成可读的短句（保留完整语义，不做关键词抽取） */
export function splitRequirement(text) {
  return String(text || '')
    .split(/[；;。]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * 从需求正文里抽出「可比对的取值清单」。
 * 例如「支持按匹配度、相关度、评分、收藏数、上架时间排序」→ 5 个取值。
 * 刻意保守：只认「A、B、C」这种顿号列举且至少 3 项，否则返回空数组。
 */
/**
 * 从需求正文里抽出「可比对的取值清单」。
 * 例如「支持按匹配度、相关度、评分、收藏数、上架时间排序」→ 5 个取值。
 * 刻意保守：
 *   - 只看第一个分句，避免把后面另一个列举串进来；
 *   - 至少 3 项才算列举；
 *   - 任一候选超过 20 字就视为句子而非取值，放弃（否则会把整段字段说明误解成选项）。
 */
export function listValues(text) {
  const first = String(text || '').split(/[。；;]/)[0] || ''
  for (const m of first.matchAll(/[:：]?([^，,。；;：:]{1,40}?、[^，,。；;：:]{1,40}?、[^，,。；;：:]{1,40}?)(?=[，,。；;]|$)/g)) {
    const cands = m[1]
      .split('、')
      .map((s) => s.replace(/^(支持|按|包括|包含|以及)/, '').trim())
      .filter(Boolean)
    if (cands.length < 3) continue
    if (cands.some((s) => s.length > 20)) continue
    return cands
  }
  return []
}

/** 数字类约束：「前4条」「不少于3个」「≤5」 */
export function numberConstraints(text) {
  const out = []
  for (const m of String(text || '').matchAll(/(?:前|展示|至少|不少于|最多|不超过|≥|≤|>|<)\s*(\d+)\s*(条|个|项|次|秒|个字符)?/g)) {
    out.push({ raw: m[0].trim(), n: Number(m[1]), unit: m[2] || '' })
  }
  return out
}

/**
 * 某条用例的步骤 / 输入 / 预期。
 *
 * @param {object} caseRec   expandCatalog() 的用例记录
 * @param {object} ctx       { reqs: {id: rec}, sections: {section: rec}, version }
 * @param {object|null} inst 参数化实例（含 key/label/args），非参数化为 null
 * @returns {{ steps: string[], inputs: string[], expected: string[] }}
 */
export function caseRecipe(caseRec, ctx, inst = null) {
  const tier = caseRec.tier
  const prio = caseRec.prio

  // 人工设计优先：清单里的 table 是逐条写死的步骤/输入/预期。
  // 有它就用它，不再用「按标题套模板」推断——模板只能保证格式，保证不了内容。
  if (caseRec.table && (caseRec.table.steps || caseRec.table.expected)) {
    const inputs = (caseRec.table.inputs || []).slice()
    if (inst && inst.args) inputs.unshift(`${inst.label}：${JSON.stringify(inst.args)}`)
    if (!inputs.length && caseRec.data) inputs.push(caseRec.data)
    if (!inputs.length) inputs.push('【人工补充】该用例未声明输入数据')
    return {
      steps: caseRec.table.steps || [],
      inputs,
      expected: caseRec.table.expected || [],
      priority: prio
    }
  }

  const reqRecs = (caseRec.reqs || []).map((id) => ctx.reqs[id]).filter(Boolean)
  const section = reqRecs.length ? ctx.sections[reqRecs[0].section] : null
  const pre = section ? (section.preconditions || []).map((p) => p.text).filter(Boolean) : []
  const post = section ? (section.postconditions || []).map((p) => p.text).filter(Boolean) : []
  const isTrack = tier === 'track' || reqRecs.some((r) => r.kind === 'event' || r.kind === 'attr')
  // 后置条件只在本章节描述「本条需求的结果」时才写进步骤：阈值取 3 个二元组重合，
  // 否则 3.6.1 的组织同步后置条件会被安到 3.7.1 的埋点用例上（正文数据里就有这种错位）。
  // 埋点章节的后置条件本身也混进了组织同步的内容，对埋点用例一律不展开。
  const postRelevant = isTrack ? [] : post.filter((t) => reqRecs.some((r) => sharesKeyword(t, r.text)))

  const steps = []
  const inputs = []
  const expected = []

  // ── 步骤 1：到达场景。前置条件本身就是文档给的第一段操作
  if (pre.length) {
    steps.push(`准备场景：${pre.map((t) => t.replace(/[。；;]\s*$/, '')).join('；')}`)
  } else {
    steps.push(`准备场景：以具备该模块访问权限的账号登录，进入「${section ? section.title : caseRec.module}」`)
  }

  // ── 步骤 2：发起动作（按端层）
  if (tier === 'api') {
    steps.push(`调用「${caseRec.title}」对应接口，按下方输入数据传参`)
  } else if (tier === 'track') {
    steps.push('打开埋点抓取（Network / 埋点调试工具），保持上报通道畅通')
    const triggers = trackTriggers(reqRecs)
    if (triggers.length) steps.push(`依次触发：${triggers.join(' → ')}`)
    else steps.push('在页面上执行触发动作后，抓取对应埋点上报报文')
  } else if (tier === 'visual') {
    steps.push('按基线分辨率准备页面，进入目标页面并等待首屏稳定（无骨架屏/加载动画）')
  } else {
    steps.push(`在页面上操作：${caseRec.title}`)
  }

  // ── 步骤 3：观察点。按需求 kind 特化
  const kinds = new Set(reqRecs.map((r) => r.kind).filter(Boolean))
  if (tier === 'track' || kinds.has('event') || kinds.has('attr')) {
    steps.push('核对上报报文的事件名与属性集合（字段名、类型、取值）')
    steps.push('对照 3.7.1 埋点表的公共属性与事件属性清单逐项比对')
  } else if (tier === 'visual') {
    steps.push('截图并与基线图逐像素/逐区域比对')
  } else if (tier === 'api') {
    steps.push('检查响应状态码、业务码与响应体字段')
    steps.push('按下方预期结果逐项比对字段有无、取值与排序')
  } else {
    steps.push('按下方预期结果逐项在页面上核对展示内容与交互结果')
  }

  if (postRelevant.length) steps.push(`确认后置结果：${postRelevant.join('；')}`)

  // ── 输入数据：参数组优先，其次清单 data，最后按端层给最小可用样本
  if (inst && inst.args) {
    inputs.push(`${inst.label}：${JSON.stringify(inst.args, null, 0)}`)
  }
  if (caseRec.data) inputs.push(caseRec.data)
  if (!inputs.length) {
    if (tier === 'api') inputs.push('【人工补充】该接口的必填入参样本（账号 / 组织 / 目标对象 ID）')
    else if (tier === 'track') inputs.push('【人工补充】触发动作所需的样本对象（如成果 ID、评论内容）')
    else inputs.push('【人工补充】执行用的样本数据（账号、目标对象、时间范围）')
  }

  // ── 预期结果：需求正文就是验收标准，这里做可判定化改写
  if (isTrack) {
    // 埋点用例的验收对象是「报文里的字段」与「触发是否真的发生」，
    // 不是需求原文那句话，所以按埋点表的两列分别给出核对点。
    const checks = trackChecks(reqRecs)
    if (checks.length) expected.push(...checks)
    else for (const r of reqRecs) expected.push(r.text)
    expected.push('公共属性齐全且类型正确：user_id / org_code / org_name / dept / user_role / session_id / event_time / page_path / referrer / ua / browser / os / net_type')
  } else {
    for (const r of reqRecs) {
      const parts = splitRequirement(r.text)
      for (const p of parts) {
        const nums = numberConstraints(p)
        if (nums.length) {
          expected.push(`${p}（核对点：${nums.map((x) => x.raw).join(' / ')}）`)
        } else {
          expected.push(p)
        }
      }
      const values = listValues(r.text)
      if (values.length >= 3) {
        expected.push(`上述取值须逐项可用且互不串味：${values.join(' / ')}`)
      }
    }
  }
  if (!expected.length) expected.push('【人工补充】按需求原文给出可判定的预期结果')

  return {
    steps: dedupe(steps),
    inputs: dedupe(inputs),
    expected: dedupe(expected),
    priority: prio
  }
}

/**
 * 埋点需求正文的结构是固定的：
 *   - 公共属性（PUB-xx）：`公共属性｜<维度>｜字段 <field…>｜<取值说明>`
 *   - 埋点事件（EVT-xx）：`<模块>｜<页面>｜<触发动作1；触发动作2…>｜关键属性：<…>`
 * 这里按 kind 分别解析，把「触发动作」变成可执行步骤、把「字段」变成核对点，
 * 而不是让执行人去猜。
 */
export function trackTriggers(reqRecs) {
  const out = []
  for (const r of reqRecs) {
    if (r.kind !== 'event') continue
    const parts = String(r.text || '').split('｜')
    if (parts.length < 4) continue
    for (const t of (parts[2] || '').split(/[；;]/)) {
      const s = t.trim()
      if (s) out.push(`${parts[1].trim()}：${s}`)
    }
  }
  return dedupe(out)
}

/** 埋点核对点：公共属性给字段名，事件给关键属性 */
export function trackChecks(reqRecs) {
  const out = []
  for (const r of reqRecs) {
    const parts = String(r.text || '').split('｜')
    if (r.kind === 'pub-attr' && parts.length >= 3) {
      const fields = (parts[2] || '').replace(/^字段\s*/, '').trim()
      const desc = (parts[3] || '').trim().replace(/[；;]\s*$/, '')
      out.push(`公共属性「${parts[1].trim()}」：报文须含 ${fields}${desc ? `（${desc}）` : ''}`)
    } else if (r.kind === 'event' && parts.length >= 4) {
      const attrs = (parts[3] || '').replace(/^关键属性[:：]/, '').trim()
      out.push(`事件「${parts[0].trim()} - ${parts[1].trim()}」：报文须含关键属性 ${attrs}`)
    }
  }
  return dedupe(out)
}

function dedupe(arr) {
  const seen = new Set()
  const out = []
  for (const x of arr) {
    const k = String(x).trim()
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(k)
  }
  return out
}

/**
 * 两段文本是否在说同一件事：共有一个长度 ≥2 的中文片段即认为相关。
 * 只用来过滤章节后置条件，不承担语义判定，宁可漏也不要串。
 */
function sharesKeyword(a, b) {
  const grams = (s) => {
    const out = new Set()
    const t = String(s || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')
    for (let i = 0; i + 2 <= t.length; i += 1) out.add(t.slice(i, i + 2))
    return out
  }
  const gb = grams(b)
  let hit = 0
  for (const g of grams(a)) if (gb.has(g)) hit += 1
  // 单个二元组重合太容易蒙中（「用户」「系统」到处都是），至少 3 个才算同一件事
  return hit >= 3
}

/** 生成规则自检：返回问题列表，供 check-catalog / qa:check 使用 */
export function auditRecipes(cases, ctx) {
  const problems = []
  let missing = 0
  let placeholder = 0
  for (const c of cases) {
    const list = c.params && c.params.length ? c.params.map((p) => ({ key: p.key, label: p.label || p.key, args: p.args })) : [null]
    for (const inst of list) {
      const r = caseRecipe(c, ctx, inst)
      if (!r.steps.length || !r.expected.length) missing += 1
      // 三列都要看：早期只查 steps/expected，导致输入数据 162/176 是【人工补充】却报 0
      const all = [...r.steps, ...r.inputs, ...r.expected]
      if (all.some((s) => String(s).includes('【人工补充】'))) placeholder += 1
    }
  }
  return { problems, missing, placeholder }
}
