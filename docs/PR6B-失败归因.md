# PR 6B：失败智能归因与重复缺陷识别

## 目的

6A 保证「失败记录没被改过」，6B 回答「这次失败到底是谁的问题、是不是同一个缺陷、
是不是不稳定用例」。核心模块 `scripts/workflow/failure-triage.mjs`。

## B1/B2：八类归因与证据驱动

分类：`PRODUCT / AUTOMATION / TEST_CASE / ENVIRONMENT / TEST_DATA / DEPENDENCY / FLAKY / UNKNOWN`。

判定输入不是错误文本一项，而是 `collectFailureFacts` 从批次目录里实读的现场：
实际错误、断言内容（expected/received）、页面 URL、DOM/页面快照、Console 日志、
Network 请求、API 响应状态、Playwright trace、前置检查结果与历史执行记录。
每条失败输出 `failureId / caseId / runId / classification / confidence / reason /
evidenceRefs / missingEvidence / relatedDefectIds / suggestedAction / humanDecision`，
另附关联需求、业务规则、场景、断言编号、失败指纹、历史出现次数、是否重复/疑似 Flaky。

判定优先级（先排除「产品之外」的原因，最后才允许认定 PRODUCT）：

1. 前置检查阻塞 → `TEST_DATA` 或 `ENVIRONMENT`；
2. Network/Console 的断连、超时、502/503/504 → `ENVIRONMENT`，外部依赖特征 → `DEPENDENCY`；
3. API 错误状态 → `DEPENDENCY`；
4. 数据/样本/记录缺失 → `TEST_DATA`；
5. 定位器/严格模式/等待形态 → `AUTOMATION`；
6. 弱断言、能力缺口、断言定义异常 → `TEST_CASE`；
7. 多次混合结果且环境/数据未变 → `FLAKY`；
8. **证据齐全且现场干净**（错误 + 断言 + URL/DOM + 截图，无 Console/Network/API 异常）
   才允许 `PRODUCT`；
9. 其余一律 `UNKNOWN`。

硬约束落地：没有证据不能认定 PRODUCT；缺环境/数据/外部依赖时不能判产品通过；
置信度 < 0.6 或 UNKNOWN 时 `humanDecision.required=true`；
UNKNOWN 的 `relatedDefectIds` 为空，绝不自动归入已知缺陷；
人工通过 `triage:review` 推翻分类必须给 `--role` 与 `--note`，
`aiClassification`、`aiSuggestion` 与 `decisionHistory` 全部保留。

## B3：失败指纹与聚类

`failureFingerprint = sha256(归一化错误 + 页面/接口 + 失败动作 + 断言类型 + 业务规则集合)`，
`businessKey = 页面|规则集合`。归一化去掉 ANSI、时间戳、长数字、URL 查询与多余空白。

- 相同缺陷跨批次 → 同指纹同业务键 → 同一聚类；
- 不同页面/不同业务规则即使报错文本相似 → 指纹不同，不合并；
- 同一用例的不同故障（错误骨架不同）→ 不同聚类；
- `triage:split` 允许人工拆分，原聚类 `history` 与 `humanSplit` 留痕，不静默覆盖；
- `failure-clusters.json` 单独保存 `history` 全量关系记录。

## B4：Flaky 识别

`detectFlaky` 的口径固定：**至少 3 次独立执行 + PASS/FAIL 混合 + 环境指纹未变 + 测试数据引用未变**。
同时记录超时/网络/异步等待迹象。单次失败不判；重跑成功不删除第一次失败记录
（本模块只读历史，从不删记录）；环境或数据变化时不判 Flaky 并写明原因。

## B5：报告

`failure-triage.json`、`failure-clusters.json`、`failure-triage.xlsx`、`failure-triage.md`。
Excel 由 `scripts/workflow/quality_xlsx.py` 生成（4 sheet：失败归因 / 失败聚类 / 不稳定用例 / 说明），
人工审核列留空等待填写。报告列覆盖用例编号、批次、分类、错误摘要、关联需求/规则、
证据编号、历史出现次数、重复缺陷、疑似 Flaky、AI 建议、人工审核结论。

## 命令

```bash
npm run triage:run    -- --task <任务号> [--run <runId>]
npm run triage:review -- --task <任务号> --failure <runId:caseId> --classification AUTOMATION --role QA-值班 --note "原因"
npm run triage:split  -- --task <任务号> --cluster <聚类> --failures <id,id> --role QA-值班 --note "原因"
npm run check:failure-triage
```

## 验收（9 项）

跨批次关联 / 不同业务问题不合并 / 产品与定位问题区分 / 环境与数据故障区分 /
证据不足 UNKNOWN / 单次失败不判 Flaky / 多次交替识别 / 环境或数据变化不判 Flaky /
人工改归因与拆聚类保留历史 / 四类报告字段齐全 / 指纹口径。

## 边界

AI 只提出分类建议，不自动关闭缺陷、不改正式断言、不删除历史失败记录。
证据文件按批次目录实读；批次级日志只有明确提到该用例时才进入该用例的现场事实，避免跨用例串证据。
