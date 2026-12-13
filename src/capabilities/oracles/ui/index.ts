/**
 * 界面层断言解释器注册表。
 *
 * 键 == `config/oracles.mjs` 里 tier='ui' 的类型名 == 本目录同名文件的导出函数名。
 * `npm run check:oracle` 会比对这三者，缺一即失败（这是评审里
 * 「清单里有 action、switch 里没分支、一跑就 throw」的根治手段）。
 */
import type { UiOracleHandler } from '../index'
import { bubbles } from './bubbles'
import { copy } from './copy'
import { composer } from './composer'
import { bubbleSwitch } from './bubble-switch'
import { sendPreset } from './send-preset'
import { cancelPreset } from './cancel-preset'
import { editPreset } from './edit-preset'
import { historyMenu } from './history-menu'
import { entry } from './entry'
import { cardStream } from './card-stream'
import { cardFields } from './card-fields'
import { cardTruncate } from './card-truncate'
import { cardClick } from './card-click'
import { cardCount } from './card-count'
import { loadMore } from './load-more'
import { emptyState } from './empty-state'
import { favoriteToggle } from './favorite-toggle'
import { unfavorite } from './unfavorite'
import { favoriteRealtime } from './favorite-realtime'
import { intent } from './intent'
import { intentDialog } from './intent-dialog'
import { intentGuard } from './intent-guard'
import { intentCancel } from './intent-cancel'
import { intentRoute } from './intent-route'
import { permissionGuard } from './permission-guard'
import { promotionStats } from './promotion-stats'
import { promotionList } from './promotion-list'
import { promotionSearch } from './promotion-search'
import { promotionDetail } from './promotion-detail'
import { rankBoard } from './rank-board'
import { metricBoard } from './metric-board'
import { entryButton } from './entry-button'
import { dialogFlow } from './dialog-flow'
import { aiAssist } from './ai-assist'
import { listContract } from './list-contract'
import { dialogGuard } from './dialog-guard'
import { permissionEntry } from './permission-entry'
import { idempotent } from './idempotent'
import { valueAgree } from './value-agree'
import { textContract } from './text-contract'
import { countAtLeast } from './count-at-least'
import { collectionEqualsApi } from './collection-equals-api'
import { sumEquals } from './sum-equals'
import { fieldEqualsEach } from './field-equals-each'
import { expect } from './expect'

export const UI_ORACLES = {
  'ui.bubbles': bubbles as UiOracleHandler,
  'ui.copy': copy as UiOracleHandler,
  'ui.composer': composer as UiOracleHandler,
  'ui.bubbleSwitch': bubbleSwitch as UiOracleHandler,
  'ui.sendPreset': sendPreset as UiOracleHandler,
  'ui.cancelPreset': cancelPreset as UiOracleHandler,
  'ui.editPreset': editPreset as UiOracleHandler,
  'ui.historyMenu': historyMenu as UiOracleHandler,
  'ui.entry': entry as UiOracleHandler,
  'ui.cardStream': cardStream as UiOracleHandler,
  'ui.cardFields': cardFields as UiOracleHandler,
  'ui.cardTruncate': cardTruncate as UiOracleHandler,
  'ui.cardClick': cardClick as UiOracleHandler,
  'ui.cardCount': cardCount as UiOracleHandler,
  'ui.loadMore': loadMore as UiOracleHandler,
  'ui.emptyState': emptyState as UiOracleHandler,
  'ui.favoriteToggle': favoriteToggle as UiOracleHandler,
  'ui.unfavorite': unfavorite as UiOracleHandler,
  'ui.favoriteRealtime': favoriteRealtime as UiOracleHandler,
  'ui.intent': intent as UiOracleHandler,
  'ui.intentDialog': intentDialog as UiOracleHandler,
  'ui.intentGuard': intentGuard as UiOracleHandler,
  'ui.intentCancel': intentCancel as UiOracleHandler,
  'ui.intentRoute': intentRoute as UiOracleHandler,
  'ui.permissionGuard': permissionGuard as UiOracleHandler,
  'ui.promotionStats': promotionStats as UiOracleHandler,
  'ui.promotionList': promotionList as UiOracleHandler,
  'ui.promotionSearch': promotionSearch as UiOracleHandler,
  'ui.promotionDetail': promotionDetail as UiOracleHandler,
  // 声明式长尾：语义 ref + 谓词（config/expects.mjs）
  'ui.expect': expect as UiOracleHandler,
  // 1.6 需求回归新增
  'ui.rankBoard': rankBoard as UiOracleHandler,
  'ui.metricBoard': metricBoard as UiOracleHandler,
  'ui.entryButton': entryButton as UiOracleHandler,
  'ui.dialogFlow': dialogFlow as UiOracleHandler,
  'ui.aiAssist': aiAssist as UiOracleHandler,
  'ui.listContract': listContract as UiOracleHandler,
  'ui.dialogGuard': dialogGuard as UiOracleHandler,
  'ui.permissionEntry': permissionEntry as UiOracleHandler,
  'ui.idempotent': idempotent as UiOracleHandler,
  'ui.valueAgree': valueAgree as UiOracleHandler,
  'ui.textContract': textContract as UiOracleHandler,
  // 结构化集合能力（U7）
  'ui.countAtLeast': countAtLeast as UiOracleHandler,
  'ui.collectionEqualsApi': collectionEqualsApi as UiOracleHandler,
  'ui.sumEquals': sumEquals as UiOracleHandler,
  'ui.fieldEqualsEach': fieldEqualsEach as UiOracleHandler
} as const
