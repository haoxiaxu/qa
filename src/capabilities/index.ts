/**
 * 能力层统一入口。
 *
 * 为什么要有 barrel 文件：原来「能力相关的东西」散在 src/fixtures/（fixed-metric / duplication /
 * material / capability）与 src/assertions/（content）两处，命名也各自为政。写一条新用例时
 * 要么翻目录猜该从哪导入，要么直接把实现复制进 spec —— 后者就是复用率只有 21% 的根本原因。
 *
 * 现在的分层（由下往上，上层只依赖下层）：
 *
 *   src/data/                        数据层：周期、样本、路径、指标码（只有事实，没有行为）
 *          ↓
 *   src/clients/api-client.ts        传输层：HTTP、轮询、token
 *          ↓
 *   src/capabilities/block.ts        返回块结构：归一化、取 section、计数
 *   src/capabilities/fixed-metric.ts 领域协议：指标码、周期规则、结构契约、Excel 导出
 *   src/capabilities/duplication.ts  领域协议：查重块、taskCode、三格式真实下载
 *   src/capabilities/material.ts     领域前置：素材上传（查重 / 知识库共用）
 *          ↓
 *   src/capabilities/assert-strength.ts  断言强度分级（must* / should* / sanity*）
 *   src/capabilities/assertions.ts       通用断言（不依赖业务结构）
 *   src/capabilities/block-assertions.ts 内容级断言（需要 block 上下文）
 *          ↓
 *   specs/*.spec.ts                  只表达业务意图
 *
 * 用法：`import { shouldEqual, runFixedMetric } from '../../src/capabilities'`
 */
export * from './assert-strength'
export * from './block'
export * from './fixed-metric'
export * from './duplication'
export * from './material'
export * from './assertions'
export * from './block-assertions'
export * from './ui-dialog'
export * from './case-oracle'
