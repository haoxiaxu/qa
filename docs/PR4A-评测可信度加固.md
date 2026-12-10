# PR 4A：AI 质量评测引擎可信度加固

> 范围：`eval/` 评测层与规则级结论（`scripts/workflow/trace.mjs`）。
> 不改正式入口 `qa:start / qa:continue / qa:revise`，不改 Playwright 执行架构，不动产品源码。

## 一、解决的问题

第三阶段的评测能跑通、能对比基准，但存在三处「看起来对、其实不设防」：

1. **错误合并拿满分**：一个候选规则被两条标准规则同时认领时，旧 `matchGold` 会把它
   同时记作两条的命中，Precision/Recall 都是 1。审核表上规则齐全，实际只验了一件事。
2. **映射自证**：评测直接消费候选自己写的 `coverage-map.json`。伪造 `expectedId`、
   把 `pred` 从 `hidden` 换成 `visible`、把 `ruleId` 挂到别的场景，指标都看不出来。
3. **基准被悄悄改写**：基准只比 `metricsVersion` + 一个整包哈希，部分样本的结果、
   缺测样本、硬阻断结果都可能被写进基准；Prompt 版本取自**当前仓库**，历史输出被
   盖上今天的版本号。

## 二、变更清单（按任务编号）

### A1 严格一对一匹配（`eval/scripts/normalize.mjs`）

- `matchGold` 改为「唯一认领才算命中」：被 ≥2 条标准规则认领的候选记为错误合并，
  **不构成任何一条的有效命中**，P/R/F1 同时下降；
- 一条标准规则等价到多个候选时，第一个计入命中，其余记「重复生成」；
- 规则、场景、用例三层用同一套算法，指标新增 `mergedScenarios`、`mergedCases`、
  `duplicateRules`、`duplicateScenarios`、`duplicateCases`；
- `ruleCoverage` 改为验证完整链路「标准规则 → 候选规则 → 候选场景包含该规则」，
  不再只看标准规则的预期场景是否存在；
- `capabilityGapAccuracy` 从「场景 OR 规则」改为「场景 AND 规则」双条件，
  错场景或错规则单独命中都不计分。

### A2 映射独立复核（新增 `eval/scripts/verify.mjs`）

评测不调用被测方的 `validateCoverageMap`，独立核对九项：caseId 存在、expectedId 存在、
ruleId 存在、规则属于该场景、规则需求归属与用例一致、check 与 assert.type 相符、
`ui.expect` 的 ref/pred/value 逐字段一致、具名 Oracle 的 verifies 一致、可执行规则有真实绑定。
失败即 `coverage-map-unverified` 硬阻断。九项各有负向测试。

### A3 规则级执行结论（`scripts/workflow/trace.mjs`）

- `SKIP / BLOCKED / NOT_RUN` 一律记 `NOT_RUN`，不再记 FAIL，也不再参与通过率；
- 只有「每条绑定用例都真实 PASS」才 PASS；任一真实 FAIL 即 FAIL；部分通过、部分未执行
  记 NOT_RUN（没跑齐不能签字）；
- `mappingStatus !== mapped` 的规则不能 PASS；
- `ruleVerdicts` 现在显式传入 `mappingStatus`，不再依赖「有没有 caseIds」间接推断；
- 人工接受缺口继续只加 `accepted`，不改 GAP 状态；
- 历史批次：`foldRunResults` 仍返回新对象，`traceability.json` 按 `runs/<runId>/` 落盘，
  新增单测锁定「折叠不回写旧批次」。

### A4 Baseline 管理（`eval/scripts/evaluate.mjs`）

- 两种指纹：`goldDatasetHash`（cases + expected + dataset.json，排除 outputs）、
  `candidateRunHash`（outputs/<runId>/ 全部文件，排除 manifest 自身）；
- 比较前验证：指标口径版本、数据集版本、题面指纹、样本清单；
- `baselineUpdateRefusal()` 四道闸门：署名、无硬阻断、全量样本、元数据完整；
- 基准升级到 schemaVersion 2，写入 `sampleIds`、两种指纹、`promptVersionKey`、`history`；
  每次重建另存 `eval/baselines/history/*.json`；
- 数值指标变成 `null` 时进入 `measurementGaps` 并阻断，不静默跳过。

### A5 运行清单（`eval/datasets/*/outputs/<runId>/run-manifest.json`）

- 模型、Prompt 四元组、来源提交、`candidateRunHash` 全部来自清单，不再从当前仓库推断；
- 缺清单 / runId 错配 / datasetVersion 错配 / 指纹与内容不符，均标注「元数据不完整」
  并阻断基准更新；
- 已为 `recorded-v1` 补齐清单（deepseek / deepseek-flash / 四个 Prompt 版本 / commit `cd1a1d9`）。

### A6 必需文件与指标分母（`eval/scripts/metrics.mjs`）

- 七份必需文件缺任意一份 → `output-file-missing` 硬阻断（含空的 `capability-gaps.json`）；
  `results.json` / `accepted.json` 仍可缺省，按未执行 / 无人接受处理；
- 新增 `aggregateWithCoverage`：每个指标输出「有效样本数 / 总样本数」，报告新增该列；
- 结构分、语义分分开；语义分显式列出参与指标（新增需求覆盖率、规则覆盖率），
  方向相反的指标（场景遗漏率、弱断言比例）单列，不参与平均；
- 不输出单一综合分；若将来引入，必须同时给出公式、参与指标与测量覆盖率。

### A7 测试与 CI

`eval/tests/evaluation.test.mjs` 由 15 条扩到 34 条，`scripts/tests/ai-quality.test.mjs`
37 条。新增覆盖：错误合并不能满分、场景/用例合并、E99 伪造、ruleId 伪造、ref/pred/value
篡改、错场景规则、可执行无绑定、缺文件、分母统计、双指纹、运行清单、Baseline 四道闸门、
SKIP/BLOCKED 不得记 FAIL、未执行不得记 PASS、历史批次不回写。

## 三、实测结果（本地，`2026-12-11`）

```
npm run check:eval      → 34 tests / 34 pass / 0 fail
npm run qa:eval         → exit 0（12/12 样本，元数据完整，无硬阻断、无回归、无测量缺失）
npm run check:quality   → 37 tests / 37 pass / 0 fail
npm run check:types     → tsc 无错误
npm run check:unit      → gate-unit / evidence-unit / flow-unit 全部通过
PW_STATIC=1 npx playwright test --list → 0 tests（仓库当前无 specs/ 目录，见「未完成项」）
```

指标变化（同一份 recorded-v1）：

| 指标 | 旧口径 | 新口径 | 说明 |
|---|---|---|---|
| 规则 P / R / F1 | 95.8% / 95.8% / 94.4% | 87.5% / 87.5% / 86.1% | S02 的合并样本不再被算作命中 |
| 语义分 | 91.3% | 85.9% | 口径变化（含需求/规则覆盖率），不可与旧值直接比较 |
| 追溯完整率 | 70.8% | 62.5% | 合并导致规则未匹配，链路断在第一步 |

Baseline 已按新口径重建（`--approved-by 淮生`），旧口径基准压入 `history[0]`。

## 四、未完成 / 需要人工确认

1. **GitHub Actions 运行记录**：本仓库当前 `docs/requirements/index.json` 与 `specs/` 均不在
   HEAD（`4d0ffd0` 清理了派生件），`npm run qa:check` 在 catalog 步骤、
   `playwright test --list` 在收集阶段即失败。这与 PR 4A 改动无关，但会挡住
   「一次完整成功的 CI」。需要先恢复需求派生件与用例 spec，再触发一次运行。
2. **CI 未跑真实模型**：符合约束（不把真实 Vision / LLM 调用放进每次 Push），
   真实模型评测仍由人工触发。
