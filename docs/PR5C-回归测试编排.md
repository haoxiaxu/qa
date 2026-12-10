# PR 5C：风险驱动的回归测试编排

## 目的

需求变化算清影响之后，下一个问题是「这次到底跑哪些」：

- 只跑被影响的用例，不重新生成全部测试；
- 公共页面/等待函数/Oracle/Action/Ref 变化时自动扩大范围；
- 影响关系断裂时不允许缩小范围；
- 每一条选中与排除都能回答「为什么」；
- 计划必须人工批准，执行仍走 `qa:continue`，不建第二套入口。

## 1. 选择规则（C1）

| 规则 | 触发 | 选择 |
| --- | --- | --- |
| `ADDED_REQUIREMENT` | 新增需求 | 新增需求对应的测试 |
| `MODIFIED_RULE` | 规则修改 | 所有依赖该规则的用例 |
| `MODIFIED_SCENARIO` | 场景修改 | 场景下全部关联用例 |
| `MODIFIED_EXPECTED` | 业务预期变化 | 选中并标记断言必须复核 |
| `PAGE_OBJECT` | 页面对象修改 | 引用该页面对象的全部用例 |
| `WAIT_FUNCTION` | 公共等待函数修改 | 传入的依赖用例；未提供映射时判为不完整 |
| `ORACLE` | 解释器修改 | 使用该 `assert.type` 的全部用例 |
| `SHARED_ACTION_REF` | 共享 Action/Ref 修改 | 全部引用该能力的用例 |
| `EVIDENCE` | 多模态证据变化 | 引用该证据的规则及其用例 |
| `INCOMPLETE_TRACE` | 影响关系断裂 | 扩大范围，并写明原因 |

公共能力变化通过 `--shared <json>` 传入：

```json
{
  "pageObjects": [{ "id": "IntentDialog" }],
  "waitFunctions": [{ "id": "wait.response", "caseIds": ["AI-003", "AI-004"] }],
  "oracles": [{ "id": "ui.expect" }],
  "actions": [{ "id": "click.cancel" }],
  "refs": [{ "id": "dialog.root" }]
}
```

能按图/用例推导的（页面、Oracle、Action、Ref）自动算；等待函数没有关系边，必须给 `caseIds`，
否则记录「影响面无法确定」，计划判 `incomplete`，范围至少扩大一级。

## 2. 风险分级（C2）

`assessRisk` 的硬条件优先于数量：

- `P0`：权限、角色、数据范围、安全、登录、数据一致性、事务/并发/幂等，或高优先级核心流程；
- `P1`：跨模块、公共能力、规则数 ≥ 3、用例数 ≥ 8、写操作、历史失败 ≥ 2 次、合并/拆分、证据变化；
- `P2`：一般展示、辅助功能、纯位置/编号变化。

风险来源逐项写入 `basis`；`cannotSkipByHistory` 标出「不能因为历史通过而跳过」的 P0。

「纯位置移动/顺序调整/编号改名」不会被公共页面数量抬成 P1；风险不是按用例数算的。

## 3. 范围决策（C3）

```
P0（权限/安全/一致性/核心流程）      → FULL
影响关系断裂 / 公共能力 / 跨模块     → 至少 EXPANDED
局部、影响完整、无 P0/公共能力      → TARGETED
```

- `TARGETED`：只跑受影响用例；
- `EXPANDED`：受影响用例 + 同模块/同页面的有效用例；
- `FULL`：全部有效用例；
- 范围只能升不能降；追溯不完整时禁止 `TARGETED`；
- 失效资产（OBSOLETE/UNMAPPED/BLOCKED/DUPLICATE）一律排除并写明原因；
- `NEEDS_REVIEW` 用例可以选中，但进入 `pendingReviewCaseIds` 与 `assertionReviewCaseIds`，
  批准计划时必须写审批意见说明断言如何复核。

## 4. 计划审核（C4）

产物目录 `docs/requirement-governance/regressions/<planId>/`：

```
regression-plan.json
回归测试计划.xlsx
regression-history.json
regression-plan.md
```

工作表列：变更编号、受影响需求、受影响规则、选中用例、未选用例、选择原因、风险等级、
回归范围、预计执行数量、人工审核结论、审核意见，另有「选择依据」与「说明」。

审批规则：

- 每一行都必须给出 `批准 / 拒绝 / 待确认`；
- 有任一拒绝 → 整份计划 `rejected`，不能执行；
- 有任一行未签/待确认 → `pending`，不能执行；
- 批准时若存在待复核断言用例，必须写审批意见；
- 审批绑定 `planHash`（选中/排除/范围/风险/图指纹/用例表哈希），任一项变化审批失效；
- `assertPlanExecutable` 还会核对任务 `approved.xlsx` 的表哈希与版本，防止「批 A 跑 B」。

执行入口仍然只有一个：

```bash
npm run qa:continue -- --task <任务号> --regression <计划编号>
```

`qa:start` / `qa:revise` 不允许绑定回归计划。执行时只取计划内用例，计划外用例保持
`NOT_RUN`，不会计为 PASS。

## 5. 计划与结果关联（C5）

`regression-history.json` 每条记录包含：

`changeId`、`regressionPlanId`、`selectedCaseIds`、`excludedCaseIds`、
`exclusionReasons`、`approvalRevision`、`runId`、`actualResults`、
`traceabilitySnapshot`、`createdAt`。

另外单独报告三类差异：

- `notRunCaseIds`：计划内未执行（少跑）；
- `unexpectedCaseIds`：既不在计划也不在排除清单（完全没规划到）；
- `excludedButExecuted`：执行了明确排除的用例（违反计划）。

任何一类非空都会写 `runs/<runId>/regression-mismatch.json`，报告不会把少跑当通过。

## 6. 指标（C6）

| 指标 | 公式 | 缺测处理 |
| --- | --- | --- |
| `regressionSelectionPrecision` | 选中且人工确认受影响数 / 选中数 | 无 `groundTruth` 返回 null |
| `regressionSelectionRecall` | 选中且人工确认受影响数 / 人工确认受影响数 | 无 `groundTruth` 返回 null |
| `impactedCaseCoverage` | 选中的有效受影响用例数 / 有效受影响用例数 | 无受影响用例返回 null |
| `unnecessaryRegressionRate` | 选中但不受影响数 / 选中数 | 无选中返回 null |
| `missedRegressionRate` | 有效受影响但未选中数 / 有效受影响用例数 | 无受影响用例返回 null |
| `regressionExecutionCoverage` | 实际执行且属于计划数 / 计划选中数 | 无执行记录返回 null |
| `changeToTestTraceCompleteness` | 有选中用例且影响完整的变更数 / 需回归变更数 | 无变更返回 null |

`impactedCaseCoverage` / `missedRegressionRate` 是用来防止「为了少跑而牺牲覆盖」的硬指标。

## 7. 命令

```bash
npm run regression:plan    -- --change CHG-1.8.1-1.9.0 --task <新版本任务> \
                             [--previous-task <旧版本任务>] [--history <results.json>] [--shared <shared.json>]
npm run regression:review  -- --plan REG-1.8.1-1.9.0 --role QA-值班 --note "已复核断言"
npm run regression:metrics -- --plan REG-1.8.1-1.9.0 [--ground-truth <cases.json>]
npm run regression:status  -- --plan REG-1.8.1-1.9.0
npm run regression:list
npm run qa:continue        -- --task <任务> --regression REG-1.8.1-1.9.0
```

## 8. 验收对照

| 验收项 | 测试 |
| --- | --- |
| 单个规则修改只选对应测试 | C1-1：`selected = AI-002` |
| 公共 Page Object 修改扩大范围 | C1-2：`EXPANDED` |
| Oracle 修改选择所有相关用例 | C1-2：全部用例 + 断言复核标记 |
| 公共等待函数修改 | C1-6：依赖用例全部选中 |
| 权限规则修改 | C2/C3：单条用例也 P0 + FULL |
| 多模态证据变化 | C1-9：`AI-009` |
| 需求删除识别废弃用例 | C1-7：`exclusionReasons` 写明应废弃 |
| 影响关系断裂自动扩大 | C1-10：`incomplete` + 非 TARGETED |
| 人工拒绝不能执行 | C4/C5：`rejected` 后 `assertPlanExecutable` 抛错 |
| 实际结果与计划范围不一致 | C4/C5：`excludedButExecuted` / `notRunCaseIds` |

## 9. 边界

- `--history` 是历史结果摘要；不传则风险不参考历史失败，计划仍可生成。
- `--shared` 不传时无法知道公共能力改动；只按需求变更选择，报告不会声称已覆盖公共组件。
- 计划只缩小执行范围，不改生成、审核、断言与回填逻辑；`qa:start` / `qa:revise` 行为不变。
- 执行范围与计划不一致时只报告、不回滚已产生的测试结果，避免把真实执行结果丢掉。
