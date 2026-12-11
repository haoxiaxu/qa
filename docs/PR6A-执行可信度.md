# PR 6A：执行批次可信度与证据快照

## 目的

第五阶段回答了「为什么跑这些用例」；6A 回答「这一批到底跑了什么、当时的环境与代码是什么、
证据是否完整且没被改过」。正式工作流每次执行（`qa:continue` / 复测批次）都会生成清单。

## 产物

批次目录 `reports/workflows/<任务>/runs/<runId>/`：

| 文件 | 内容 |
| --- | --- |
| `run-manifest.json` | A1 全字段、incomplete/notApplicable、metadataSources、linkage、证据结论、executionStatus、manifestHash |
| `evidence-manifest.json` | 每个证据文件的相对路径 / SHA-256 / 大小 / 类型 / 类别 / 生成时间 |
| `regression-plan-snapshot.json` | 绑定回归计划时，把当时的批准计划复制进批次（A2 要求的计划快照） |

核心模块 `scripts/workflow/run-manifest.mjs`；校验入口 `scripts/workflow/quality-cli.mjs`。

## A1：统一执行清单

`runId / taskId / requirementVersion / changeId / regressionPlanId / approvalRevision /
testTableHash / runtimeHash / selectedCaseIds / excludedCaseIds / executedCaseIds /
applicationVersion / sourceCommit / browserVersion / playwrightVersion / nodeVersion /
operatingSystem / environmentFingerprint / testDataReferences / preflightResult /
startedAt / completedAt / executionStatus` 全部落地。

- 取不到的标量写 `null` 并入 `incomplete` + `incompleteReasons`，**不编造**。
- 「不适用」与「取不到」分开：全量批准执行没有变更/回归计划，写进 `notApplicable`，
  不会让每个正常批次都被误标成证据不完整。
- `executedCaseIds` 只取 `normalized-results.json` 里 PASS/FAIL/SKIP 的编号；
  NOT_RUN 与 BLOCKED 不算执行过。
- `metadataSources` 逐字段记录来源，便于回答 A3 的七个问题。
- 环境指纹 = 白名单环境变量 + `sourceCommit` + 审批绑定的 `runtimeHash`。
  白名单之外（尤其 `KEY/TOKEN/SECRET/PASSWORD/COOKIE/CREDENTIAL/AUTH/SESSION/PRIVATE`）
  一律不采集；测试对清单做了密钥字面检查。

## A2：产物完整性

`buildEvidenceEntries` 递归扫描批次目录，逐文件算 SHA-256 与大小、记扩展名/类别/mtime；
相对路径以任务目录为基准。`verifyRunManifest` 执行后**实检每个文件是否仍存在、
哈希是否一致、引用路径是否越界**，并核对必需类别：

- 必备：`results`、`normalized-results`、`traceability`、`screenshot`、`console-logs`、`network-logs`、`playwright-trace`；
- 有失败时追加 `failure-evidence`；绑定回归计划时追加 `regression-plan-snapshot`；
- `regression-mismatch.json` 出现时纳入清单并参与哈希。

缺截图/trace、文件丢失、哈希不一致、路径失效、执行完整性错误，都会写进 `problems`，
`evidenceComplete=false`，清单不能作为正式发布验收依据。

## A3：与第五阶段的链路

`linkage` 记录 `需求版本 → 变更记录 → 影响图 → 回归计划 → 审批记录 → 执行批次 → 实际结果`，
并给出 `reason`、`approvalRevision`、`impactGraph` 路径，以及 `planConsistency` 的结论：
`planSelectedMatchesExecutionSet`、`unexpectedCaseIds`、`notRunCaseIds`、`excludedButExecuted`。
校验时若清单带 `regressionPlanId`，会用 `loadRegressionPlan` + `assertPlanExecutable`
交叉核对批准状态、审批版本与用例表哈希。

## A4：防篡改与归档

- `manifestHash`：清单去掉哈希字段后的 SHA-256 式摘要，改一个字符即失效；
- `evidence.evidenceManifestHash`：证据清单文件哈希，改证据清单同样能发现；
- `assertArchiveWritable`：目标批次已有 `run-manifest.json` 就拒绝重写；
- 复测批次使用自己的 runId/目录并生成独立清单，不覆盖首批；
- `incomplete` 非空的批次，校验结论为 BLOCK。

## 命令

```bash
npm run run:status -- --task <任务号> [--run <runId>]
npm run run:verify -- --task <任务号> [--run <runId>] [--json]
npm run check:run-manifest
```

`run:verify` 失败时退出码 1；发布门禁在 6C 会直接消费这份校验结论。

## 验收（9 项）

正常执行完整清单 / 局部回归与批准计划一致 / 计划外执行可识别 / 选中未执行可识别 /
缺截图或 trace 标不完整 / 改历史结果与证据清单均校验失败 / 改环境或代码指纹必变且不含密钥 /
历史批次不被覆盖且清单自哈希可检出 / 引用路径失效可检出。

## 边界

清单不代替执行：它只记录真实产生的文件，不生成截图或 trace。证据缺失时如实标记，
不补造假文件；`runtimeHash` 与审批绑定，任何执行代码改动都会让审批失效（第五阶段既有口径）。
