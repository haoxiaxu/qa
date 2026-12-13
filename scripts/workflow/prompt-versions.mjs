/**
 * Prompt 版本台账：四个阶段各自一个独立版本号。
 *
 * 为什么必须分开：Scope / Rules / Planner / Generator 的提示词改动会分别影响
 * 不同指标。只留一个「全局 PROMPT_VERSION」时，改 Scope 提示词也会让 Generator
 * 的缓存与评测结果一起失效，评测报告里说不清「这次退化是哪个阶段改坏的」。
 *
 * 使用规则：
 *   1. 改某个阶段的提示词（含硬约束、输出 schema、示例），必须 bump 对应版本；
 *   2. 只 bump 被改的那个阶段，其它阶段保持不变；
 *   3. 生成缓存只按 generator 版本失效，不因 scope/rules 版本变化而重跑；
 *   4. 评测记录里写完整四元组，Baseline 对比必须能区分「Prompt 变」与「模型变」。
 *
 * 版本格式：YYYY-MM-DD.N（同一天第 N 次修改）。
 */
export const PROMPT_VERSIONS = Object.freeze({
  scope: '2026-12-13.1',
  rules: '2026-12-13.1',
  planner: '2026-12-13.1',
  generator: '2026-12-13.1'
})

export const PROMPT_STAGES = Object.freeze(Object.keys(PROMPT_VERSIONS))

export function promptVersionOf(stage) {
  const value = PROMPT_VERSIONS[stage]
  if (!value) throw new Error(`未知 Prompt 阶段：${stage}；支持 ${PROMPT_STAGES.join('、')}`)
  return value
}

/** 完整版本快照（写进评测记录、批次输入与报告头）。 */
export function promptVersionRecord() {
  return { ...PROMPT_VERSIONS }
}

/** 版本组合的稳定标识：同组合同哈希，便于 Baseline 与批次互相对照。 */
export function promptVersionKey() {
  return PROMPT_STAGES.map((stage) => `${stage}@${PROMPT_VERSIONS[stage]}`).join('+')
}

/**
 * 独立漏测评审的提示词版本。
 *
 * 刻意不并入四阶段 PROMPT_VERSIONS：评审不参与生成缓存，也不该因为
 * 「评审提示词改了一句」就让整条生成链路的 Prompt 组合键失效、Baseline 判成不可比。
 * 它只写进 design-review.json，供评审结果自身追溯。
 */
export const DESIGN_REVIEW_PROMPT_VERSION = '2026-12-13.1'
