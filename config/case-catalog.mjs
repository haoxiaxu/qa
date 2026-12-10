/**
 * 用例清单（**bootstrap 种子**，不参与执行）。
 *
 * 2026-12-10 重新开始：旧的 168 条用例种子已整体清空并归档到
 * `archive/pre-reset-20261210-1125/config/case-catalog.mjs`。
 * 本文件保留是因为 `scripts/workflow/execution.mjs` 生成的 spec 会 import
 * 这里的 `caseById`，删掉文件会让整个执行链路断掉。
 *
 * `caseById` 的唯一事实源是用例表 `docs/测试用例表-<版本>-*.xlsx`
 * （见 scripts/lib/case-source.mjs）。本文件的 CATALOG 只在
 * `npm run table:build` 首次没有表时作为种子；现在保持为空，
 * 新用例一律从 1.8.1 需求文档重新生成，不再复用旧编号与旧断言。
 *
 * 编号规则：<模块前缀>-<三位序号>。
 *
 * 每条用例用 `assert` 声明**语义断言**（只写「验什么」，不写「怎么找」），
 * 由 src/capabilities/oracles 解释执行，选择器始终留在 src/pages。
 * `assert` 的取值域与解释器一一对应，由 `npm run check:oracle` 机检：
 *   - 每个 assert 类型都有解释器；
 *   - 每条用例都带 assert（不允许「只跑链路不验语义」）；
 *   - assert 字段与端层一致（api 用例不得用 ui 断言，反之亦然）。
 */
import { caseFromTable } from '../scripts/lib/case-source.mjs'

/**
 * `caseById` 是 spec 取用例的唯一入口。数据源是用例表，不是本文件。
 *
 * @param {string} id 用例编号（如 AI-012）
 * @returns {Promise<{ id: string, title: string, reqs: string[], tier: 'ui'|'api', prio: string, assert: { type: string, [k: string]: any } }>}
 */
export function caseById(id, param = undefined) {
  return caseFromTable(id, { param })
}

/** 旧种子已清空；首次建表请从新生成的用例草稿导入，不要恢复归档里的旧清单。 */
export const CATALOG = {
  AI: [],
  MARKET: [],
  PROMOTION: []
}
