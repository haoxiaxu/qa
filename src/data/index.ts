/**
 * 测试数据层的统一出口。
 *
 * 分层意图（本次重构的核心之一）：
 *
 *   src/data/         ← 数据：时间、样本、路径、指标码。**只有事实，没有行为**
 *   src/clients/      ← 参数：唯一的调用风格与校验
 *   src/capabilities/ ← 断言：统一强度分级
 *   specs/            ← 只表达业务意图
 *
 * 这样拆的直接收益：spec 里不再出现 `year: 2026` `'/api/sys/...'`
 * `'帮我推荐几个成果'` 这类**会过期、会漂移**的字面量，它们全部收在这里，
 * 变更时一处修改、一处评审。
 */
export * from './period'
export * from './samples'
export * from './endpoints'
export * from './corpus'
