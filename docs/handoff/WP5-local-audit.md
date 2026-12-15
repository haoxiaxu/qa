# WP5 阶段一：本地代码审计与真实流程确认

- 日期：2026-12-15
- 分支：`feat/site-inventory-wp4cde-from-wp4b`
- HEAD：`1e890b6`（已包含任务书要求的 `91b0edb`、`1e890b6`，未做 pull / reset / 切分支）
- 远程：`origin = https://github.com/haoxiaxu/qa.git`
- 审计方式：读设计文档 + 读源码 + **在真实产物上实跑**（`versions/1.8.1` 快照 × 任务 `20261210120707-reset181`），不只对照文档
- 原则：只读审计，未修改任何生产代码；探针脚本写在会话工作区，不入库

## 〇、开始前检查结果

| 项 | 结果 |
| --- | --- |
| `git branch --show-current` | `feat/site-inventory-wp4cde-from-wp4b` |
| `git log -5 --oneline` | `1e890b6` / `91b0edb` / `a30778d` / `f99e267` / `352b632` |
| 两个必需提交 | `91b0edb`、`1e890b6` 均存在（`git cat-file -t` = commit） |
| `git status --short` | ` M playwright.config.ts`、` M src/fixtures/api.ts`（已保留，未提交、未回滚） |

**未提交修改需要项目负责人确认**：两个文件的改动 **全部是注释删除**（`4 insertions(+), 15 deletions(-)`，无一行逻辑变化），删掉的是 `playwright.config.ts` 的运行档位/trace 体积收敛依据、`src/fixtures/api.ts` 的 BASE_URL 单一来源与 mysql CLI 定位理由。与 WP5 无关，看起来像误操作。按要求原样保留，不擅自 checkout。

## 一、修改前自检基线（全绿）

| 命令 | 结果 |
| --- | --- |
| `npm run check:change` | 10 tests / 10 pass / 0 fail |
| `npm run check:assets` | 5 / 5 / 0 |
| `npm run check:regression` | 11 / 11 / 0 |
| `npm run check:remediation` | 6 / 6 / 0 |
| `npm run check:workflow` | 93 / 93 / 0 |
| `npm run check:agents` | 6 / 6 / 0 |
| `npm run site:typecheck` | exit 0 |

任务书要求的 8 条命令在 `package.json` 中全部存在。`qa:check` 结果见文末补记。

## 二、已有能力（确认可用）

1. **主流程完整可用**：`qa:start` → `review.xlsx` → `qa:continue --approved`。`engine.mjs` 状态机 `IMPORTED → SCOPED → RULED → PLANNED → AWAITING_REVIEW → APPROVED → EXECUTING → SYNCING`（+ `REVISING / REPAIRING / RETESTING / AWAITING_DESIGN / FAILED`）齐全。
2. **人工审核是真门禁**：审批时冻结 `tableHash`、`runtimeHash`、`projectHash`、`executionPolicy`、`targetHash` 与 `models`（`engine.mjs:1683-1703`）；执行前逐项复验（`1706-1711`），任一变化即拒绝执行。`review.xlsx` 复制为 `approved.xlsx`，执行只取 `task.approval.models`。
3. **回归计划已接入执行链**：`qa:continue --regression` 会 `loadRegressionPlan` + `assertPlanExecutable`（`engine.mjs:1565-1571`、`1713-1722`），执行后 `recordRegressionRun` 并对少跑/多跑/跑了被排除用例写 `regression-mismatch.json`（`1727-1743`）。**不需要新建执行入口。**
4. **需求版本快照可用**：`versions/1.8.1/` 已入库（manifest + document + index + rules + evidence），三种哈希（`sourceDocumentHash` / `contentHash` / `files{}`）与 `verifyVersion` 实跑通过；同内容重复导入返回 `created:false`，同版本号内容不同直接拒绝。
5. **差异引擎、影响图、资产治理、回归编排的算法层可运行**：`detectChanges` / `buildImpactGraph` / `evaluateAssets` / `buildRegressionPlan` 均为纯函数，单测覆盖到位（32 项全绿），能在真实快照上跑出结果（见下节实测数据）。
6. **WP4 站点测试资产齐备**：`site:wp4a-list` ~ `site:wp4e-role` 执行器 + coverage/verify 脚本 + `config/site/pages.json`，`site:typecheck` 通过。
7. **AI 网关当前可用**：任务 `20261211014839-710a1869` 曾因 `401 Invalid token` FAILED；本次实测 `POST /chat/completions` 返回 **200**，模型 `deepseek-v4-1-flash-261017`。阶段二重跑 `qa:start` 的前置条件已具备。

## 三、尚未实现 / 未接入业务流程的能力

| 能力 | 现状 |
| --- | --- |
| 首次基线回归 | `regression:plan` 强制 `--change`，无基线模式（P7） |
| 基线资产状态 | `asset:report` 强制 `--change`，从未产出 `asset-status.json`（P7） |
| 基线完整性检查 | 只有 `manifest.complete` 单一布尔，快照完整性与业务基线完整性未分离（P2） |
| 需求→规则→场景→用例追溯 | 1.8.1 快照 `rules.json` / `evidence.json` 为空，链路第一段就断（P2、P3） |
| WP4 routeId ↔ 需求关联 | 无任何产物，`config/site/pages.json` 与需求侧无连接 |
| 角色权限预期矩阵 | 无文件；WP4-E 的 5 条 BLOCKED 仍只是观测 |
| 按需求版本汇总的回归报告 | 现有 `quality:report` 面向 defect/triage，不含需求版本维度 |
| 治理产物落地 | `docs/requirement-governance/` 下**只有 `versions/`**，`changes/`、`assets/`、`regressions/` 三个目录都不存在（P1） |

## 四、已发现的实际问题

### P1 治理三件套从未在真实数据上跑过（范围性事实）

`docs/requirement-governance/` 实有文件只有 `README.md` + `versions/1.8.1/{manifest,document,index,rules,evidence}.json`。PR5A 的 `change:diff`、PR5B 的 `asset:report`、PR5C 的 `regression:plan` 至今**只有单测夹具验证，没有一次真实产物**。所以「已实现」的准确说法是：算法可用，业务未接通。

### P2 现有 1.8.1 基线不是正式基线

`reports/workflows/20261210120707-reset181/task.json` 原文：

> `"state": "DESIGN_REVIEW"`，`"note": "模型网关 401，本任务为人工依据 1.8.1 需求文档生成的用例设计稿；不是 qa:start 产物，请勿直接 qa:continue --approved。"`

实测快照：需求 154 条、原文块 366 个、**规则 0 条、证据 0 条**，`manifest.complete = true`。任务书的判断成立：`complete=true` 只代表需求索引非空（`requirement-versions.mjs:145`、`200`），不代表规则/证据已冻结。这份快照可以作为「需求原文基线」，**不能**作为回归依据。

另：失败任务 `20261211014839-710a1869` 的 `version` 写的是 `1.8.0`（源文档 `科创成果转化集市研发项目1.8.docx`），与产品版本 v1.8.2、需求版本 1.8.1 是三个不同概念，印证任务书的提醒。

### P3 影响图在真实产物上「0 断裂但结构空心」（最严重）

用 `versions/1.8.1` + `reset181` 实跑 `buildImpactGraph`：

```
counts: { nodes: 1219, edges: 943, broken: 0 }
nodeTypes: { documentBlock: 366, requirement: 154, testCase: 165,
             expected: 496, assertion: 37, scenario: 1 }
relations: { covers: 208, instantiatedBy: 165, expects: 496,
             assertedBy: 37, interpretedBy: 37 }
```

四处空心，且**都不产生 broken 记录**：

1. **场景 22 个塌成 1 个，且 key 是 `undefined`**。`impact-graph.mjs:115` 读 `scenario.id`，而 `reset181/plan.json` 的字段名是 `scenarioId`（实测 `scenarioIdFields = [scenarioId, section, module, reqs, caseIds, checks]`）。165 条 `instantiatedBy` 全部指向 `scenario:undefined`。
2. **rule / evidence 节点 0 个**：快照里本来就是空的（P2）。
3. **`specifies` 边 0 条**：154 条需求**全部没有 `blockId`**（实测 `requirementWithBlockId = 0`），366 个原文块与需求之间没有任何边。
4. **pageObject / oracle / action / ref 节点 0 个**：`assertion → oracle`、`action → pageObject` 边全缺。

**后果（已实测）**：`impactOfChanges` 的 `complete = !reasons.length && graphBroken.length === 0`（`impact-graph.mjs:407`）。对 154 条需求逐条构造内存态 MODIFIED 变更跑一遍：

```
total 154 | completeTrue 8 | completeFalse 146
impactsWithoutRules 154 | distinctScenarioIdsReached ["undefined"]
```

即：**有 8 条需求会被判「影响关系完整」**，从而允许 `regression-planner` 把范围收到 `TARGETED`——而它们实际上没有规则、没有真实场景、没有原文块支撑。这与 PR5A「图中存在任意断裂时所有影响结论 `complete=false`」的设计意图相反：缺边不报错，只报「引用了不存在的东西」，所以「什么都没有」反而最安全。这是必须在阶段三修掉的判定漏洞。

（146 条 `complete=false` 的原因是 `用例 X 没有断言`，属于 P4 的副作用，不是真正的追溯判定。）

### P4 治理侧读的是设计稿用例集，不是可执行用例集

`governance-load.mjs:27-29` 优先 `models.json`，缺失才退 `models-executable.json`。实测：

| 文件 | 用例数 | 有 `assert.type` |
| --- | --- | --- |
| `models.json` | 165 | 37 |
| `models-executable.json` | 37 | 37 |

后果：资产治理与回归计划会对 **128 条不可执行的设计稿用例**给出 `ACTIVE` / 选中结论；而 `engine.mjs:1712` 执行时用的是 `task.approval.models`，`1717-1718` 一旦发现计划内用例不在已批准表中就直接抛错。计划与执行会用两套用例集。

### P5 `coverage-map.json` 形状不兼容

`reset181/coverage-map.json` 是旧形状 `{version, requirementCount, covered, uncovered, byRequirement, byCase}`（`byCase` 是 165 长度的数组）；而 `trace.mjs:85` 的 `buildCoverageMap` 产出 `{schemaVersion, cases: {<caseId>: {scenarioId, assertType, executionMode, expected}}}`。`impact-graph.mjs:175` 读 `coverageMap?.cases` → `undefined` → 退回 `plan.scenarios[].caseIds`，又撞上 P3 的 `scenario.id`，最终全部挂到 `scenario:undefined`。两条路径都失效。

### P6 PR5B 与 PR5C 对 `NEEDS_REVIEW` 的执行资格不一致（任务书要求核对，已确认不一致）

- `asset-governance.mjs:509-513`：`regressionEligible()` **只返回 `ACTIVE`**，注释写「只有 ACTIVE 资产允许进入正式回归集」。
- `regression-planner.mjs:24`：`ELIGIBLE = ['ACTIVE','NEEDS_REVIEW']`，`NEEDS_REVIEW` **可以被选中**，只进 `pendingReviewCaseIds` / `assertionReviewCaseIds`。
- 复核门槛只有「整体一条审批意见」：`regression-planner.mjs:417-419` 在 `pendingReviewCaseIds` 非空时要求 `--note` 非空，**没有逐用例的复核结论与历史记录**。

与任务书「`NEEDS_REVIEW` 必须经过明确人工复核，不能静默执行」不符：当前一句笼统 note 就能放行任意多条待复核用例。需要在阶段三统一口径（建议：`NEEDS_REVIEW` 只有在资产审核表里留下逐条「确认有效」结论后才进入 `regressionEligible`，planner 复用同一判定，不新增状态）。

### P7 首次基线无法生成资产状态与回归计划（链路级阻塞）

- `asset-cli.mjs:37`：`if (!options.change) throw new Error('请传 --change <变更编号>')`。
- `regression-cli.mjs:51-52`：强制 `--change` + `--task`；`55-60` 还要求 `asset-status.json` 已存在且 `store.versionId === change.manifest.to.versionId`。
- `evaluateAssets` 本身支持 `changeManifest = null`（`asset-governance.mjs:183-185`），**能力在、CLI 挡住了**。

首次建立基线时没有旧版本、没有 `change-manifest.json`，`asset:report` 与 `regression:plan` 都无法启动。这是阶段四要补的核心缺口，且**必须同时补 asset 侧**，否则 planner 拿不到 `assetStore`。

### P8 计划编号由变更编号派生，基线模式不能复用

`regression-planner.mjs:40`：`planIdOf = (changeId) => 'REG-' + changeId.replace(/^CHG-/, '')`。基线模式需要独立命名（如 `REG-BASELINE-<version>`），不能为了套用现有代码伪造 `CHG-` 编号——任务书已明确禁止。

## 五、下一步最小开发范围

按「先让现有链诚实，再补基线模式」的顺序，不新增框架：

1. **修 P3 / P5（追溯诚实性）**：`impact-graph` 兼容 `scenarioId` 与旧形状 `coverage-map`；需求缺 `blockId`、场景缺规则、用例缺断言时**记入 `broken` 或 `reasons`**，不再让「什么都没有」判成 `complete=true`。
2. **修 P4（用例集口径统一）**：治理侧明确读可执行用例集，或在计划里区分「设计稿 / 可执行」，保证计划内用例一定在 `approved.xlsx` 中。
3. **补基线完整性检查（P2）**：把 `manifest.complete` 拆成 `snapshotComplete`（文件与哈希）与 `baselineComplete`（需求/规则/证据/审核是否足以支撑回归），缺什么列什么，不改 `complete` 字段掩盖缺失。
4. **补基线模式（P7 / P8）**：`asset:report --baseline <版本> --task <任务>` 与 `regression:plan --baseline <版本> --task <任务>`；范围固定 `FULL`，每条用例有选择/排除原因，`planId = REG-BASELINE-<版本>`，审批沿用现有 Excel + `planHash` 机制。
5. **统一 P6 口径**：`NEEDS_REVIEW` 需逐条人工复核结论才具备执行资格，PR5B/PR5C 共用同一函数。
6. **阶段二真实重跑**：网关已恢复，用真实需求文档跑 `qa:start` → 人工改 `review.xlsx` → `qa:continue --approved` → `change:snapshot --label rev2`，得到带规则与证据的正式基线；旧 `1.8.1` 快照保留不覆盖。

## 六、补记：`npm run qa:check --contract`

本轮实跑：**18/24 通过，5 步跳过（不计通过），0 失败**，耗时 359s，与 PR5D 记录的口径一致。跳过项为 catalog / ledger / traceability / data-coupling / case-table，均为仓库当前确实缺夹具，不是把红灯改绿灯。其中 workflow 契约子套件 71 tests / 69 pass / 2 skipped / 0 fail，`typecheck` 通过。

结论：**修改前基线全绿**，后续任何失败都可归因于本次改动。
