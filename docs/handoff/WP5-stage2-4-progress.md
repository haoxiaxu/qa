# WP5 阶段二～四进展与交接

> 续接 `WP5-local-audit.md`（阶段一审计）。本文件记录阶段二被外部配额阻塞期间的实际进展、
> 已提交的代码、真实数据实跑结果，以及精确的续跑指引。
>
> 分支：`feat/site-inventory-wp4cde-from-wp4b`　远程：`https://github.com/haoxiaxu/qa.git`
> 记录时间：2026-12-15
>
> **2026-12-16 更新**：WP5.1（正式基线审批与回归执行链路加固）已交付，
> 见 `WP5.1-approval-lifecycle.md`。本文的配额阻塞与续跑指引仍然有效，
> 但续跑链路新增 approve-only 暂停点，以 WP5.1 文档第十二节为准。

## 一、当前状态

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| ① 本地审计 | 已交付 | `WP5-local-audit.md`，提交 `e853271` |
| ② 打通正式需求基线 | **被外部阻塞** | 真实 `qa:start` 跑到证据解析 57/61，规则阶段全线 429 |
| ③ 需求↔用例追溯 | 代码已交付，未端到端验收 | 追溯空心已修（`a3a5e0e`）；执行资格口径已统一（`9fd45ba`） |
| ④ 首次全量基线回归 | 代码已交付，真实数据上按设计拒绝 | 基线不完整时拒绝出计划，已实跑验证 |
| ⑤～⑧ | 未开始 | 依赖阶段②产出正式基线 |

**唯一硬阻塞（需人工在控制台处理，代码无法绕过）**

火山方舟账号 `2135610045` 触发 `429 SetLimitExceeded`：

```
Your account [2135610045] has reached the set usage limit for the
[deepseek-v4-1-flash] model, and the model service has been paused.
To continue using this model, please visit the Model Activation page
to adjust or close the "Safe Experience Mode"
```

该账号在 ARK 上只开通了 2 个模型，两个都已探明被同一限额拦住：

| 模型 | 文本 | 图片 |
| --- | --- | --- |
| `deepseek-v4-1-flash-261017` | 曾可用，现 429 | HTTP 200 但 content 恒空，不可用 |
| `deepseek-v4-1-flash-260910` | 现 429 | 曾验证可用（真实 OCR） |

其余 21 个候选模型全部 `ModelNotOpen` / `InvalidEndpointOrModel.NotFound`。
处理入口：火山方舟控制台 → 模型开通 → 调整或关闭「安全体验模式」。

## 二、本轮已解决的问题

### P3 / P5　影响图把「什么都没有」判成「追溯完整」（已提交 `a3a5e0e`）

`buildImpactGraph` 在 `versions/1.8.1` × `reset181` 上原本给出
`nodes 1219 / edges 943 / broken 0`，看着干净，实际：

- 22 个场景塌成 1 个 `key=undefined` 的节点（`impact-graph.mjs` 读 `scenario.id`，
  而人工设计稿 `plan.json` 用 `scenarioId`）；
- rule / evidence / pageObject / oracle / action 节点全为 0；
- 154 条需求全部无 `blockId`，`specifies` 边 0 条。

根因是 `complete = !reasons.length && graphBroken.length === 0`，而「缺边」不产生 broken，
只有「引用了不存在的东西」才产生——于是越空越安全。用 `impactOfChanges` 对 154 条需求
逐条构造内存态 MODIFIED 变更，得到 `completeTrue = 8`：8 条需求会被判「影响关系完整」，
从而允许回归范围收到 TARGETED，而它们没有任何规则/真实场景/原文块支撑。

修复后同一份数据的对照：

| 指标 | 修复前 | 修复后 |
| --- | --- | --- |
| 场景节点 | 1（`undefined`） | 22（SCN-3-1-1 … SCN-3-7-1） |
| broken | 0 | 155（154 `MISSING_BLOCK_LINK` + 1 `MISSING_RULES`） |
| `completeTrue`（154 条需求） | 8 | 0 |

### P6　PR5B 与 PR5C 对 NEEDS_REVIEW 的执行资格互相矛盾（已提交 `9fd45ba`）

`asset-governance.regressionEligible()` 只认 ACTIVE，
`regression-planner.ELIGIBLE` 却是 `['ACTIVE','NEEDS_REVIEW']`：
待复核用例能被选进计划，只靠审批时一句整体 note 放行。结果是
「用例依赖的规则需要复核、预期结果可能已失效」的用例被静默执行，
FAIL 了既不是产品缺陷也不是有效回归。统一为 `ELIGIBLE = ['ACTIVE']`。

曾考虑的另一选项「NEEDS_REVIEW 带复核记录仍可选」在现有机制下**不可达**：
`asset-report.mjs:184-186` 里人工选「确认有效」会直接 `setStatus → ACTIVE`，
逐条复核过的资产根本不会停在 NEEDS_REVIEW。

配套新增 `coverageGaps`：受影响却因资产资格不能执行的用例
（`{caseId,status,reason}`）写进 plan、report summary/notes、markdown 独立章节；
审批门禁扩展为「有 coverageGaps 且无 note 不许批准」。
人可以决定这轮先不测它，但不能一句话不说就默认过去。

夹具探针确认这不是臆测：12 条 testCase 资产中 7 条 NEEDS_REVIEW
（AI-001/002/005/006/007/008/009）、5 条 ACTIVE（AI-003/004/010/011/012）。

### P2　`manifest.complete` 被当成「基线可用」（已提交 `9fd45ba`）

`complete` 只表示「需求索引非空」，于是 1.8.1 那份 rules/evidence 全空、
任务状态还是 DESIGN_REVIEW 的人工设计稿也带着 `complete=true`。
不改 `complete` 的语义，而是把两个概念分开：

- `snapshotIntegrity()`：只看文件在不在、哈希对不对，不抛错；
  `verifyVersion` 重构为委托它（错误消息格式不变）。
  顺带修一个真缺陷：原先先调 `readVersion` 把四个文件一次读进来，
  文件缺失时直接抛 ENOENT，「xxx 缺失」这条永远报不出来。
- `baselineCompleteness()`：九类缺口逐条给 `code + count + message`。
  `NO_EVIDENCE` 以「原文块是否真的带图片引用」为准——纯文字需求文档没有图片，
  不该被永久判成不完整基线。

### P7 / P8　首次全量基线回归完全没有（已提交 `9fd45ba`）

- `asset:report --baseline <版本>`：与 `--change` 互斥，同时传直接报错
  （不允许为了套用旧代码去伪造 CHG 编号）；基线之前没有历史资产可复用，
  复用建议只保留已有人工结论的旧建议。
- `regression:plan --baseline <版本>`：范围固定 FULL、风险固定 P0、`changeId` 为空、
  `selectionRules` 只有 `BASELINE_FULL`、每条用例有选择或排除原因、
  无覆盖需求进 `uncoveredRequirements`；计划编号 `REG-BASELINE-<版本>`，
  版本号里的 `+` 落盘成 `-`（Windows 目录名不允许 `+`）。
- 基线不完整时**直接拒绝建计划**，不在半成品基线上出「全量回归」。
- 计划批准后仍由 `qa:continue --regression` 执行，没有第二套执行入口。

### P4　治理层拿设计稿全集当可执行用例（已提交 `7d5d077`）

`governance-load.loadTaskAssets` 优先读 `models.json`（设计稿全集），
而引擎执行的是 `task.approval.models`，计划里出现清单外的用例会在执行前直接抛错。
`change-cli.mjs` 里还抄了一份一模一样的 loader，连这个优先级也一起抄了。

修复：可执行清单优先，同时不丢设计稿信息（新增 `casesSource` /
`designCases` / `nonExecutableCaseIds` / `casesDiverged`，导出 `casesSourceNote()`）；
`change-cli.mjs` 删除重复实现改为复用共享 loader。

真实数据对照（1.8.1 + reset181，清空产物后从零复跑）：

| 指标 | 修复前（models.json 165 条） | 修复后（models-executable.json 37 条） |
| --- | --- | --- |
| 资产总数 | — | 96（ACTIVE 71 / UNMAPPED 20 / DUPLICATE 5） |
| nearDuplicates | 2713 | 360 |
| staleAssertions | 128 | 0 |

原先那 128 条 staleAssertions 正是设计稿差集被当成真实资产统计出来的结果，
与审计文档里 P4 的推断完全对上。

### P11　视觉提示词与校验器契约漂移（已提交 `4044509`）

提示词告诉模型 `kind` 可取 `button|text|field|table|image`，
而 `evidence-validator` 的 `ELEMENT_KINDS` 是
`field/button/text/option/column/row/node/branch/anchor`：
模型照提示词输出 `table`、`image` 一律被判「元素类型不合法」，
另有 6 个合法类型提示词从未提及。任务 `20261215091644-ba65b3ab` 的
`evidence-problems.json` 攒了 105 条问题，其中大量是这种伪问题，真实缺口反被淹没。

改为从校验器导入 `ELEMENT_KINDS` 动态拼提示词（单一来源，不可能再漂），
并补三条硬约束：表格按 column/row 拆、relationships 只能引用 elements 里已出现的 id、
id 唯一且 text 非空。`VISION_PROMPT_VERSION` 升到 `vision@2`。

同时修掉同图重复解析：1.8.1 文档 8 张图对应 61 条证据，最多的 rId11 被引用 10 次，
等于白烧 7 倍以上额度。按 `relationId` 缓存一次真实调用结果，再按块覆写
`blockId` / `sourceFile`；失败结果同样缓存。

## 三、真实数据实跑结果

`npm run change:verify -- --version 1.8.1`

```
snapshotComplete : true
baselineComplete : false
counts           : requirements 154 / rules 0 / rulesConfirmed 0 /
                   evidence 0 / evidenceAnalyzed 0 / documentBlocks 366 /
                   taskState DESIGN_REVIEW
gaps (5)         : NO_RULES
                   REQUIREMENTS_WITHOUT_RULES 154
                   REQUIREMENTS_WITHOUT_BLOCK 154
                   NO_EVIDENCE 27（文档里 27 个原文块带图片引用）
                   NOT_HUMAN_APPROVED
```

`npm run asset:report -- --baseline 1.8.1 --task 20261210120707-reset181` → 跑通，
`docs/requirement-governance/assets/` **首次产生真实产物**（此前该目录不存在，
PR5A/B/C 至今只有单测夹具验证过）。

`npm run regression:plan -- --baseline 1.8.1 --task 20261210120707-reset181` → 退出码 1，
按设计拒绝，逐条列出上述 5 项缺口。没有在不完整基线上产出任何「全量回归计划」。

视觉链路（配额被限之前）：`evidence.json` 61 条中 **57 条 analyzed**、4 条 unresolved
（1 条模型输出 JSON 截断、3 条 429）；`vision-calls.json` 有完整调用审计。
用生产代码路径 `vision-client.createVisionAnalyze` 复测两张图，返回逐字 OCR、
`normalizedOk: true`、打码区域如实报「无法辨认」，耗时 4.6s / 14.2s。
交叉验证：模型描述中的 `zhangsan@js.chinamobile.com` 在 `document.json` 正文出现 0 次，
证明该文字只可能来自图片本身，即模型真的在看图。

## 四、测试结果

| 套件 | 结果 | 备注 |
| --- | --- | --- |
| `check:change` | 10/10 | |
| `check:assets` | 5/5 | |
| `check:regression` | 13/13 | 原 11 项，新增 C1-11、C4-2 |
| `check:remediation` | 6/6 | D2 断言改为更严口径 |
| `check:baseline` | 12/12 | **新增套件**（B1～B12） |
| `check:multimodal` | 19/19 | |
| `check:agents` | 6/6 | |
| `check:workflow` | 93/93 | |
| `check:evidence` | 26/26 | |
| `site:typecheck` | 退出码 0 | |

新增 `npm run check:baseline`（`scripts/tests/governance-baseline.test.mjs`）：
B1 两种完整性分开 / B2 纯文字文档不误报 NO_EVIDENCE / B3 手改与缺文件 /
B4 不完整基线拒绝建计划 / B5 基线计划形状 / B6 执行资格与覆盖缺口 /
B7 无覆盖需求与不可机器校验断言 / B8 审批表不出现伪造 CHG /
B9 落盘后同一套审批门禁（含拒绝路径）/ B10 计划编号 / B11 影响图诚实性 /
B12 用例集加载优先级。

**关于 `check:regression` 原先的 7 项失败**：失败点全部是 `AI-002` / `AI-009`
不再被选中，即旧测试在断言「需求被修改 → 规则待复核的用例仍被静默选进 TARGETED 计划」，
正是任务书要求消除的行为。更新方式不是删断言让它变绿，而是：

- 区分两类关注点——范围/选择逻辑用全 ACTIVE 的 store（否则选不中的原因是资格不足，
  会把范围逻辑的错误掩盖掉），执行资格用真实 store；
- 新增 C1-11：断言「被排除 + 有原因 + 进 pendingReviewCaseIds + 进 coverageGaps +
  复核转 ACTIVE 后同一条变更能正常选中」，并覆盖 OBSOLETE/DUPLICATE/BLOCKED/UNMAPPED；
- 新增 C4-2：有缺口不写审批意见不得批准，且批准后执行清单里仍不能有它；
- D2 的「保守扩大」改为更严的口径：每条受影响 UI 用例都必须被显式交代
  （选中，或排除并记为覆盖缺口），不允许「影响面未知 → 悄悄不管」。

## 五、修改文件清单

| 文件 | 提交 | 变更 |
| --- | --- | --- |
| `docs/handoff/WP5-local-audit.md` | `e853271` | 阶段一审计（新增） |
| `scripts/workflow/impact-graph.mjs` | `a3a5e0e` | `scenarioIdOf()`、`MISSING_BLOCK_LINK`、`MISSING_RULES`、`graph.degraded` 入哈希 |
| `scripts/workflow/evidence/vision-client.mjs` | `4044509` | 提示词从校验器取值、`vision@2`、三条硬约束 |
| `scripts/workflow/evidence/extractor.mjs` | `4044509` | 按 relationId 缓存，去掉同图重复解析 |
| `scripts/workflow/requirement-versions.mjs` | `9fd45ba` | `snapshotIntegrity()`、`baselineCompleteness()`、缺文件不再抛 ENOENT |
| `scripts/workflow/change-cli.mjs` | `9fd45ba` `7d5d077` | `verify` 输出双完整性；删除重复 loader |
| `scripts/workflow/asset-cli.mjs` | `9fd45ba` `7d5d077` | `--baseline` 模式、`baselineReport()`、casesSource |
| `scripts/workflow/regression-planner.mjs` | `9fd45ba` | `ELIGIBLE=['ACTIVE']`、`coverageGaps`、`buildBaselinePlan()`、审批门禁 |
| `scripts/workflow/regression-cli.mjs` | `9fd45ba` `7d5d077` | `plan --baseline`、状态输出、casesSource |
| `scripts/workflow/governance-load.mjs` | `7d5d077` | 可执行清单优先 + 来源可查 + `casesSourceNote()` |
| `scripts/tests/regression-planning.test.mjs` | `9fd45ba` | 按新契约更新，新增 C1-11、C4-2 |
| `scripts/tests/quality-remediation.test.mjs` | `9fd45ba` | D2 改为更严口径 |
| `scripts/tests/governance-baseline.test.mjs` | `9fd45ba` `7d5d077` | 新增（B1～B12） |
| `package.json` | `9fd45ba` | 新增 `check:baseline` |
| `.env`（gitignored，不入库） | — | 新 admin TOKEN；`QA_VISION_LIVE=1`、`QA_VISION_MODEL=deepseek-v4-1-flash-260910`、`QA_VISION_IMAGE_INPUT=1`、`QA_VISION_TIMEOUT_MS=120000`，附 7 行实测依据注释 |

提交序列：`1e890b6`（起始 HEAD）→ `e853271` → `a3a5e0e` → `4044509` → `9fd45ba` → `7d5d077`，
均已推送 `feat/site-inventory-wp4cde-from-wp4b`。未合并 master。

## 六、未解决问题 / 待项目负责人拍板

1. **ARK 配额**（阻塞阶段②及所有后续 AI 阶段）：需在火山方舟控制台调整或关闭
   「安全体验模式」。这是账号级限制，代码侧无法绕过。
2. **两处非本人改动，原样保留未提交**：`playwright.config.ts`、`src/fixtures/api.ts`
   是纯注释删除（4 insertions / 15 deletions，无一行逻辑变化），删掉的是运行档位/trace
   体积收敛依据、BASE_URL 单一来源与 mysql CLI 定位理由。与 WP5 无关、疑似误操作。
   按任务书要求未 checkout、未纳入任何提交，是否恢复请项目负责人决定。
3. **`docs/requirement-governance/assets/` 未入库**：本轮首次生成的真实产物
   （约 4.5MB，含 xlsx / asset-status.json / asset-graph.json）。理由：可由
   `asset:report` 秒级重建，且当前基线未过人工审核，这份健康度报告不代表正式结论。
   `versions/1.8.1/` 是入库的（冻结的需求基线，重建成本高），两者性质不同。
   治理产物是否入库属于仓库策略，请项目负责人决定，未擅自改 `.gitignore`。
4. **4 条 unresolved 图片证据**（EVIDENCE-049/059/060/061，涉及 image9.png、image10.png）
   配额恢复后是否重解析。
5. **105 条 evidence-problems 是否需要在 `vision@2` 下重跑验证**：现有解析结果出自
   `vision@1`，与新提示词不同版；evidence 每条都记 `promptVersion`，可区分。

## 七、续跑指引

配额恢复后，阶段②续跑：

```powershell
cd D:\KEC1.8.2\qa-automation
npm run qa:continue -- --task 20261215091644-ba65b3ab
```

该任务 `state=FAILED`、`resumeStage=SCOPED`，续跑会在 SCOPED 阶段重新执行证据解析
（`directEvidenceExtraction` 由 `directRuleExtraction` 调用）。本轮已加入按
`relationId` 的缓存，61 条证据实际只发约 8 次视觉调用（原先 61 次）。

若不希望重复消耗视觉额度，可先把已解析结果固化成任务目录下的 `image-analyses.json`
（形状见 `evidence/extractor.mjs:50-63`：
`{ "<relationId>": { json:{ocrText,visualDescription,elements,relationships}, confidence, provider, model, promptVersion } }`，
可从现有 `evidence.json` 的 analyzed 条目按 relationId 反推）。
注意现有结果出自 `vision@1`，与当前 `vision@2` 不同版。

阶段②达成验收需要走完：需求解析 → `review.xlsx` 生成 → 人工修改 → 审批 →
`change:snapshot` 版本冻结。人工审核始终是正式执行的前置条件，不可跳过。

冻结出完整基线后，阶段④即可实跑：

```powershell
npm run change:verify    -- --version <新版本>
npm run asset:report     -- --baseline <新版本> --task <任务号>
npm run regression:plan  -- --baseline <新版本> --task <任务号>
```

复现审计数据用的只读探针脚本在会话工作区（不入库）：
`audit-probe.mjs`、`audit-probe2.mjs`、`fixture-probe.mjs`、`vision-realpath.mjs`。
均需在 `D:\KEC1.8.2\qa-automation` 下用 node 运行，且用 `file:///` 绝对 URL
动态 import 项目模块（直接写 Windows 路径会报错）。

## 八、环境副作用备忘

仓库根目录会反复出现 4 字节、内容为 `blat` 的随机 8 字符未跟踪文件
（本轮又清理 2 个，累计 13 个）。经查是 CPython `tempfile` 写权限探针泄漏，
`scripts/lib/python.mjs` 已有文档记载，`.gitignore` 只覆盖了同类的 `openpyxl.*`。
判定为既有环境副作用、非 WP5 范围，且改 `python.mjs` 会危及 WP5 依赖的 xlsx 链路，
故只清理不改代码。因此约定：**所有提交都显式 add 路径，绝不用 `git add -A`**。
