/**
 * 接口层断言解释器注册表。
 *
 * 键 == `config/oracles.mjs` 里 tier='api' 的类型名 == 本目录同名文件的导出函数名。
 * `npm run check:oracle` 会比对这三者，缺一即失败。
 *
 * searchSort / searchRankRule 同住 search-sort.ts：两者共用 SORT_RULE_FIELD 与单调性判定，
 * 拆成两个文件就会让「档位 → 字段」出现第二份口径。
 */
import type { ApiOracleHandler } from '../index'
import { searchHit } from './search-hit'
import { searchSafe } from './search-safe'
import { searchSort, searchRankRule } from './search-sort'
import { searchRange } from './search-range'
import { mailLink } from './mail-link'

export const API_ORACLES = {
  'api.searchHit': searchHit as ApiOracleHandler,
  'api.searchSafe': searchSafe as ApiOracleHandler,
  'api.searchSort': searchSort as ApiOracleHandler,
  'api.searchRankRule': searchRankRule as ApiOracleHandler,
  'api.searchRange': searchRange as ApiOracleHandler,
  'api.mailLink': mailLink as ApiOracleHandler
} as const
