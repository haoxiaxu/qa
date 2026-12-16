# WP5.1 正式需求基线审批与回归执行链路加固 — 交接

> 续接 `WP5-stage2-4-progress.md`。本次只解决「正式审批与需求快照绑定不严」「回归执行资格潜在不一致」
> 「主工作流缺少审批后暂停点」三项，以及配套的证据完整性问题。
> **不处理 AI 网关 429 配额阻塞**（账号级限制，代码无法绕过，也未尝试绕过）。
>
> 分支：`feat/site-inventory-wp4cde-from-wp4b`　远程：`https://github.com/haoxiaxu/qa.git`
> 父基线：`821b016`　本次提交：`fix(wp5): harden baseline approval and regression lifecycle`
> 记录时间：2026-12-16

## 一、范围与结论

| 任务 | 状态 | 落点 |
| --- | --- | --- |
| 一　正式基线审批判断 | 已交付 | `requirement-versions.mjs`：真实审批凭据取代状态名白名单 |
| 二　审批后暂停（approve-only） | 已交付 | `engine.mjs` + `cli.mjs`：冻结审批转 APPROVED 即返回，不碰浏览器 |
| 三　正式回归必须用可执行用例 | 已交付 | `governance-load.mjs` + `regression-cli.mjs`：禁止设计稿/空清单回退 |
| 四　回归计划审批指纹加固 | 已交付 | `regression-planner.mjs`：指纹覆盖全部审批字段，planHashVersion=2 |
| 五　图片证据完整性 | 已交付 | `requirement-versions.mjs`：按 imageRefs 逐引用核对，部分缺失可识别 |
| 六　快照与回归任务身份统一 | 已交付 | `regression-cli.mjs` + `assertPlanExecutable`：同一任务硬约束 |

WP5-D（页面资产映射）、WP5-E（新执行引擎）、WP5-F（质量驾驶舱）**未启动**。
未新增 Agent 框架 / POM / Oracle / Excel 审批框架，未动被测产品，未删历史测试结果。

## 二、审批状态判断如何修复（任务一）

**旧判据的错误**：`POST_APPROVAL_STATES` 白名单含 `REVISING`，但 engine 进入 REVISING 时
执行 `transition(dir, task, 'REVISING', { approval: null })`——审批已被撤回，状态名却仍算「已批准」；
同时白名单漏掉 `COMPLETED / COMPLETED_WITH_FAILURES / COMPLETED_WITH_GAPS` 三个正常终态。

**新判据**：`baselineCompleteness()` 不再看状态名白名单，改看真实审批凭据。

1. `approvalCredentialOf(taskDir, task)` 在 `snapshotFromTask()` 时生成并逐项核验：
   - `task.approval` 存在，含 `tableHash / revision / at / runtimeHash / projectHash / targetHash`；
   - `approved.xlsx` 存在，且**实际文件哈希 === approval.tableHash**；
   - `approval.inputs` 列出的审批输入文件全部存在、哈希未变（含路径越界防护）；
   - `targetHash` 仍等于当前 `{version, modules, baseUrl}` 组合；
   - `projectHash` 仍等于当前 `PROJECT_CONFIG`。
2. 快照 manifest 只记录摘要：`approvalHash`（= `digest(task.approval)`）、`approvalRevision`、
   `approvalAt`、`approvedTableHash`、`approvalRuntimeHash`、`approvalProjectHash`、
   `approvalInputsHash`、`approvalVerified`、`approvalProblems`。
   **不复制审批里的模型定义、Token、密钥或任何用户敏感信息**（单测用带假密钥的审批验证了这一点）。
3. `approvalCredentialStatus(manifest)`：
   - `APPROVAL_REVOKED_STATES`（IMPORTED/SCOPED/RULED/PLANNED/AWAITING_REVIEW/REVISING/
     DESIGN_REVIEW/AWAITING_DESIGN）显式否定审批——REVISING 且 approval=null 永远报
     `NOT_HUMAN_APPROVED`；
   - 其余状态（含三个正常终态）只要凭据字段齐全、格式合法、`approvalVerified=true` 即算已审批。
4. 任何核验失败只把 `approvalVerified=false` 并列出 problems，**不阻止生成诊断快照**；
   正式基线完整性由 `baselineCompleteness()` 依据凭据拒绝，缺口消息带具体原因。
5. `createVersion()` 的同内容去重现在也比较 `approvalHash / approvalVerified`：
   同一份需求从「未审批」变「已审批」不允许静默复用旧快照，需 `--label` 建新版本。

## 三、approve-only 如何与原流程兼容（任务二）

```powershell
npm run qa:continue -- --task <任务号> --approved --approve-only   # 只冻结审批
npm run qa:continue -- --task <任务号> --regression <计划编号>      # 之后执行已批准计划
```

- **参数门禁**（`cli.mjs` parseArgs + engine 双重校验）：`--approve-only` 只能用于 continue，
  必须同时 `--approved`，不能与 `--regression` 混用。
- **AWAITING_REVIEW → APPROVED**：完整走原有审核链——`inspectReview`（规则级审核、证据审核、
  范围排除确认）、`reviewInputs` 逐文件哈希、`runtimeHash`、`projectHash`、`loadCaseFile`
  模型/投影契约校验，一个不少；然后复制 `approved.xlsx`、冻结 `task.approval`、
  写 `approval-r<N>.json`、transition APPROVED、打印审批完成信息，**立即 return**。
  不调用 Playwright、不创建 execution run、不回填结果（单测断言 runs=0、execute 未被调用、
  执行状态仍为「未执行」）。
- **已 APPROVED 再跑 approve-only**：重新校验 approved.xlsx/输入/target/runtime/执行策略/项目
  六组哈希后打印确认信息返回，幂等、不重复审批、不执行。
- **原有 `--approved`（不带 approve-only）行为不变**：仍是一次调用完成审批+执行。
- **回归执行资格**：`--regression` 只支持 APPROVED / EXECUTING / REPAIRING / RETESTING
  （FAILED 按 resumeStage 判定）。从 APPROVED 执行时依次验证：计划审批状态 → planHashVersion
  → 计划指纹 → plan.taskId===task.id → plan.tableHash===task.approval.tableHash →
  baselineVersionId 基版本===task.version → toVersion===task.version；只执行计划内用例，
  计划外保持 NOT_RUN，回归历史、截图证据、回填全部照常。
- **终态保护**：COMPLETED 等终态再要求回归时明确报错（说明当前状态、支持的生命周期、
  历史 runs 不会被清空、应走 qa:revise 或重建可执行任务），不静默返回、不清空 runs。
  approve-only 在终态同样明确拒绝。
- **行为变化（有意）**：旧流程允许 `--approved --regression` 从 AWAITING_REVIEW 一次走完；
  现在回归执行必须先到 APPROVED（即先 approve-only 或先完整审批）。这是 WP5 要求的
  「审批 → 快照 → 资产报告 → 计划审批 → 执行」生命周期的一部分。

## 四、正式回归的可执行用例门禁（任务三）

- `loadTaskAssets()` 诊断语义不变（可执行清单优先、空则回退设计稿），但新增
  `executableFileExists / executableCasesEmpty` 显式标记；`nonExecutableCaseIds` 差集改以
  **可执行清单**为基准——空的可执行清单不能把设计稿全部洗成可执行。
- `assertFormalExecutableCases()`：正式计划强制 `casesSource === 'models-executable.json'`，
  非空，且每条都有 `assert.type`、非空 steps/expected、编号不重复不缺失。
  设计稿冒充、空清单回退一律直接拒绝（change 与 baseline 两种模式同一门禁）。
- `approvedCaseInfo()`：正式计划只认**冻结后的 approved.xlsx**，不再回退 review.xlsx；
  要求 `task.approval.tableHash` 存在且与文件实际哈希一致；通过生产 reader
  （`artifacts.py review`）读审批清单，剔除「不执行」行。
- `assertPlanCasesExecutable()`：计划生成后逐条核对 selectedCaseIds——每条必须有可执行资产，
  且能在执行任务的 approved.xlsx 审批清单中找到。批准后无法执行的计划在生成阶段就被拒绝。
- 资产诊断报告（baseline 与 change 两种模式）统一输出
  `casesSource / casesNote / designCases / executableCases / nonExecutableCaseIds / casesDiverged`。

## 五、回归计划审批指纹加固（任务四）

`regressionPlanHash()` 现覆盖：`planId / mode / baselineVersionId / taskId / changeId / scope /
risk.level / risk.basis / selectedCaseIds / excludedCaseIds / exclusionReasons / selection /
pendingReviewCaseIds / coverageGaps / uncoveredRequirements / incomplete / incompleteReasons /
graphHash / tableHash / baseline{versionId, completeness{baselineComplete, snapshotComplete,
counts, gaps}}`。

- **稳定规范化**：对象键递归排序；字符串集合数组排序；对象数组（coverageGaps、
  uncoveredRequirements、completeness.gaps）按规范化后的 JSON 文本排序。
  本轮修掉一个真实缺陷：原实现 `.map(canonicalJsonValue).sort()` 对对象数组无效
  （默认比较器把每个元素 stringify 成 `[object Object]`，全部相等，稳定排序原样保留），
  多元素缺口数组乱序会产生无意义的指纹差异。
- **版本升级**：`schemaVersion: 2` + `planHashVersion: 2`。`reviewRegressionPlan()` 与
  `assertPlanExecutable()` 都先过 `assertCurrentPlanHashVersion()`——旧计划（无 planHashVersion
  或版本不符）明确报错要求重新生成并审批，不静默沿用不兼容指纹。
- **缺口审批门禁**：批准时若 `incomplete=true`、`uncoveredRequirements` 非空、
  `coverageGaps` 非空、`pendingReviewCaseIds` 非空，任一情况都必须填写明确审批意见
  （四项独立检查，逐项报错）；拒绝/待确认语义不变。
- **篡改测试**：对上述 22 个字段逐项篡改（含 baseline.versionId、baseline.completeness.counts、
  baseline.completeness.gaps），原审批全部失效；对象键序/集合数组乱序不产生差异。

## 六、图片证据完整性（任务五）

`imageEvidenceIntegrity()` 按 `document.blocks[].imageRefs` 的 `(blockId, relationId)` 对照
`evidence.json`，新增缺口码（均带 count/message/明细）：

| 码 | 含义 |
| --- | --- |
| `EVIDENCE_MISSING` | 预期图片引用缺少证据记录（**部分缺失也报**，逐条列出 blockId/relationId/文件名） |
| `EVIDENCE_UNKNOWN_BLOCK` | 证据引用了不存在的原文块 |
| `EVIDENCE_DUPLICATE_ID` | evidenceId 重复 |
| `EVIDENCE_RELATION_MISSING` | 原文图片引用或图片证据缺少 relationId |
| `EVIDENCE_RELATION_DUPLICATE` | relationId 重复：原文侧同一引用多次、证据侧不同 evidenceId 指向同一 (blockId, relationId)，同键合并取较大次数 |

`EVIDENCE_UNRESOLVED`（未解析）与 `NO_EVIDENCE`（证据全空且文档带图）沿用原语义；
纯文字文档不报任何图片缺口。counts 新增 `imageRefs / evidenceMissing / humanApproved`。
未重写视觉解析器。

## 七、快照与回归任务身份统一（任务六）

`baselinePlan()` 由「不一致仅警告」改为硬拒绝：

- `snapshot.manifest.taskId` 必须存在且 === 用例任务 `task.id`（跨任务复用需另行设计
  显式授权与内容指纹校验，本次不放开）；
- `snapshot.manifest.version` 与 `task.version` 一致；
- `task.sourceHash` 与 `snapshot.manifest.sourceDocumentHash` 一致——版本号相同不等于内容相同；
- `store.versionId` 与基线版本一致；`task.approval.tableHash` 与 approved.xlsx 实际哈希一致。

执行前 `assertPlanExecutable()` 同时核对 `plan.taskId / task.id / plan.tableHash /
task.approval.tableHash / task.version / baselineVersionId / toVersion`。

## 八、辅助修复

- `scripts/ai/lib.mjs`：`checkCoupling` 跳过纯规则编号 `RULE-\d{3,5}-\d{2}`
  （如 RULE-0034-01 的尾段被 `\d{4}-\d{2}` 误判成写死日期）。真实 1.8.1 规则编号进入
  用例耦合校验时的伪报错，不影响真实日期/ID/URL 的拦截。
- `cli.mjs` 帮助文本补充 approve-only 与回归执行两条命令说明。

## 九、测试结果（全部实跑）

| 套件 | 结果 | 备注 |
| --- | --- | --- |
| `check:wp5-lifecycle` | **9/9** | 新增套件，覆盖任务书 12 项验收 |
| `check:change` | 10/10 | |
| `check:assets` | 5/5 | |
| `check:regression` | 13/13 | |
| `check:baseline` | 12/12 | 夹具补审批凭据字段，断言未删 |
| `check:remediation` | 6/6 | |
| `check:workflow` | 93/93 | |
| `check:agents` | 6/6 | |
| `site:typecheck` | 退出码 0 | |

新增 `scripts/tests/wp5-approval-lifecycle.test.mjs`（`npm run check:wp5-lifecycle`）：

1. APPROVED / COMPLETED / COMPLETED_WITH_FAILURES / COMPLETED_WITH_GAPS + 有效凭据 → 正式基线通过；
   快照不含 Token/密钥/模型内容；approvalHash === digest(task.approval)。
2. REVISING + approval=null → NOT_HUMAN_APPROVED；无审批历史任务仍可生成诊断快照；
   旧形状 manifest 读取不报错。
3. 缺 approved.xlsx / 哈希不一致 / 审批输入被改动 → 均不通过，缺口消息带具体原因。
4. 图片证据部分缺失（2 图缺 1）→ EVIDENCE_MISSING 精确到 blockId/relationId；
   重复 ID/未知块/缺 relationId/双侧 relationId 重复/未解析分别列出；纯文字不误报。
5. 设计稿、空可执行清单不能进正式计划；诊断回退显式标记；计划用例不在审批清单被拒。
6. 计划指纹 22 字段逐项篡改审批失效；键序/数组乱序无差异；旧 planHashVersion 拒绝沿用。
7. 四类缺口各自单独存在时，无审批意见不得批准；拒绝/待确认语义不变。
8. approve-only 不执行浏览器、不建 run、不回填；之后已批准回归计划正常执行（只跑计划内、
   记录历史、回填 PASS）；COMPLETED 终态再执行明确报错且 runs 保留。
9. CLI 拒绝跨任务快照、设计稿、空清单、未批准用例；同一任务正向生成成功。

**本轮修复的三处失败**（上一会话遗留代码首次实跑暴露）：
对象数组规范化排序无效（产品缺陷，已修）；legacy 快照夹具缺 versionId、
T6「未批准用例」场景误把额外用例写进审批表（两处测试构造错误，已修，未删任何断言）。

## 十、真实数据只读验证（不耗 AI 额度）

`npm run change:verify -- --version 1.8.1`（入库的旧快照，无审批凭据字段）：

```
verified: true   snapshotComplete: true   baselineComplete: false
counts: requirements 154 / rules 0 / evidence 0 / documentBlocks 366 /
        imageRefs 61 / evidenceMissing 61 / humanApproved false / taskState DESIGN_REVIEW
gaps: NO_RULES、REQUIREMENTS_WITHOUT_RULES 154、REQUIREMENTS_WITHOUT_BLOCK 154、
      NO_EVIDENCE 27、EVIDENCE_MISSING 61（逐引用列出）、
      NOT_HUMAN_APPROVED「快照未记录人工审批凭据（来源任务状态 DESIGN_REVIEW）」
```

旧快照读取完全兼容，新判据如实报「未经有效人工审批」；图片证据缺口从「27 个带图块」
细化到 61 个具体引用。

`npm run regression:plan -- --baseline 1.8.1 --task 20261210120707-reset181` → 退出码 1：

```
任务 20261210120707-reset181 尚未冻结人工审批（缺少 approved.xlsx）：
请先运行 qa:continue -- --task 20261210120707-reset181 --approved --approve-only
```

正式计划在审批冻结门禁处按设计拒绝，未产出任何「全量回归计划」。

## 十一、旧任务兼容性说明

- **旧快照**（无凭据字段）：读取/完整性校验不变，判为 NOT_HUMAN_APPROVED——它们本来就没过
  人工审批，这是如实结论而非破坏。诊断快照仍可随时生成。
- **旧回归计划**（schemaVersion 1 / 无 planHashVersion）：审批与执行入口明确拒绝并要求
  重新生成+重新审批。这是有意的不兼容（任务书要求「旧计划不得静默沿用不兼容的审批指纹」），
  当前正式库中尚无已批准的旧计划，无实际迁移负担。
- **旧任务无审批**：快照照常生成（诊断用），只是不能成为正式基线。
- **原 `--approved` 一次走完审批+执行**：行为不变。
- **`--approved --regression` 从 AWAITING_REVIEW 直接执行**：不再支持，须先到 APPROVED
  （见第三节「行为变化」）。
- `playwright.config.ts`、`src/fixtures/api.ts` 两处遗留注释删除**原样保留、未纳入本次提交**。

## 十二、遗留阻塞与续跑指引

硬阻塞不变：火山方舟账号 `2135610045` 的 `429 SetLimitExceeded`（安全体验模式），
需在控制台人工处理。正式基线仍需：真实规则提取 → review.xlsx 人工审核 → 审批冻结。

配额恢复后的完整链路（本次新增 approve-only 暂停点）：

```powershell
cd D:\KEC1.8.2\qa-automation
npm run qa:continue  -- --task <任务号>                          # 续跑生成/规则/证据
# 人工审核 review.xlsx（含规则级结论、证据签署、范围排除确认）
npm run qa:continue  -- --task <任务号> --approved --approve-only  # 冻结审批，暂停
npm run change:snapshot -- --task <任务号> --version <版本>        # 同一任务冻结快照
npm run change:verify   -- --version <版本>
npm run asset:report    -- --baseline <版本> --task <任务号>
npm run regression:plan -- --baseline <版本> --task <任务号>
npm run regression:review -- --plan REG-BASELINE-<版本> --role <角色码> --note "<缺口处理意见>"
npm run qa:continue -- --task <任务号> --regression REG-BASELINE-<版本>
```

注意：快照、资产报告、回归计划、执行必须是**同一任务号**；计划有缺口时审批意见必填。

## 十三、修改文件清单（本次提交）

| 文件 | 变更 |
| --- | --- |
| `scripts/workflow/requirement-versions.mjs` | 审批凭据、凭据判据、图片证据完整性、createVersion 去重含凭据 |
| `scripts/workflow/engine.mjs` | approve-only 暂停点、回归执行状态门禁、终态保护 |
| `scripts/workflow/cli.mjs` | --approve-only 解析与门禁、帮助文本 |
| `scripts/workflow/governance-load.mjs` | 正式可执行门禁、空清单标记、计划用例审批成员校验 |
| `scripts/workflow/regression-cli.mjs` | approvedCaseInfo、任务身份硬约束、两模式计划门禁 |
| `scripts/workflow/regression-planner.mjs` | 指纹扩展与规范化、planHashVersion=2、缺口审批门禁、执行前身份核对 |
| `scripts/workflow/asset-cli.mjs` | baseline/change 报告统一输出用例来源五字段 |
| `scripts/ai/lib.mjs` | 规则编号不再误判为写死日期 |
| `scripts/tests/wp5-approval-lifecycle.test.mjs` | 新增（9 项验收） |
| `scripts/tests/governance-fixtures.mjs` | fixtureApproval 夹具凭据 |
| `scripts/tests/governance-baseline.test.mjs` | 完整基线夹具补审批凭据（断言未删） |
| `package.json` | 新增 check:wp5-lifecycle |
| `docs/handoff/WP5.1-approval-lifecycle.md` | 本文档（新增） |
| `docs/handoff/WP5-stage2-4-progress.md` | 顶部加 WP5.1 指针 |

未入库项沿用上一轮决定：`docs/requirement-governance/assets/`（可由 asset:report 重建，
基线未过人工审核，不代表正式结论）；两处遗留注释删除待项目负责人决定是否恢复。
仓库根目录偶发的 CPython tempfile 探针泄漏文件（4 字节 `blat`）按既有约定清理、不入库，
所有提交显式指定路径，不用 `git add -A`。
