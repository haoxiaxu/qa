# PR 3A：规则级追溯、人工审核与执行结论 — 交付说明

> 依据：《KEC QA 第三阶段》第二节「实施前置任务：PR 3A」。
> 本文记录**实际代码改动**（先读 PR 2A 源码再动手），不是计划稿。

## 一、修改文件清单

### 新增

| 文件 | 作用 |
|---|---|
| `scripts/workflow/prompt-versions.mjs` | 四阶段 Prompt 版本台账（scope / rules / planner / generator），`promptVersionOf`、`promptVersionRecord`、`promptVersionKey` |

### 修改

| 文件 | 改动要点 |
|---|---|
| `scripts/workflow/trace.mjs` | 检查映射支持 `{check, ruleId}`；`buildCoverageMap` 落 `ruleId`；`validateCoverageMap` 校验「多规则场景必须逐条声明归属」「可执行规则必须有绑定预期」；`ruleTraceRows` 按归属挂预期并输出 `mappingStatus`/`imageDependent`；`ruleVerdict` 增加 `NOT_RUN`；新增 `ruleVerdicts` |
| `scripts/workflow/model.mjs` | 新增 `inspectRuleTrace`；`inspectReview` 读取 `ruleTrace` 并返回 `ruleReview`；`inspectExclusions` 增加重复 blockId、原文/原因篡改校验；`validateCases` 拒绝多规则场景未声明 `ruleId` 的用例；检查映射兼容对象写法 |
| `scripts/workflow/rules.mjs` | `imageDependencyOf` 支持规则显式 `imageDependent` 声明并识别「声明 false 绕过图片证据」；`normalizeRuleBatch` 落 `imageEvidence.declared`；`validateRules` 校验已落盘依赖标记与图片证据一致 |
| `scripts/workflow/engine.mjs` | 生成提示词要求多规则场景逐条绑定 `ruleId`；规则提示词要求显式 `imageDependent`；`validateCoverageMap` 传入 coverage；审批读取 `rule-trace.json` 并写入 `approval-r*.json` 的 `ruleReview`；每批次写 `runs/<runId>/traceability.json` 的规则结论；`report.md`/`summary.json` 增加规则级结论与审核决定；`immutableHashes` 纳入 `rule-trace.json`、`image-evidence.json`；Prompt 版本改为分阶段 |
| `scripts/workflow/artifacts.py` | 「规则验证对照」新增「映射状态 / 依赖图片 / 图片解析」三列，签署下拉列右移到 Q |
| `scripts/tests/workbook-fixture.py` | 新增 `sign-rules` 动作（按规则编号签署） |
| `scripts/tests/ai-quality.test.mjs` | 新增 12 条：精确映射、规则签署、图片声明、排除项篡改/重复、规则级结论、Prompt 版本 |
| `scripts/tests/workflow.test.mjs` | 新增 2 条端到端：规则未签署/不通过阻止批准；签署后结论落进报告、summary、批次追溯 |

## 二、逐项修复前后对比

### A. 规则与预期结果建立精确映射

**修复前**：`ruleTraceRows` 遍历场景的所有规则，把用例的**全部** expected 挂给**每条**规则。一个场景两条规则时，E1（弹窗关闭）和 E2（停留详情）同时出现在两条规则的「对应预期 ID」里——表上看每条规则都有预期，实际没有任何断言证明 E2 验的是第二条规则。

**修复后**：

1. 生成阶段要求 `checks` 支持对象写法 `{check:"ui.expect", ruleId:"RULE-0001-02"}`；场景只有一条规则时仍允许字符串（唯一归属，不会串）；
2. `validateCases` 在多规则场景里直接拒绝未声明 `ruleId` 的预期；
3. `buildCoverageMap` 把 `ruleId` 落进 `coverage-map.json`；
4. `validateCoverageMap` 增加两条硬校验：预期声明的规则必须属于本场景；可执行规则必须至少有一条绑定预期；
5. `ruleTraceRows` 只把预期挂给声明它的规则，并输出 `mappingStatus`（mapped/unmapped）与 `unboundExpectedIds`；
6. `rule-trace.json`、`image-evidence.json` 纳入 `immutableHashes`，改映射即审批失效。

### B. 规则级人工审核

**修复前**：`inspectReview` 只看用例表与需求覆盖，`review.ruleTrace` 被 `artifacts.py` 读出来但没人用；规则表留空也能批准。

**修复后**：`inspectRuleTrace` 逐条校验「通过 / 不通过 / 接受缺口」：

| 结论 | 约束 |
|---|---|
| 通过 | 必须有绑定预期（`mappingStatus=mapped` 且 `expectedIds` 非空），否则拒绝 |
| 接受缺口 | 只对非可执行规则成立；必须写原因；只加 `accepted`，`coverageStatus` 不变 |
| 不通过 | 直接阻止批准，理由进错误信息 |
| 空/其他 | 阻止批准 |

结论写入 `approval-r<revision>.json` 的 `ruleReview`（含每条规则的覆盖状态、映射状态、预期 ID 快照），`report.md` 的「规则审核决定」保留决定与理由。

### C. 规则级执行结果接入正式工作流

`ruleVerdict` 增加 `NOT_RUN`：一条用例都没跑过（或全是 NOT_RUN）不再被算成 FAIL，但**同样不是 PASS**。`ruleVerdicts` 把覆盖状态 + 绑定用例 + 折叠后的执行结果合成每条规则的结论。

- `runs/<runId>/traceability.json`：每个批次（含复测批次）写 `rules[]` 与 `ruleSummary`，只追加不覆盖；
- `report.md`：新增「规则级结论」表（规则 / 覆盖状态 / 映射 / 用例 / 结论 / 说明），人工接受缺口标注「（人工接受缺口）」但结论仍是 GAP；
- `summary.json`：新增 `rules.summary`、`rules.rows`、`ruleReview`；
- 结论口径：PASS / FAIL / GAP / 待确认 / NOT_RUN；SKIP、BLOCKED 记 FAIL；人工接受不改 GAP。

### D. 图片证据与排除项

**图片**：

- 规则输出新增 `imageDependent`（布尔，模型显式声明）；判定改为「声明 ∪ 块证据 ∪ 关键词」，关键词只作下限；
- 声明 `false` 但原文提到图示且该块没有内嵌图片 → 拒绝（不能靠声明绕过图片证据）；
- 依赖图片且未解析时 `confirmed` 直接拒绝，`toConfirm` 必须写 `reason`；
- `imageEvidence` 记录 `dependent` 与 `declared`；`validateRules` 发现已落盘标记与证据不一致即拒绝（防止事后改 `rules.json`）。

**排除项**：

- 重复 `原文块编号` → 拒绝（旧实现后一行静默覆盖前一行）；
- 「原文内容」「排除原因」与 `index.json` 不一致 → 拒绝（换一段话再签字）；
- 仍保留原有三态：确认排除 / 纳入需求（要求重新划分范围）/ 未确认（阻止执行）。

### E. Prompt 版本

`prompt-versions.mjs` 把版本拆成四段，生成缓存只按 `generator` 失效；批次输入写入完整四元组，评测记录可直接引用。

## 三、验收结果（本机实测）

| 命令 | 结果 |
|---|---|
| `npm run check:agents` | 6/6 通过 |
| `npm run check:workflow` | 15/15 通过（含新增 2 条规则签署端到端） |
| `npm run check:case-contract` | 27/27 通过 |
| `npm run check:types` | 通过（无输出即无错误） |
| `node --test scripts/tests/ai-quality.test.mjs` | 35/35 通过 |
| `PW_STATIC=1 npx playwright test --list` | 0 tests（仓库当前无 `specs/`，见下） |
| `npm run qa:check` | **阻塞在第 1 步 catalog**：缺 `docs/requirements/index.json` |

### 关于 `qa:check` 的阻塞（预先存在，非本 PR 引入）

`git log --diff-filter=D -- docs/requirements` 显示 `4d0ffd0`（PR 2A 之前的「切换到 1.8 三页面用例口径」）删除了：

- `docs/requirements/1.7.txt`、`1.8.txt`、`1.8.1.txt`、`index.json`
- `specs/` 整目录
- 旧命名的 `docs/测试用例表-1.8.1-*.xlsx`

因此 catalog / ledger / coverage / traceability / data-coupling 这几步在当前分支上结构性缺输入，与本次改动无关。已单独运行其余全部静态步骤：

| 步骤 | 结果 |
|---|---|
| gate-unit / evidence-unit / flow-unit | 通过 |
| oracle / oracle-selftest / layers | 通过 |
| assertion / assertion-scope | 通过（0 条已实现用例） |
| agents / case-contract / typecheck | 通过 |

要恢复完整 `qa:check`，需要先把需求源文件与用例表按当前口径重新生成（`npm run req:index` + `npm run table:build`）并补回 `specs/`；这属于独立任务，不在 PR 3A 范围内，也不应在本 PR 里用占位文件「凑绿」。

## 四、兼容性

`qa:start / qa:continue / qa:revise` 的三段链路未改签名；历史任务（无 `rules.json` / `rule-trace.json`）走 `ruleOutcome` 返回 `null` 的分支，报告与 summary 保持旧结构。`check:workflow` 的 13 条旧用例全部通过即为兼容性证明。
