# PR 5D：第五阶段遗留整改

> 前置：第六阶段功能开发开始前完成。本 PR 不新增产品功能，只修复第五阶段遗留缺口。

## 1. 自检链恢复（最重要）

**问题**：`4d0ffd0` 切到 1.8 三页面口径时删除了 `docs/requirements/index.json`、`specs/`、
1.8.1 用例表与两份台账，但静态自检链没有跟着迁移。结果 `npm run qa:check` 在
**第 1 步 catalog** 就中止，后面 23 步（台账、追溯、断言强度、门禁单测、评测自测）全部跑不到。

**整改**：引入「跳过」语义，既不伪造通过，也不让缺夹具挡死整条链。

| 缺口 | 处理 | 退出码 |
| --- | --- | --- |
| `check-catalog` 缺旧索引 | 回退 `docs/requirement-governance/versions/<版本>/index.json`（结构相同） | — |
| 用例清单为空 | 覆盖核对无意义，记跳过 | 3 |
| `validate-ledger` 的 `specs/` 不存在 | 跳过 spec 侧调用扫描，台账 JSON 仍照常校验 | — |
| 一份台账都没建立 | 记跳过（发布门禁仍会因无台账拒绝） | 3 |
| `check-traceability` 缺索引 | `scripts/lib/trace.mjs` 的 `loadRequirementIndex` 兜底治理快照；无可追溯用例记跳过 | 3 |
| `check-data-coupling` 读不到表且无 spec | 记跳过 | 3 |
| `case-table` 步骤 | 只认运行时表 `测试用例表-<版本>-*.xlsx`；没有记跳过，有则显式 `--file` 传入 | 3 |

`qa-check.mjs` 把退出码 3 单列为 `— 跳过（输入缺失，不计通过）`，最终汇总写明
`N 步跳过（不计通过）`；硬失败仍立即中止。

**实测**：`node scripts/qa-check.mjs` 从「第 1 步中止」变为 **18/24 通过、5 步跳过、0 失败**，
完整跑到 `typecheck`。5 个跳过是 catalog / ledger / traceability / data-coupling / case-table，
均为当前仓库确实缺少夹具的步骤，不是把红灯改成绿灯。

## 2. 公共等待函数影响面自动推导

**问题**：`--shared waitFunctions` 不传 `caseIds` 时，计划只记「影响面无法确定」却**选 0 条用例**，
`incomplete` 抬到 EXPANDED 也扩不到等待函数真正影响的用例上。

**整改**：`regression-planner.mjs` 在缺少逐用例映射时按 **全部 UI 用例** 保守扩大，
同时保留 `incomplete` 标记与 `incompleteReasons`（范围扩大了，但影响面仍无法精确证明）。
不改 5C 的「范围只能升不能降」口径。

## 3. 测试数据有效性自动推导

**问题**：`evaluateAssets` 的 `dataChecks` 只能由调用方提供，`asset-cli` 从未传，
「测试数据失效 → NEEDS_REVIEW」这条资产状态实际不触发。

**整改**：新增纯函数 `dataChecksFromRuns(runs)`（`asset-governance.mjs`），从任务各批次
`normalized-results.json` 的 `BLOCKED` 结果推导；`asset-cli report` 默认调用，
仍可用 `--data-checks <json>` 覆盖。只认与数据/样本/记录/fixture 有关的阻塞，
账号/TOKEN/登录阻塞一律不算数据失效，避免把环境缺口从治理视图里抹掉。

## 4. 尚未闭环的前置项（如实记录）

- **全新 CI Runner 验证**：本会话只能在现有工作区跑 `qa:check` 与各 PR 单测；
  `.github/workflows` 的离线评测与静态检查已存在，但「全新 runner 上从零 clone 后全绿」
  尚未实测。第六阶段各 PR 的 CI 步骤会补上，但本条不声称已验证。
- 治理快照 `versions/1.8.1` 的 `rules.json` / `evidence.json` 仍为空（154 需求、规则与证据未拆），
  这是需要真实文档解析与人工复核的独立迁移，不在本 PR 造假数据补齐。

## 5. 验收

`npm run check:remediation`（`scripts/tests/quality-remediation.test.mjs`）6 项：
自检链不中止 / 跳过不计通过 / 治理快照兜底 / 等待函数扩大范围 / 数据类阻塞计入 / 环境类阻塞排除。
另有 `npm run qa:check`、`check:workflow`、`check:regression`、`check:assets`、`check:agents` 回归通过。
