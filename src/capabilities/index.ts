/**
 * 能力层统一入口。
 *
 * 为什么要有 barrel 文件：写一条新用例时不该翻目录猜该从哪导入，否则实现会被复制进 spec
 * ——那正是本仓库复用率只有 21% 的成因。
 *
 * 现在的分层（由下往上，上层只依赖下层；由 `npm run audit:maintainability` 与 check:oracle 机检）：
 *
 *   src/config/ + src/data/          配置与数据：环境、周期、样本、指标码（只有事实，没有行为）
 *          ↓
 *   src/clients/*                    传输层：HTTP、轮询、token
 *          ↓
 *   src/pages/*                      页面层：**全部 DOM 选择器只在这里**
 *          ↓
 *   src/capabilities/block.ts        返回块结构：归一化、取 section、计数
 *   src/capabilities/fixed-metric.ts 领域协议：指标码、周期规则、结构契约、Excel 导出
 *   src/capabilities/duplication.ts  领域协议：查重块、taskCode、三格式真实下载
 *   src/capabilities/material.ts     领域前置：素材上传（查重 / 知识库共用）
 *          ↓
 *   src/capabilities/assert-strength.ts  断言强度分级（must* / should* / sanity*）
 *   src/capabilities/assertions.ts       通用断言（不依赖业务结构）
 *   src/capabilities/block-assertions.ts 内容级断言（需要 block 上下文）
 *   src/capabilities/ui-dialog.ts        意向确认弹窗契约（与页面层通过定位器集合交互）
 *          ↓
 *   src/capabilities/oracles/*       语义断言解释器：按 assert.type 分发，**不含选择器**
 *          ↓
 *   specs/*.spec.ts                  只表达业务意图：用例编号 + 一行 runUiAssertion / runApiAssertion
 *
 * 用法：
 *   import { runUiAssertion } from '../../src/capabilities'
 *   import { caseById } from '../../config/case-catalog.mjs'
 *   await runUiAssertion(ui, caseById('AI-012'), testInfo)
 */
export * from './assert-strength'
export * from './block'
export * from './fixed-metric'
export * from './duplication'
export * from './material'
// 旧的 assertions.ts（expect* 一族，20 个函数）已删除：
// 它与 assert-strength.ts 的 must/should/sanity 三族完全重复，属评审第④条「断言族重复」。
// 删除依据：全仓零引用（src/specs/scripts/config 均无 import 或调用）。
// 断言强度分级只保留 assert-strength.ts 一处口径。
export * from './block-assertions'
export * from './ui-dialog'
export * from './oracles'
