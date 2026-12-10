# PR 5A：需求版本差异与影响分析

## 目的

把「需求文档改了一版」从人工比对变成可复核的工程产物：

- 每次被认可的基线冻结成不可覆盖的需求版本；
- 版本之间自动给出变化类型、业务结论与依据；
- 变化沿真实追溯关系落到规则、场景、用例、断言与页面能力；
- 变化结论必须人工逐条签署，签署前不允许进入回归计划。

本 PR 不执行测试、不修改用例、不调用模型做最终判断。

## 1. 需求版本快照（A1）

产物目录（默认 `docs/requirement-governance/versions/<versionId>/`）：

```
manifest.json     版本元数据、三种哈希、文件清单
document.json     原文块（含图片绑定与解析状态）
index.json        需求与范围排除
rules.json        业务规则
evidence.json     多模态证据
```

为什么不用 `reports/`：本仓库 `/reports/` 被 `.gitignore` 忽略，放进去等于版本历史不入库，
与「历史版本不能被覆盖或静默删除」冲突。目录可用 `QA_GOVERNANCE_ROOT` 覆盖。

三种哈希分开：

| 字段 | 覆盖内容 | 用途 |
| --- | --- | --- |
| `sourceDocumentHash` | 源文件字节 | 识别「同一份文件重复导入」 |
| `contentHash` | 章节 + 格式归一后的正文，忽略编号与块号 | 内容级比较；编号变化不改它 |
| `files{}` | 每个产物文件的 JSON 哈希 | 发现版本目录被手改 |

约束实现：

- 同内容重复 `change:snapshot` 返回 `created:false`，不新增版本；
- 同版本号但内容不同直接拒绝，必须用 `--label rev2` 建新快照；
- `change:verify` 重算全部文件哈希与内容哈希，任一不一致即报错；
- 历史版本只读；新版本删除需求不影响旧快照中的原文。

## 2. 差异引擎（A2）

`detectChanges()` 的判定顺序：

1. 同编号配对；
2. 编号不同但内容哈希一致 → `RENAMED`（业务变化 `no`）；
3. 同章节内字符相似度 ≥ 0.55 → 改写候选；
4. 未匹配 → `ADDED` / `DELETED`；
5. 覆盖关系成立 → `MERGED` / `SPLIT`（派生类型，合并两侧编号与原文）。

文本判定只使用可复现规则：

- 格式归一后一致 → `UNCHANGED`，`formatOnly:true`，业务变化 `no`；
- 否定/禁止、条件、数量阈值、强制/允许、状态词发生变化 → 业务变化 `yes`，置信度 0.9，依据写明删了什么、加了什么；
- 数值变化、引号字段变化同样按实质变化处理；
- 其他改写 → 业务变化 `unknown`，`requiresHumanReview:true`；
- 语义辅助只能把 `unknown` 抬成 `yes`，**不能降成 `no`**，且仍要求人工确认。

顺序变化按「两版都匹配上的需求」排名，删除中间一条不会把后面所有需求误报成 `REORDERED`。

证据变化按 `blockId + relationId/sourceFile` 匹配，证据编号后移不算变化；正文没变但证据变，
会把该需求标成 `EVIDENCE_CHANGED`，并保留变化前后的证据编号与内容哈希。

输出 `change-manifest.json`，包含 `changes[]`、`evidenceChanges[]`、`summary`、`policy`。
`policy` 明确写出：模型不能降级、unknown 不当成无影响、格式差异不算业务变化。

## 3. 影响关系图（A3）

节点：`documentBlock / requirement / rule / scenario / testCase / expected / assertion /
oracle / action / ref / pageObject / evidence`。

每条边都带 `source: { file, field, id }`，没有来源的边不允许存在。主要关系：

| 边 | 来源 |
| --- | --- |
| block → requirement | `index.json` 的 `blockId` / `context[].blockId` |
| requirement → rule | `rules.json` 的 `requirementId` |
| rule → scenario | `plan.json` 的 `scenarios[].rules` |
| scenario → case | `coverage-map.json` 的 `cases[].scenarioId`（旧任务退回 `plan.caseIds`） |
| case → expected → assertion | 用例模型 `expected[].id` / `assert.type` |
| assertion → oracle | `config/oracles.mjs` |
| case → action / ref → pageObject | 动作/元素清单 |
| rule → evidence | `rules[].evidenceRefs`；`imageDependent` 且无引用时按块补边并标 `inferred` |

能力：

- `traceForward` / `traceBackward`：正向追溯与反向影响分析；
- 一对多（公共页面对象被多条用例引用）、多对一（多条规则落同一场景）都能遍历；
- 编号变化建立 `renamedTo` 边，旧编号用例仍能回到新需求；
- 断裂关系写入 `broken[]`（未知引用、未知动作、断链规则/场景、缺证据等），并按严重程度报告；
- 图中存在任意断裂时，所有影响结论 `complete=false`，回归范围不得据此缩小。

## 4. 变更影响审核表（A4）

`change:diff` 生成 `changes/<changeId>/`：

- `change-manifest.json`
- `impact-graph.json`
- `需求变更影响分析.xlsx`
- `change-report.md`

工作表列：旧/新需求编号、旧/新需求内容、变化类型、受影响规则/场景/用例/断言/页面能力、
影响原因、风险等级、人工审核结论、审核意见，并附变更编号、业务语义变化、置信度、判定依据。
另有「变更证据对照」「断裂关系」「说明」三页。

审核结论只有三种：`确认变化`、`不构成业务变化`、`待进一步确认`。

`signChangeReview` 的硬约束：

- 每条需审核的变化都必须有结论；空结论不能批准；
- `不构成业务变化` 必须写理由，不能用空理由放行；
- `待进一步确认` 必须有待确认事项，且不算完成；
- 审核表中的原文或变化类型与 manifest 不一致（被改写）时，签字无效。

## 5. 指标（A5）

| 指标 | 公式 | 缺测处理 |
| --- | --- | --- |
| `requirementChangeDetectionRate` | 检出变化数 / 人工标注真实变化数 | 无 `groundTruth` 返回 null |
| `falseChangeRate` | 被判「不构成业务变化」的实质变化数 / 已审核变化数 | 无审核结论返回 null |
| `missedChangeRate` | 未检出变化数 / 人工标注变化数 | 无 `groundTruth` 返回 null |
| `impactTraceCompleteness` | 能连到规则→场景→用例→断言的实质变化数 / 实质变化数 | 无影响图返回 null |
| `affectedRulePrecision` | 人工确认的受影响规则数 / 系统给出的受影响规则数 | 无审核结论返回 null |
| `affectedCaseRecall` | 系统选中且被确认受影响的用例数 / 人工确认受影响用例数 | 无人工确认集返回 null |
| `unlinkedChangeCount` | 既无受影响规则、又不属于无变化的变化条数 | 计数型，无分母 |

全部指标由 manifest、影响图与审核结论计算，不允许模型直接给分。

## 6. 命令

```bash
npm run change:snapshot -- --task <任务号> [--version 1.8.1] [--label rev2]
npm run change:verify   -- --version 1.8.1
npm run change:diff     -- --from 1.8.1 --to 1.9.0 [--task <1.9.0 任务号>]
npm run change:impact   -- --change CHG-1.8.1-1.9.0
npm run change:review   -- --change CHG-1.8.1-1.9.0
npm run change:metrics  -- --change CHG-1.8.1-1.9.0 [--ground-truth truth.json]
npm run change:list
```

`--task` 只用于提供新版本的用例/场景/覆盖映射；不传也能出图，但不会有「受影响用例」，
报告会把这些行计入 `unlinkedRows`，不会假装影响已算完。

## 7. 验收对照

| 验收项 | 测试 |
| --- | --- |
| 新增需求 | `change-analysis.test.mjs` A2：`ADDED` |
| 删除需求 | A1 历史保留 + A2：`DELETED` |
| 修改业务条件 | A2：新增「不再」→ 实质变化 |
| 修改预期结果 | A2：2 秒 → 5 秒 |
| 仅修改格式 | A2：`formatOnly:true`、业务 `no` |
| 移动章节 | A2：`MOVED` |
| 编号变化内容不变 | A2：`RENAMED`，A3：旧编号用例仍被找到 |
| 图片证据变化 | A2/A3：`EVIDENCE_CHANGED` → 依赖规则 |
| 合并 / 拆分 | A2：`MERGED` / `SPLIT`，两侧编号齐全 |
| 历史可追溯 | A1：`verifyVersion` + 旧快照只读 |

## 8. 已知边界

- 语义判定只做到「确定证据优先 + 不确定必须人工」；不声称理解业务。
- 快照的 `rules.json` / `evidence.json` 为空时（人工设计稿任务）允许建立版本，但
  `manifest.complete` 只代表需求索引完整，不代表规则/证据已冻结。
- 影响图的用例侧依赖 `coverage-map.json`；旧任务的来源会显式标成 `plan.json` 并降低完整性判定。
- 本 PR 不自动触发：新版本任务产生 `index/rules/evidence` 后需要显式执行 `change:snapshot` 与
  `change:diff`，避免生成阶段反复写治理历史。
