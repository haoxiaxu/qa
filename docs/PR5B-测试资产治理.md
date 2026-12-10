# PR 5B：测试资产生命周期治理

## 目的

需求变化之后，最危险的不是「少测了一条」，而是「旧用例看起来还在，实际已经验不到任何东西」。
本 PR 把规则、场景、用例、断言、页面对象、元素都纳入同一套状态机，状态由关系计算：

- 需求删除 → 规则 `OBSOLETE`，依赖它的用例 `OBSOLETE`；
- 需求业务条件/预期/证据变化 → 规则 `NEEDS_REVIEW`，用例 `NEEDS_REVIEW`；
- 断言解释器、元素、动作不存在 → 断言 `OBSOLETE` / `UNMAPPED`；
- 缺能力/环境 → `BLOCKED`；
- 没有场景来源 → `UNMAPPED`；
- 签名完全一致 → `DUPLICATE`。

判定不看标题，只看规则、预期、断言、动作、元素、证据与需求的真实关系。

## 1. 资产状态（B1）

```json
{
  "schemaVersion": 1,
  "versionId": "1.9.0",
  "assets": {
    "testCase:AI-001": {
      "key": "testCase:AI-001", "id": "AI-001", "type": "testCase",
      "status": "NEEDS_REVIEW", "reason": "用例依赖的规则需要复核，预期结果可能已失效",
      "updatedAt": "2026-12-10T...", "requirementId": "REQ-181-321-01",
      "ruleIds": ["RULE-01"], "scenarioIds": ["SCN-01"],
      "duplicateOf": [], "nearDuplicates": [], "reuseOf": [], "review": {}
    }
  },
  "history": [
    { "at": "...", "key": "testCase:AI-001", "from": "ACTIVE", "to": "NEEDS_REVIEW", "reason": "...", "actor": "system" }
  ]
}
```

- 六种状态：`ACTIVE / NEEDS_REVIEW / OBSOLETE / DUPLICATE / BLOCKED / UNMAPPED`；
- `setStatus` 强制要求原因；状态变化才追加历史，历史只追加不覆盖；
- 人工复核可以覆盖为 `OBSOLETE` / `ACTIVE` / `NEEDS_REVIEW`，同样写入原因与时间；
- `regressionEligible()` 只返回 `ACTIVE` 资产，失效资产不可能被回归计划悄悄带上。

## 2. 失效识别（B2）

逐项检查（缺一不可）：

| 检查 | 依据 | 结果 |
| --- | --- | --- |
| 原用例是否仍验证旧规则 | 需求变更 + 规则状态 | 规则 `OBSOLETE` → 用例 `OBSOLETE` |
| 预期结果是否失效 | 规则 `NEEDS_REVIEW` | 用例 `NEEDS_REVIEW` |
| 断言是否引用已删除字段 | 元素注册表 `UI_REFS` | 断言/用例 `UNMAPPED` |
| Action 是否还存在 | 动作契约 `UI_ACTION_NAMES` | 断言/用例 `UNMAPPED` |
| Ref 是否变化 | 元素注册表 | `UNMAPPED` |
| 页面对象是否仍适用 | 能力目录 | `UNMAPPED` |
| 测试数据是否仍有效 | 调用方传入 `dataChecks` | `NEEDS_REVIEW` |
| 图片证据是否过期 | `EVIDENCE_CHANGED` | 规则 `NEEDS_REVIEW` |

上一版有、本版不再出现的规则与用例也会被重新评估：需求被删 → `OBSOLETE`；
其余 → `UNMAPPED`。这样「删需求后旧用例消失」不会变成「没有失效资产」。

## 3. 重复识别（B3）

签名口径：

- 规则：`条件 + 预期结果`（格式归一）；
- 场景：`规则集合 + 需求集合`；
- 用例：`断言类型 + 步骤(动作+参数) + 预期(元素/谓词/值) + 规则归属`；
- 断言：整份断言规格 + 预期检查（含参数与值）。

输出两类：

- `trueDuplicates`：签名完全一致，给出「保留 A、合并其余」的建议；
- `nearDuplicates`：步骤接近但预期/规则不同，`equivalent:false`，**不得合并**。

技术类/服务类成果意向就是后者：步骤接近，分流结果不同。系统只提示相似度与差异原因，
不会自动删除或合并任何资产。`asset-status.json` 同时保留 `duplicateOf` 与 `nearDuplicates`。

## 4. 复用机制（B4）

对每条新增需求先检索历史资产（同模块、相似度 ≥ 0.35）：

- 可复用规则/场景/用例，附带需要调整的前置条件与预期结果；
- 不可复用项写明原因：`OBSOLETE`、`UNMAPPED`、`BLOCKED`、跨模块页面定位不适用等；
- 原资产保持不变；接受复用只登记 `newVersion = <assetId>@reuse-<newRequirementId>` 与
  `basedOn`、`linkedRequirement`，由后续生成流程创建真正的新资产；
- 拒绝复用必须写原因，拒绝记录留档；
- 复用必须人工确认，未确认的 `approval=pending` 不进入回归。

## 5. 健康度工作表（B5）

`assets/测试资产健康度.xlsx`：

- 「测试资产健康度」：资产编号、类型、当前状态、原始需求、最近更新时间、失效原因、
  重复资产、复用建议、影响范围、人工审核结论、审核意见、历史状态变更、追溯来源；
- 「重复资产建议」：类型、A、B、相似度、是否等价、判定依据、建议动作、人工结论；
- 「复用建议」：新需求、可复用资产、需调整的前置条件/预期、不可复用原因、人工结论；
- 「说明」：状态口径、复用口径、禁止事项。

签署硬约束：

- 每一条资产都必须有结论；
- `确认失效` / `确认有效` / `待确认` 必须写理由；
- 同一需求的复用结论必须一致；拒绝复用必须写原因；
- 审核表不能改资产编号（找不到即报错）。

## 6. 指标（B6）

| 指标 | 公式 | 缺测处理 |
| --- | --- | --- |
| `activeAssetRate` | ACTIVE 资产数 / 全部资产数 | 无资产返回 null |
| `obsoleteAssetRate` | OBSOLETE 资产数 / 全部资产数 | 无资产返回 null |
| `duplicateAssetRate` | DUPLICATE 资产数 / 全部资产数 | 无资产返回 null |
| `staleAssertionRate` | OBSOLETE/UNMAPPED 断言数 / 全部断言数 | 无断言返回 null |
| `reusableAssetRate` | ACTIVE 复用候选数 / 全部复用候选数 | 无新需求/候选返回 null |
| `assetTraceabilityRate` | 有场景与规则来源的用例资产数 / 全部用例资产数 | 无用例返回 null |
| `approvedReuseRate` | 已批准复用建议数 / 提出的复用建议数 | 无建议返回 null |

全部由 `asset-status.json` 与影响图计算，模型不参与打分。

## 7. 命令

```bash
npm run asset:report  -- --change CHG-1.8.1-1.9.0 --task <新版本任务> --previous-task <旧版本任务>
npm run asset:review  -- [--workbook docs/requirement-governance/assets/测试资产健康度.xlsx]
npm run asset:metrics -- --change CHG-1.8.1-1.9.0
```

`--previous-task` 用于识别上一版遗留用例；不传时只能评估当前版本用例，报告不会假装
历史资产已经检查过。

## 8. 验收对照

| 验收项 | 测试 |
| --- | --- |
| 删除需求后的用例识别 | B2：`AI-900` → `OBSOLETE` |
| 旧规则被新规则替代 | B2：`RULE-01` → `NEEDS_REVIEW` |
| 同一规则重复用例 | B3：克隆用例 → `DUPLICATE` |
| 相似但预期不同不合并 | B3：`nearDuplicates.equivalent=false` |
| 断言引用失效 | B2：元素/动作不存在 → `UNMAPPED` |
| 页面能力变更 | B2：页面目录移除 → `UNMAPPED` |
| 复用保留历史版本 | B4：`versions[].basedOn`，原资产状态不变 |
| 人工拒绝复用 | B4：拒绝必须写原因，`versions=[]` |
| 失效资产不能进入回归集 | B5：`regressionEligible` 不含失效资产 |

## 9. 边界

- `dataChecks` 由调用方提供；系统不连接业务库判断测试数据是否过期。
- 复用只生成计划与新版本号，不生成正式用例；正式用例仍走 `qa:start` 流程与人工审核。
- 重复检测的用例签名包含规则归属；没有 `coverage-map.json` 的旧任务会退化为
  「步骤+预期一致即重复」，报告会保留这一事实，供人工复核。
- 资产状态文件按版本覆盖当前视图，历史追加在同一 `history` 数组中；需要逐版本对照时
  以 `asset-decisions.json` 与 `history` 为准。
