/**
 * 业务语料的类型化入口。
 *
 
 */
import { createRequire } from 'node:module'

const require_ = createRequire(import.meta.url)
const raw = require_('../../docs/datasets/ai-keywords.json') as {
  marketKeyword: string
  recoverKeyword: string
  missingKeyword: string
  recommendPrompt: string
  countPrompt: string
  matchSortKeyword: string
  exactOutcomeName: string
  fuzzyNameKeyword: string
  introKeyword: string
  capabilityKeyword: string
  scenarioKeyword: string
  longIntroKeyword: string
}

export interface Corpus {
  /** 集市检索用例的通用关键词（分页/排序类） */
  marketKeyword: string
  /** 空态之后用来验证「可恢复」的关键词 */
  recoverKeyword: string
  /** 构造零结果用的关键词 */
  missingKeyword: string
  /** 推荐型提问（卡片流类用例） */
  recommendPrompt: string
  /** 非推荐问法（问数类用例） */
  countPrompt: string
  /** 匹配度排序用例的关键词（结果要足以排序，又不能只有一个） */
  matchSortKeyword: string
  /** 在库成果的完整名称（「按成果名称精确检索」的样本） */
  exactOutcomeName: string
  /** 名称片段（「按成果名称模糊检索」的样本） */
  fuzzyNameKeyword: string
  /** 简介里出现的词（「按简介检索」的样本） */
  introKeyword: string
  /** 简介/能力描述里出现的词（「按能力描述检索」的样本） */
  capabilityKeyword: string
  /** 应用场景里出现的词（「按应用场景检索」的样本） */
  scenarioKeyword: string
  /** 简介超长成果的名称片段（简介截断/长文本类用例的样本） */
  longIntroKeyword: string
}

export const CORPUS: Corpus = Object.freeze({
  marketKeyword: raw.marketKeyword,
  recoverKeyword: raw.recoverKeyword,
  missingKeyword: raw.missingKeyword,
  recommendPrompt: raw.recommendPrompt,
  countPrompt: raw.countPrompt,
  matchSortKeyword: raw.matchSortKeyword,
  exactOutcomeName: raw.exactOutcomeName,
  fuzzyNameKeyword: raw.fuzzyNameKeyword,
  introKeyword: raw.introKeyword,
  capabilityKeyword: raw.capabilityKeyword,
  scenarioKeyword: raw.scenarioKeyword,
  longIntroKeyword: raw.longIntroKeyword
})
