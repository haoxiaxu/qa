# 需求治理产物（第五阶段）

本目录是需求版本、变更、资产状态与回归计划的**入库事实源**。不放 `reports/`，因为
`reports/` 在本仓库被 `.gitignore` 忽略，放进去会导致历史版本静默丢失。

```
versions/<versionId>/        需求版本快照（只读；同内容重复导入不新增版本）
  manifest.json               版本元数据 + 三种哈希 + 文件清单
  document.json               原文块与图片绑定
  index.json                  需求与范围排除
  rules.json                  业务规则
  evidence.json               多模态证据
changes/<changeId>/          变更分析
  change-manifest.json        变化类型、业务结论、依据、审核结论
  impact-graph.json           影响关系图（每条边带来源字段）
  需求变更影响分析.xlsx        人工审核表
  change-report.md            摘要
assets/                      资产治理
  asset-status.json           资产状态 + 状态变更历史
  asset-graph.json            生成状态时使用的影响图
  测试资产健康度.xlsx          人工审核表
  reuse-suggestions.json      复用建议与人工结论
  asset-decisions.json        审核决定留档
regressions/<planId>/        回归编排
  regression-plan.json        选择、风险、范围、审批指纹
  回归测试计划.xlsx            人工审批表
  regression-history.json     每次执行与计划范围的差异
```

## 已入库基线

`versions/1.8.1/` 取自任务 `reports/workflows/20261210120707-reset181`
（人工依据 1.8.1 文档生成的 154 条需求设计稿）。该任务没有 `rules.json` / `evidence.json`，
所以这份基线只冻结了**需求原文与需求索引**，规则与证据为空；`manifest.complete`
只表示需求索引完整，不表示规则/证据已冻结。等 1.8.1 走完正式生成流程后，可用
`--label rev2` 建立带规则/证据的新快照，旧快照保留。

## 使用约束

- 版本不可覆盖；同版本号内容不同必须用 `--label` 建新快照；
- 变更结论、资产状态、回归计划都必须人工签署后才生效；
- 失效资产（OBSOLETE / UNMAPPED / BLOCKED / DUPLICATE）不得进入正式回归集；
- 回归执行只通过 `qa:continue --task <任务> --regression <计划编号>`，不建第二套入口；
- 目录可用 `QA_GOVERNANCE_ROOT` 指向其他位置（测试使用临时目录，不污染本目录）。
