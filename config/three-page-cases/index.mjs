import { AI_CORE } from './ai-core.mjs'
import { MARKET_PROMOTION } from './market-promotion.mjs'

/**
 * 本轮范围：AI 助手（评审后 1–34 条）+ 成果集市。
 * 成果推广 17 条按“严格只按 1.8.1 需求”删除：1.8.1 文档无成果推广章节。
 * 其他 AI 模块本期未实现，不进入自动化。
 */
const IMPLEMENTED_AI_SOURCE_IDS = new Set([
  'AI-HOME-01', 'AI-HOME-02', 'AI-HOME-03', 'AI-HOME-04',
  'AI-HOME-05', 'AI-HOME-06', 'AI-HOME-07', 'AI-HOME-08',
  'AI-HOME-09', 'AI-HOME-10', 'AI-HOME-11',
  'AI-SEARCH-01', 'AI-SEARCH-02', 'AI-SEARCH-03', 'AI-SEARCH-04',
  'AI-SEARCH-05', 'AI-SEARCH-09', 'AI-SEARCH-10', 'AI-SEARCH-11',
  'AI-SEARCH-12', 'AI-SEARCH-14', 'AI-SEARCH-15', 'AI-SEARCH-16',
  'AI-SEARCH-18', 'AI-SEARCH-19', 'AI-SEARCH-20', 'AI-SEARCH-21',
  'AI-SEARCH-22', 'AI-SEARCH-23', 'AI-SEARCH-24', 'AI-SEARCH-25',
  'AI-SEARCH-26', 'AI-SEARCH-27', 'AI-SEARCH-28'
])

export const THREE_PAGE_CASES = [
  ...AI_CORE.filter((c) => IMPLEMENTED_AI_SOURCE_IDS.has(c.id)),
  ...MARKET_PROMOTION.filter((c) => c.id.startsWith('MK-'))
]
