# PR 4B：多模态需求理解与证据提取

> 范围：`scripts/workflow/evidence/`（新增）、`rules.mjs` / `engine.mjs` / `trace.mjs` /
> `model.mjs` / `artifacts.py`、Golden Dataset 扩到 20 个样本、指标扩到 48 项。
> 不改正式入口 `qa:start / qa:continue / qa:revise`，不改 Playwright 执行架构，不动产品源码。

## 一、解决的问题

上一版的「视觉理解」只有一行 `imageAnalyzed = true`：图片有没有被真正读过没人能证明，
依赖图片的规则照样可以 confirmed。本阶段把这条链路做成可复核的证据链：

```
文档块 → 图片/表格/PDF 页 → EVIDENCE-xxx（OCR + 视觉描述 + 元素 + 关系 + 置信度）
        → 规则 evidenceRefs（哪张图、图里哪一点） → 审批哈希 → 审核工作簿签署
```

## 二、变更清单（按任务编号）

### B1 统一证据提取层（`scripts/workflow/evidence/`）

| 文件 | 职责 |
|---|---|
| `extractor.mjs` | 编排三类来源、分配 `EVIDENCE-001…`、绑定原文块与多图关联、写 `evidence.json` |
| `image-extractor.mjs` | 视觉能力探测 + 有界重试 + 空内容判定；不支持图片输入时**不发起调用** |
| `table-extractor.mjs` | Word/Excel 表格直接读单元格（列名+值），置信度 1，不交给 OCR 猜列 |
| `pdf-extractor.mjs` | PDF 页取证，页码与截图哈希参与定位；缺页码即 unresolved |
| `evidence-validator.mjs` | 防凭空补全、引用校验、证据内容指纹 |

### B2 evidence.json 数据结构

字段：`evidenceId / blockId / type / relationId / sourceFile / sourceHash / page /
ocrText / visualDescription / elements / relationships / confidence / provider / model /
promptVersion / status / reason`。OCR 与视觉描述分开保存；`unresolved` 必须写原因且**不带内容**；
元素文字必须能在 OCR/视觉描述中找到出处，否则判「模型补全」。

### B3 真实 OCR / Vision 接入

- `detectImageCapability()`：已登记视觉模型（gpt-4o / qwen-vl / glm-4v / claude-3+ …）才返回 supported；
  `deepseek-flash` 等纯文本模型明确返回不支持并给出原因，未知模型按不支持处理；
- `analyzeImage()`：能力不足直接返回 unresolved 且不调用；空返回不算成功；重试默认 2 次封顶；
- 记录态解析结果（`image-analyses.json` / `evidence.json`）优先，CI 与离线复现不碰网络；
- 低置信度（<0.6）保留 `lowConfidence` 标记，进入人工确认与指标统计。

### B4 证据与规则关联

- 规则新增 `evidenceRefs: [{ evidenceId, type, claim }]`；
- `normalizeRuleBatch` 在有证据文档时要求「依赖图片的规则必须写 evidenceRefs」，
  并校验证据存在、证据块与规则出处一致、未解析证据不得支撑 confirmed；
- **收紧 `imageDependencyOf`**：块里有图但未解析时一律按依赖处理。旧实现「没有『如图』关键词
  就等于不依赖」，是图片规则被误确认的主要入口；声明 false 会返回 contradiction 并被拒绝；
- `ruleTraceRows` 输出 `evidenceIds / evidenceTypes / evidenceClaim / evidenceConfidence /
  unresolvedEvidence`；`ruleVerdict` 遇到未解析证据一律「待确认」，不能 PASS。

### B5 审批哈希闭环

- `immutableHashes` 纳入 `evidence.json`；原始图片 `sourceHash` 参与证据完整性校验；
- 证据内容变化 → 哈希变化 → `verifyFileHash` 让已批准的表单失效；
- 重新解析会产生新的 evidence 内容（新哈希），不会悄悄覆盖已批准的历史依据。

### B6 Golden Dataset 扩展

- 12 → 20 个样本，新增 M01~M08，覆盖：图片字段说明、弹窗结构、表格规则、流程图分支、
  多图组合、图文冲突、图片缺失、低清晰度 + OCR 遗漏、视觉无法确认；
- 每个样本都有 `expected-evidence.json`（人工证据标准答案）与候选 `evidence.json`；
- **草案标注**：`dataset.json` 的 `pendingHumanReview` 列出这 8 个样本。评测报告会打印
  「标准答案待复核」，`--update-baseline` 在未复核且未显式确认时**直接拒绝**。

### B7 多模态指标（F 组，9 项）

图片证据解析覆盖率、图片依赖识别准确率、OCR 文字准确率、视觉事实来源准确率、
无来源视觉结论数、图片解析失败识别率、证据引用完整率、图片与规则关联准确率、
低置信度错误确认数。每项都写明公式与分母，缺测返回 `null`；OCR 用归一化编辑距离，
不做整段相等。新增两条硬阻断：`low-confidence-confirmed`、`unsourced-visual-claim`。

### B8 审核工作簿升级（`artifacts.py`）

新增「多模态证据对照」页：原文块编号、图片编号、证据编号、证据类型、OCR 内容、视觉描述、
对应业务规则、解析状态、置信度、人工审核结论、审核意见。签署结论限定
`通过 / 不通过 / 待补充证据`；`inspectEvidence()` 在批准阶段强制校验——
留空、不通过、待补充证据都会阻止批准，**未确认的视觉证据不能作为正式验收依据**。

指标台账：34 → 48 项（A1 新增 5 项合并/重复指标 + B7 新增 9 项多模态指标）。

## 三、实测结果（本地，`2026-12-11`）

```
npm run check:multimodal → 19 tests / 19 pass / 0 fail
npm run check:eval       → 39 tests / 39 pass / 0 fail
npm run check:quality    → 37 tests / 37 pass / 0 fail
npm run qa:eval          → exit 0（20/20 样本，元数据完整，无硬阻断、无回归）
npm run check:types      → tsc 无错误
```

多模态指标（recorded-v1，20 样本宏平均）：

| 指标 | 值 | 有效样本 |
|---|---|---|
| 图片证据解析覆盖率 | 83.3% | 6/20 |
| 图片依赖识别准确率 | 100.0% | 9/20 |
| OCR 文字准确率 | 84.3% | 7/20 |
| 视觉事实来源准确率 | 100.0% | 7/20 |
| 无来源视觉结论数 | 0 | 20/20 |
| 图片解析失败识别率 | 100.0% | 1/20 |
| 证据引用完整率 | 87.5% | 8/20 |
| 图片与规则关联准确率 | 100.0% | 8/20 |
| 低置信度错误确认数 | 0 | 20/20 |

`证据引用完整率 87.5%` 的缺口来自 S03（旧样本只有 imageDependent、没有 evidenceRefs），
说明这条指标确实在抓东西，而不是恒等于 100%。

## 四、需要人工确认

1. **M01~M08 的标准答案是草案**：由文档原文与图片内容逐条推出，候选输出是记录态替身。
   Baseline 已用 `--acknowledge-pending-gold` 记录「已知情」，但**不代表已复核**。
   请逐条核对 `expected/*` 与 `expected-evidence.json`，确认后从 `pendingHumanReview` 移除。
2. **真实视觉模型未在 CI 调用**（符合约束）。要跑真实解析：配置视觉模型与
   `QA_AI_*` 后，把解析结果落成 `image-analyses.json` / `evidence.json` 再进评测。
3. **GitHub Actions**：本仓库 HEAD 缺 `docs/requirements/index.json` 与 `specs/`，
   `qa:check` 与 `playwright test --list` 仍会在收集阶段失败（与 PR 4A/4B 无关）。
