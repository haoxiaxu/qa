/**
 * 需求文本比较的确定性基础函数。
 *
 * 第五阶段最重要的边界是「语义判断不能由模型代替人工」，所以这里只做
 * 可复核的文本处理：格式归一、字符相似度、业务信号词、数值与引号字段提取。
 * 所有输出都能用「改前 / 改后原文 + 命中的规则」解释，不产生不可复现的分数。
 */

/** 全角 → 半角：只处理需求文档里常见的标点与空格，不动汉字。 */
const FULLWIDTH = Object.freeze({
  '，': ',', '。': '.', '；': ';', '：': ':', '（': '(', '）': ')', '【': '[', '】': ']',
  '“': '"', '”': '"', '‘': "'", '’': "'", '！': '!', '？': '?', '、': ',',
  '《': '<', '》': '>', '　': ' ', '～': '~', '－': '-', '—': '-', '…': '...'
})

/** 章节/列表编号前缀（`1.`、`(2)`、`①`）不是需求内容，格式比较时去掉。 */
const LIST_MARK = /^\s*(?:\(?\d+[.)、]|[①-⑳])\s*/

/** 格式归一：全角转半角、去空白、去标点符号、去列表编号。 */
export function stripFormat(value) {
  return String(value ?? '')
    .replace(/[，。；：（）【】“”‘’！？、《》　～－—…]/g, (char) => FULLWIDTH[char] ?? char)
    .replace(LIST_MARK, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g, '')
    .toLowerCase()
}

/** 保留数字与引号字段的归一文本，用于判断「是否只改了标点/空白」。 */
export function stripWhitespaceOnly(value) {
  return String(value ?? '').replace(/[\s\u3000]+/g, '').replace(/[，。；：、,.;:]/g, '')
}

const bigrams = (value) => {
  const text = stripFormat(value)
  const out = new Map()
  for (let i = 0; i < text.length - 1; i++) {
    const key = text.slice(i, i + 2)
    out.set(key, (out.get(key) || 0) + 1)
  }
  return out
}

/** Dice 系数：0~1，只依赖字符二元组，同一输入永远同一结果。 */
export function similarity(a, b) {
  const left = stripFormat(a), right = stripFormat(b)
  if (!left && !right) return 1
  if (!left || !right) return 0
  if (left === right) return 1
  const one = bigrams(left), two = bigrams(right)
  let overlap = 0, total = 0
  for (const [key, count] of one) {
    total += count
    const other = two.get(key) || 0
    overlap += Math.min(count, other)
  }
  for (const count of two.values()) total += count
  return total ? (2 * overlap) / total : 0
}

/** 一个字符串的字符被另一个字符串覆盖的比例（用于合并/拆分识别）。 */
export function coverage(part, whole) {
  const source = stripFormat(part), target = stripFormat(whole)
  if (!source) return 1
  if (!target) return 0
  const pool = new Map()
  for (const char of target) pool.set(char, (pool.get(char) || 0) + 1)
  let hit = 0
  for (const char of source) {
    const left = pool.get(char) || 0
    if (left > 0) { hit += 1; pool.set(char, left - 1) }
  }
  return hit / source.length
}

/** 业务信号词：出现/消失都可能改变规则含义，必须作为「实质变化」的确定证据。 */
export const BUSINESS_SIGNALS = Object.freeze({
  negation: ['不再', '不', '未', '无', '禁止', '取消', '关闭', '停止', '不允许', '不能', '无需', '免于', '跳过'],
  condition: ['如果', '若', '当', '除非', '否则', '仅当', '只有', '前提是'],
  quantifier: ['至少', '最多', '不超过', '不少于', '大于', '小于', '等于', '以上', '以下', '不少于', '不多于'],
  modality: ['必须', '应当', '需要', '可以', '允许', '支持', '默认', '自动', '只能', '仅'],
  state: ['有效', '失效', '启用', '停用', '删除', '恢复', '锁定', '解锁', '通过', '驳回']
})

const SIGNAL_LABELS = Object.freeze({
  negation: '否定/禁止', condition: '条件', quantifier: '数量阈值', modality: '强制/允许', state: '状态'
})

/** 命中的业务信号（去重后按类别返回）。 */
export function signalsOf(value) {
  const text = String(value ?? '')
  const hits = {}
  for (const [kind, words] of Object.entries(BUSINESS_SIGNALS)) {
    const found = words.filter((word) => text.includes(word))
    if (found.length) hits[kind] = found
  }
  return hits
}

/** 数字（含百分比）清单，排序后比较；顺序无关，重复保留。 */
export function numbersOf(value) {
  return (String(value ?? '').match(/\d+(?:\.\d+)?%?/g) || []).sort()
}

/** 引号内字段名/提示语：改字段名通常等于改业务对象。 */
export function quotedOf(value) {
  const out = []
  const text = String(value ?? '')
  for (const match of text.matchAll(/[「『“"']([^」』”"']{1,40})[」』”"']/g)) out.push(match[1].trim())
  return out.sort()
}

/** 对称差：只返回「一边有、另一边没有」的项，保持稳定排序。 */
export function diffSet(left = [], right = []) {
  const a = new Set(left), b = new Set(right)
  return {
    removed: [...a].filter((item) => !b.has(item)).sort(),
    added: [...b].filter((item) => !a.has(item)).sort()
  }
}

/** 原文差异的简要片段：公共前后缀之外的部分，供审核表展示。 */
export function textSpanDiff(before, after) {
  const left = String(before ?? ''), right = String(after ?? '')
  let start = 0
  const max = Math.min(left.length, right.length)
  while (start < max && left[start] === right[start]) start++
  let end = 0
  while (end < max - start && left[left.length - 1 - end] === right[right.length - 1 - end]) end++
  return {
    removed: left.slice(start, left.length - end),
    added: right.slice(start, right.length - end),
    commonPrefix: left.slice(0, start)
  }
}

/**
 * 业务信号比较：返回「哪些信号发生变化」。
 *
 * 只有在信号确实变化时才改判实质变化。单个否定词 `不` 容易在
 * 「不同」「布局」这类词里误命中，所以否定类按词边界过滤，并且
 * `不再/不能/不允许` 这类更具体的词命中时不重复计 `不`。
 */
export function businessSignalDiff(before, after) {
  const left = signalsOf(before), right = signalsOf(after)
  const changes = []
  for (const kind of Object.keys(BUSINESS_SIGNALS)) {
    const one = (left[kind] || []).filter((word) => !(kind === 'negation' && word === '不'
      && (left.negation || []).some((other) => other.length > 1 && other.includes('不'))))
    const two = (right[kind] || []).filter((word) => !(kind === 'negation' && word === '不'
      && (right.negation || []).some((other) => other.length > 1 && other.includes('不'))))
    const { removed, added } = diffSet(one, two)
    if (removed.length || added.length) {
      changes.push({ kind, label: SIGNAL_LABELS[kind], removed, added })
    }
  }
  return changes
}

/** 数值变化：文本里的每个数字都可能是阈值，改了就必须复核。 */
export function numberDiff(before, after) {
  const { removed, added } = diffSet(numbersOf(before), numbersOf(after))
  return removed.length || added.length ? { removed, added } : null
}

/** 引号字段变化：字段改名/新增提示语通常改变可验收对象。 */
export function quotedDiff(before, after) {
  const { removed, added } = diffSet(quotedOf(before), quotedOf(after))
  return removed.length || added.length ? { removed, added } : null
}
