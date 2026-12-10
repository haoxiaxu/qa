# PR 2A：AI 输出可信度与追溯闭环 — 交付说明

> 依据：《KEC QA 第二阶段 PR 2A》任务书（A~G 与测试要求）。
> 本文记录**实际代码改动**（先读源码后动手），不是计划稿。

## 一、修改文件清单

### 新增

| 文件 | 作用 |
|---|---|
| `scripts/workflow/trace.mjs` | 追溯链纯函数：`buildCoverageMap`、`validateCoverageMap`、`validateRuleScenarios`、`ruleTraceRows`、`ruleVerdict`、`traceSummary`、`validateCapabilityOwnership`、`checkMatchesAssert` |
| `config/oracle-checks.mjs` | 具名断言解释器的**子检查能力注册表**与 `checkBelongsToOracle` |
| `scripts/tests/ai-quality.test.mjs` | 新增质量测试 23 条（任务书 16 项全覆盖 + 4 条装配/补充） |
| `scripts/tests/case-table-fixture.py` | 旧表工具链的独立 XLSX 夹具（只造结构，不含业务用例） |

### 修改

| 文件 | 改动要点 |
|---|---|
| `scripts/workflow/rules.mjs` | 新增 `normalizeRuleBatch`（严格批次校验）、`imageEvidenceOf`、`imageDependencyOf`、`RULE_BASES/RULE_STATUSES`；`validateRules` 复用同一份单条校验 |
| `scripts/workflow/model.mjs` | `validatePlan` 校验场景 ID 唯一 + `ruleGaps`；`validateCases` 接入 `coverage-map`；新增 `inspectExclusions`；`inspectReview` 在批准时校验排除签署 |
| `scripts/workflow/engine.mjs` | 规则批次去掉默认值；保存原始输出；图片证据落盘；`catalogFor` 不回退；能力缺口直接产出；coverage-map 先于最终校验；`immutableHashes` 扩展；批次追溯快照 |
| `scripts/workflow/coverage.mjs` | 缺场景原因优先取 `plan.ruleGaps` 的登记 |
| `scripts/workflow/artifacts.py` | document 写图片解析状态；workbook 新增 3 张表；`review()` 读取新表 |
| `scripts/workflow/cli.mjs` | `qa:task` 输出 `pendingExclusions` / `exclusionsConfirmed` |
| `scripts/lib/python.mjs` | 子进程临时目录改到系统临时目录（或 `QA_PY_TEMP`），避免宿主拦截工作区删除导致「回写成功但退出码 1」 |
| `scripts/tests/workflow.test.mjs` | 场景补 `id`；批准前签署排除项（新增 `confirmExclusions` 助手） |
| `scripts/tests/table-roundtrip.test.mjs` | 不再整组 skip，改用自建夹具，6 条断言全部执行 |
| `scripts/tests/workbook-fixture.py` | 新增 `confirm-exclusions` 动作 |
| `scripts/qa-check.mjs` | 静态链新增 `agents`、`ai-quality` 两步 |
| `package.json` | 新增 `check:quality` |
| `.github/workflows/qa-static.yml` | 显式执行新增质量测试，清空 `QA_AI_*` 防误连真实网关 |
| `README.md` | 说明三张新对照表与「排除项必须签署」的审核动作 |

## 二、逐项修复前后对比

### 任务 A：规则默认确认

**修复前**（`engine.mjs` rulesBatch）：

```js
const basis = rule.basis === 'inference' ? 'inference' : 'requirement'
status: ['confirmed','toConfirm','risk'].includes(rule.status)
  ? rule.status : (basis === 'inference' ? 'toConfirm' : 'confirmed')
```

模型漏写 `basis`/`status`，会被补成 `requirement + confirmed`，直接进入验收。

**修复后**：`normalizeRuleBatch` 要求两者显式且取值合法，否则整批拒绝并附带逐条问题；`inference + confirmed` 同样拒绝；`sourceQuote` 必须能在原文块中找到；每条需求至少一条规则；原始响应写 `rules-raw/rules-<批>-a<次>.txt`，校验错误写同名 `.errors.json`。

### 任务 B：图片证据

**修复前**：`document.json` 只记关系 ID 与文件名；规则校验只在 `unresolvedImageRef && 无 imageRefs` 时禁止 confirmed——图片导出成功就被当成「已理解」。

**修复后**：`artifacts.py` 为每张图写 `analyzed: false / analysisMethod: none`，块上写 `imageAnalyzed: false`；规则依赖图片且未解析时强制 `toConfirm` 并要求写明原因；`image-evidence.json` + 审核表「图片证据」页展示关系 ID、文件名、解析状态、关联规则。

### 任务 C：范围排除

**修复前**：`workbook-data.json` 没有 `exclusions`，审核表没有排除页，排除项无人签署也能执行。

**修复后**：`exclusions` 传入工作簿，新增「范围排除对照」；`inspectReview` 在**批准**时逐条校验：缺行 → 拒绝；留空/待确认 → 阻止执行；「纳入需求」→ 明确要求重新划分范围；修改预期触发的 recompile 不受此约束（不会把重编译卡死）。

### 任务 D：规则到断言

**修复前**：`coverage-map.json` 在最终校验**之后**由 `fingerprint → scenarioId` 补写，内容是 `{scenarioId, checks:{E1:'ui.expect'}}`；校验只看 `assert.type` 是否等于 `ui.expect`。

**修复后**：
1. 先跑结构校验拿到编号 → 生成 `coverage-map.json`（含 `assertType`、每个预期的 `check/ref/pred/value/verifies`）→ 跑 `validateCoverageMap` → 再跑一次带 `maps` 的最终校验；
2. 校验点：无场景来源的用例、未知场景、场景外需求、缺失/多余的预期 ID、`ui.expect` 的 ref/pred/value 与真实 check 不一致、具名 Oracle 的 `verifies` 不一致、子检查未注册、场景「有用例又有缺口 / 都没有 / 一个场景多条用例」、规则没有场景且未登记 `ruleGaps`；
3. `coverage-map.json` 纳入审批哈希，事后修改即失效。

### 任务 E：规则验证对照

新增工作表「规则验证对照」，15 列按任务书顺序；数据由 `rules.json + plan.json + coverage-plan.json + coverage-map.json + capability-gaps.json + models.json` 按 `scenarioId`/`fingerprint` 关系生成（`ruleTraceRows`），不再用需求编号一拉全关联。缺口行在「能力缺口原因」列显式给出，`ruleVerdict` 保证缺口永远不会被判 PASS。

### 任务 F：能力目录回退

**修复前**：`return filtered.refs.length && filtered.actions.length ? filtered : catalog`——本批没有可用能力时，模型拿到整份跨模块目录。

**修复后**：返回空能力集并标记 `requiredCapability`（`page:xxx`），该批**不调模型**，所有场景直接落 `missingCapability` 缺口；`batch-<n>.catalog.json` 记录允许的 pages/refs/actions；生成后用 `validateCapabilityOwnership` 卡 Action/Ref/Page 归属。

### 任务 G：审批哈希与历史

`immutableHashes` 从 4 个文件扩到 7 个（新增 `coverage-plan.json`、`coverage-map.json`、`capability-gaps.json`）；每次执行在 `runs/<runId>/traceability.json` 留一份当时的映射与排除/缺口快照，后续改规则不会改写历史批次的追溯关系（`runs[]` 只追加）。

## 三、新增数据结构

```jsonc
// rules.json（每条规则新增 imageEvidence）
{ "id":"RULE-0001-01", "requirementId":"REQ-180-0001-01", "sourceBlock":"B0001",
  "sourceQuote":"点击“我要应用”后弹出意向确认", "condition":"点击我要应用", "expected":"弹窗关闭",
  "basis":"requirement", "status":"confirmed", "reason":"",
  "imageEvidence":{ "blockId":"B0001", "hasImage":true, "analyzed":false, "unresolved":false,
                    "dependent":false, "refs":[{"relationId":"rId1","name":"image1.png","exported":true,"analyzed":false}] } }

// image-evidence.json
{ "schemaVersion":1, "items":[{ "blockId":"B0001", "hasImage":true, "analyzed":false, "unresolved":false,
    "refs":[...], "ruleIds":["RULE-0001-01"], "note":"图片仅导出文件，未做 OCR/视觉解析；依赖它的规则不能标 confirmed" }] }

// plan.json（新增 ruleGaps）
{ "schemaVersion":1, "scenarios":[...], "ruleGaps":[{ "ruleId":"RULE-0001-03", "reason":"依赖邮件通道，缺环境" }], "discrepancies":[] }

// coverage-map.json（结构升级：记录每个预期的真实检查）
{ "schemaVersion":1, "cases":{ "MARKET-001":{
    "scenarioId":"SCENE-001", "assertType":"ui.expect",
    "expected":{ "E1":{"check":"ui.expect","ref":"dialog.root","pred":"hidden"},
                 "E2":{"check":"ui.expect","ref":"@page","pred":"urlContains","value":"/achievementfair/detail/"} } } } }

// workbook-data.json（新增三个字段）
{ "exclusions":[{ "blockId":"B0000", "text":"3.2 成果集市", "reason":"章节标题…" }],
  "ruleTrace":[{ "ruleId":"RULE-0001-01", "requirementId":"…", "blockId":"B0001", "sourceQuote":"…",
                 "condition":"…", "expected":"…", "basis":"requirement", "ruleStatus":"confirmed",
                 "scenarioIds":"SCENE-001", "caseIds":"MARKET-001", "expectedIds":"MARKET-001/E1",
                 "checks":"ui.expect", "gapReason":"" }],
  "imageEvidence":[{ "blockId":"B0001", "relationId":"rId1", "name":"image1.png", "analyzed":false, "ruleIds":["RULE-0001-01"], "note":"…" }] }

// runs/<runId>/traceability.json（历史批次快照，只追加）
{ "at":"…", "runId":"…", "approvalRevision":1, "cases":{...}, "exclusions":[...], "gaps":[...] }
```

另外：`rules-raw/`（原始模型输出与校验错误）、`rule-trace.json`（对照表数据源）、`generate/batch-<n>.catalog.json`（本批能力白名单）。

## 四、需求到断言的追溯示例

```
document.json  B0001「点击“我要应用”后弹出意向确认，点取消后停留详情页」
  → index.json  REQ-180-0001-01（blockId=B0001，module=成果集市）
  → rules.json  RULE-0001-01（sourceQuote 逐字来自 B0001，basis=requirement，status=confirmed）
  → plan.json   SCENE-001（reqs=[REQ-180-0001-01]，rules=[RULE-0001-01]，checks=[{ruleId, check:"ui.expect", status:"可执行"}]）
  → review.xlsx MARKET-001（fingerprint=REQ-180-0001-01|positive|cancelIntent）
  → models.json expected=[E1「弹窗关闭」check={ref:dialog.root,pred:hidden}，E2「停留详情」check={@page,urlContains,/detail/}]
  → coverage-map.json MARKET-001 → SCENE-001，E1→ui.expect(dialog.root/hidden)，E2→ui.expect(@page/urlContains/…)
  → assert.ui.expect（setup 由 steps[].action 编译，checks 由 expected[].check 编译）
  → results.json MARKET-001=PASS（ruleVerdict 才判 PASS）
```

`review.xlsx / 规则验证对照` 同一行即可看到：规则编号、需求编号、原文块、原文引用、条件、预期、依据、状态、关联场景、关联用例、预期 ID、实际断言标识、缺口原因。

## 五、新增测试与结果

`npm run check:quality`（`node --test scripts/tests/ai-quality.test.mjs`）——**23 通过 / 0 失败**：

| # | 用例 | 对应任务书条目 |
|---|---|---|
| 1 | 缺 basis 整批拒绝 | 1 |
| 2 | 缺 status 整批拒绝 | 2 |
| 3 | inference + confirmed 拒绝 | 3 |
| 4 | sourceQuote 不在原文拒绝 | 4 |
| 5 | 每条需求至少一条规则 | （任务 A-6） |
| 6 | 图片未解析不能 confirmed（并验证 toConfirm 可入库） | 5 |
| 7 | 仅导出文件不算已理解（validateRules） | 5 |
| 8 | 排除项遗漏拒绝 | 6 |
| 9 | 排除未确认阻止执行 / 纳入需求要求重新划分 | 7 |
| 10 | 批准时未签署排除项被 inspectReview 阻止 | 7 |
| 11 | 修改预期先回重编译，不被排除卡住 | （流程兼容） |
| 12 | 场景引用未知规则 | 8 |
| 13 | 规则没有场景且无缺口登记 | 9 |
| 14 | 场景既无用例也无缺口 | 10 |
| 15 | 用例映射不存在场景 | 11 |
| 16 | 预期 ID 不存在 | 12 |
| 17 | ref/pred 与实际断言不一致 | 13 |
| 18 | 具名 Oracle 子检查必须已登记 | （任务 D 具名部分） |
| 19 | coverage-map 参与审批哈希 | 15 |
| 20 | 跨页面 Action/Ref 拒绝 | 14 |
| 21 | 规则缺口不计 PASS | 16 |
| 22 | buildCoverageMap 记录真实 ref/pred | （任务 D 补充） |
| 23 | 生成链路端到端：映射先落盘、三张对照表可读 | （装配验证） |

其余：`check:workflow` 13/13、`check:agents` 6/6、`check:case-contract`（含 `table-roundtrip`）27/27、`check:types` 通过。

## 六、原有工作流兼容性

- `qa:start` / `qa:continue` / `qa:revise` 命令与状态机未改；13 条工作流单测全部通过（含「批准→执行→回写」「改预期→重编译」「回写失败重试」「篡改索引被拒」）。
- 无规则阶段（历史任务、单测替身）不产出 `coverage-map.json`，仍走原三次调用链。
- `schemaVersion 2` 用例结构未改，`rules/coverage/validateCases/inspectReview` 保留并增强。
- 新增人工动作只有一个：批准前在「范围排除对照」里选择「确认排除」。README 已写明。
- 升级注意：**改动前已生成、尚未批准**的任务，其 review.xlsx 没有「范围排除对照」页，直接批准会被拦下（提示「范围排除对照」为空）。对这些任务先跑一次 `qa:revise` 重新生成审核表即可，不需要重新导入文档。

## 七、未解决与下一阶段建议

1. `docs/requirements/index.json` 不在仓库里，`npm run qa:check` 首步 `catalog` 直接失败（**改动前即如此**）。需要先 `npm run req:index` 生成索引，才能跑完整 20+ 步静态链。
2. `specs/` 目录尚未生成，`PW_STATIC=1 npx playwright test --list` 结果为 0 条（**改动前即如此**）；用例现在按任务生成到 `runs/`，仓库级 spec 收集暂无对象。
3. 追溯校验放在批次合并之后：整份失败需要重跑生成（已通过批次仍会复用），尚未做到「按批给出校验反馈」。
4. `config/oracle-checks.mjs` 是人工维护的子检查清单，新增解释器必须同步登记，否则规则只能用裸 `assert.type`。
5. 本阶段明确不做图片多模态识别：所有带图规则都会停在 `toConfirm`，需要产品或人工补齐文字规则。
6. `QA_PY_TEMP` 是给受限宿主（拦截工作区删除）准备的逃生口；常规机器无需设置。
