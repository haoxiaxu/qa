# PR 6C：缺陷生命周期与发布质量闭环

> 第六阶段最后一个独立 PR。前置已按规格要求逐个独立提交：
> `PR 5D 整改` → `第四阶段实时 Vision 接入遗留闭环` → `PR 6A 执行可信度` → `PR 6B 失败归因`。
> 本 PR 不修改被测产品源码、不改正式断言、不删除历史失败记录、不另建发布门禁。

## 1. 交付文件

| 文件 | 作用 |
| --- | --- |
| `scripts/workflow/defect-ledger.mjs` | C1/C2/C3：缺陷台账、状态机、历史不可覆盖、反向追溯、修复验证、自动重开、豁免 |
| `scripts/workflow/quality-input.mjs` | C5：把台账/归因/执行清单校验/规则结论装配成 `evaluateGate(quality=…)` 的事实入参 |
| `scripts/workflow/quality-trends.mjs` | C6：12 项指标，真实分子分母、缺测为 null、可复算依据 |
| `scripts/workflow/quality-report.mjs` | C7：五份质量运营产物与按版本/模块/需求/批次的视图、可追溯链 |
| `scripts/workflow/quality_xlsx.py` | 工作簿：`failure-triage.xlsx` 与 `quality-dashboard.xlsx` 两类 |
| `scripts/workflow/quality-cli.mjs` | 6A/6B/6C 共用 CLI（本 PR 增加 8 个缺陷/报告命令） |
| `scripts/lib/gate-core.mjs` | 复用既有 `evaluateGate`，追加第六阶段质量事实判定，**不新建第二套门禁** |
| `scripts/release-gate.mjs` | 复用既有入口，新增 `--task / --workflow-run / --quality-file` 装配质量事实 |
| `scripts/lib/coverage.mjs` | 补齐需求索引的治理快照兜底（与 `trace.mjs` 同口径），保证发布门禁在无旧索引时可运行 |
| `scripts/tests/defect-lifecycle.test.mjs` | 12 项规格验收 + 2 项补充（指标口径 / 旧门禁行为） |

产出落在 `docs/quality-governance/`：
`defect-ledger.json`、`defect-history.json`、`quality-trends.json`、
`quality-dashboard.xlsx`、`release-quality-report.md`、`verification/<defectId>.json`。

## 2. 缺陷台账与状态机（C1 / C2）

状态：`NEW → TRIAGED → CONFIRMED → IN_PROGRESS → FIXED → VERIFYING → CLOSED`，
`CLOSED/FIXED/VERIFYING/WONT_FIX` 再现时 `REOPENED`。

硬约束全部落在代码里，不靠约定：

- **AI 不自动关闭缺陷**：`transitionDefect` 直接拒绝 `to=CLOSED` 与 `to=REOPENED`；
  `CLOSED` 只能由 `recordVerification` 在「原始用例 + 关联用例全部 PASS、证据完整、人工确认」后写入。
- **每次状态变化留痕**：`at / operator / from / to / reason / runId`，WONT_FIX 另带 `approval.role + approval.reason`。
- **历史不可静默覆盖**：`saveLedger` 校验已有 `history` 是新内容的前缀；
  已 `CLOSED/WONT_FIX` 的缺陷只能经 `REOPENED` 回到流程；`writeQualityArtifacts` 写台账时同样守住前缀。
- **不能改预期来关缺陷**：验证只接受执行结果与人工确认，不读取、不修改任何测试断言文件。
- **反向追溯**：`traceDefects` 支持按需求 / 规则 / 场景 / 用例 / 页面键查历史关联缺陷；
  缺陷本身记录 `requirementIds → ruleIds → scenarioIds → caseIds → assertionIds → evidenceIds` 全链。

## 3. 修复验证（C3 / C4）

1. `defect:verify-plan` 生成验证计划：原始失败用例 + 按同规则/同需求推导的关联回归用例，
   写明四条规则（跑原始用例、跑关联回归、检查证据、人工确认）。
2. 若修复涉及业务规则 / 公共 Page Object / Action / Oracle / 页面元素 / 公共等待函数，
   传 `--shared <json>` 会**复用第五阶段 `buildRegressionPlan` / `writeRegressionArtifacts`**
   生成正式回归计划（`approval.status=pending`），并明确执行入口仍是
   `regression:review` 审批 → `qa:continue --task <任务> --regression <计划编号>`。
   不建立绕过审批的第二套执行入口。
3. `defect:verify` 读实际 `normalized-results.json`，证据完整性默认由 `run:verify`
   （`verifyRunManifest` 实检哈希）判定；缺跑、FAIL、证据不足、无人确认一律 `REOPENED`。
4. 已关闭缺陷再次出现：`defect:reopen` 从 `failure-triage.json` 的失败指纹触发
   `reopenOnReappearance`，自动 `REOPENED` 并累加出现次数，不删除第一次失败记录。

## 4. 发布门禁（C5）

**只复用** `scripts/release-gate.mjs` → `scripts/lib/gate-core.mjs` 的 `evaluateGate`，
新增的只是 `quality` 事实入参，判定逻辑集中在同一处：

| 规则 | 实现 |
| --- | --- |
| 未解决且未豁免 P0 阻止发布 | `openP0.length → block` |
| P1 需明确审批或修复结论 | `p1Approved`（人工输入文件，须含 role + reason）否则 block |
| NOT_RUN / BLOCKED 不能算 PASS | 分别从 `results.cases` 提取，逐条 block |
| FLAKY 不能算稳定通过 | `flakyCases` + 人工输入合并后 block |
| SKIP 不能算 PASS | warn 并注明需人工确认 |
| 证据不完整不能算正式验收 | `evidence.complete === false → block`（来自 6A 实检） |
| 回归计划批准 / 计划与执行一致 / 必须用例全执行 | `planApproved / planMatchesRun / requiredExecuted` 与 `unexpectedCaseIds / excludedButExecuted` |
| 缺陷修复验证结果 | 验证失败 block，FIXED/VERIFYING 未验证 warn |
| 规则级 PASS/FAIL/GAP/待确认 | FAIL block；待确认、人工接受缺口只 warn，**不改变实际结果** |
| 人工豁免 | 台账 `waivers` 须有 role + reason；P0 豁免后是 warn，不是静默放行 |

`--quality-file` 与 `--task` 可选；`gate.json` 输出同时保存 `quality` 与 workflow 批次，
审批页与门禁进程看的是同一份结论。`quality` 缺省为空对象，旧调用方行为逐字不变
（C-14 用例断言 `gateWith({}).blocks.length === 0`）。

## 5. 质量指标（C6）

12 项：`failureTriageCoverage`、`failureClassificationAccuracy`、
`duplicateDefectPrecision`、`duplicateDefectRecall`、`flakyRate`、`confirmedDefectRate`、
`defectReopenRate`、`meanTimeToResolve`、`defectVerificationCoverage`、
`releaseEvidenceCompleteness`、`unresolvedP0Count`、`unresolvedP1Count`。

每项都带 `formula / numerator / denominator / value / missingPolicy / recompute`。
分母为 0 或没有记录时 `value = null`（缺测），**由台账与归因报告复算，不由 AI 打分**。
指标只描述事实，不参与放行判断。

## 6. 质量运营报告（C7）

`quality:report` 生成五份产物，支持按版本 / 模块 / 需求 / 测试批次查看：

- 新增、已解决、重新打开、未解决高风险缺陷（从 `history` 与 `status` 复算）
- 不稳定用例（沿用 6B 的 ≥3 次 PASS/FAIL 混合口径）
- 回归覆盖（计划批准版本、计划与执行一致性、NOT_RUN/BLOCKED/SKIP、证据完整批次）
- 发布风险变化（按批次累计未解决 P0/P1 与证据完整率 → HIGH/MEDIUM/LOW）
- 每条缺陷的可追溯链文字与结构化字段，报告可回到原始需求与证据编号

报告明确声明：**只整理事实，发布结论以 `release-gate.mjs` 的 `evaluateGate` 为准**。

## 7. CLI 速查

```bash
npm run defect:open       -- --task <任务> --cluster <聚类> --role <人> --note <依据> [--priority P0]
npm run defect:transition -- --defect <编号> --to CONFIRMED --role <人> --note <原因>
npm run defect:verify-plan -- --defect <编号> [--task <任务>] [--shared <共享变更.json>]
npm run defect:verify     -- --defect <编号> --run <批次> --role <人> --note <确认意见> --task <任务>
npm run defect:reopen     -- --task <任务>
npm run defect:waiver     -- --defect <编号> --role <审批人> --note <理由>
npm run defect:list
npm run quality:report    -- [--task <任务>]
node scripts/release-gate.mjs --task <任务> --workflow-run <批次> --out gate.json
```

`QA_QUALITY_ROOT` 可把台账与报告重定向到隔离目录，便于 CI 与本地验证。

## 8. 验收对照

`npm run check:defect-lifecycle`（14 项，全绿）：

| 规格验收 | 对应用例 |
| --- | --- |
| 1 同一缺陷跨批次关联 | C-1 |
| 2 不同缺陷不被错误合并 | C-2（含需求/规则/页面反向追溯） |
| 3 声明修复后必须实际验证 | C-3 |
| 4 验证失败自动重新打开 | C-4（含验证成功才 CLOSED、关闭后再现重开） |
| 5 P0 未解决阻止发布 | C-5 |
| 6 P1 需明确审批 | C-6 |
| 7 未执行用例不能算通过 | C-7 |
| 8 Flaky 不能计为稳定通过 | C-8 |
| 9 证据被篡改后发布门禁失败 | C-9（真实篡改截图 → `verifyRunManifest` 实检 → gate BLOCK） |
| 10 缺陷历史不能静默覆盖 | C-10（`saveLedger` 与报告写出双重校验） |
| 11 人工豁免须有理由与审批记录 | C-11 |
| 12 发布报告回溯至原始需求与证据 | C-12（五份产物 + 追溯链断言） |
| 补充 | C-13 指标分母/缺测口径；C-14 旧门禁行为不变、验证失败与规则 FAIL 阻断 |

另完成一次性 CLI 端到端冒烟（隔离临时目录，不写入项目治理目录）：
开单 → 分类 → 确认 → 修复中 → 声明修复 → 验证计划（含 `--shared` 生成待审批回归计划）
→ 验证通过 CLOSED → 报告五份产物 → 发布门禁因未解决 P0 判 BLOCK。

回归：`check:defect-lifecycle` 14/14、第六阶段及前置测试 94/94、
`gate-unit` 19/19、`evidence-unit` 26/26、`flow-unit` 17/17。

## 9. 如实记录的遗留

- **全新 CI Runner 验证**：本会话在现有工作区完成上述测试与 CLI 冒烟；
  「从零 clone → 全新 runner 全绿」仍沿用 5D 文档的记录，未声称已实测。
- 当前仓库缺 `specs/`、`docs/requirements/index.json`、1.8.1 用例表与已知问题清单等
  基线夹具；本次补齐了 `coverage.mjs` 的治理快照兜底，使发布门禁可跑到判定，
  但完整基线数据需要在真实 CI 环境按 `req:index` / `table:build` 生成，未在此造假填充。
- `quality-input.json` 的人工输入（P1 审批、规则口径、Flaky 名单）必须由人填写并留
  role + reason；脚本不会替人生成审批结论。
- 实时 Vision（第四阶段遗留）默认关闭，按 `QA_VISION_LIVE` 开关启用；失败降级 unresolved，
  不会把「看不懂截图」当成产品通过。
