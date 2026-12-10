# PR 3B：Golden Dataset 与离线质量评测 — 交付说明

> 依据：《KEC QA 第三阶段》第三～八节。
> 本文记录**实际交付物与实测结果**。PR 3A 见 `docs/PR3A-规则级追溯与人工审核.md`。

## 一、交付清单

| 交付物 | 位置 |
|---|---|
| Golden Dataset v1（12 个样本） | `eval/datasets/golden-v1/` |
| 离线评测引擎 | `eval/scripts/{evaluate,metrics,normalize}.mjs` |
| 人工基准 | `eval/baselines/approved-v1.json` |
| 评测体系自测（14 条） | `eval/tests/evaluation.test.mjs` |
| 命令 | `npm run qa:eval`、`npm run check:eval` |
| CI 门禁 | `.github/workflows/qa-static.yml`「Golden Dataset 离线评测」 |
| 完整评测报告（交付件） | `docs/评测报告-golden-v1-recorded-v1.md` / `.json`（每次运行的新报告落 `eval/reports/`，不入库） |
| 使用说明 | `eval/README.md` |

## 二、数据集设计

### 目录与职责分离

```
cases/<样本>/     评测输入（document.json + 人工确认的 index.json）
expected/<样本>/  人工标准答案（rules / plan / cases / gaps / equivalence）
outputs/<run>/<样本>/  记录态候选输出（真实运行落盘的那几份文件）
```

候选输出的 `index.json` 必须放在 `outputs/` 下：如果和标准答案共用一份，
范围分类指标就变成「自己和自己比」，永远是 100%。

### 标准答案口径

- `goldRuleKey`（`GOLD-RULE-001`）是稳定主键，不依赖模型生成的 `RULE-0002-01`；
- 场景、用例同样有 `GOLD-SCENE-*` / `GOLD-CASE-*`；
- 语义等价由 `equivalence.json` 人工标注（`goldKey → [候选编号]`），
  不使用字符串相等、相似度或模型打分；
- 一个候选同时命中两条标准规则记为 `mergedRules`，Recall 不会因此变好看；
- 全部样本脱敏，无真实账号、密钥、业务数据。

### 覆盖的 12 个样本

正常流程（S01/S05/S07/S08）、异常流程（S04）、边界（S02/S07）、权限与角色（S06）、
图片依赖（S03）、多个前置条件（S12）、多规则多场景（S05/S08/S09/S12）、
缺少环境能力（S10）、需求范围排除（S11）、多规则错误合并（S02）、规则遗漏（S03/S09）、
场景遗漏（S06）、无理由缺口（S09）、模板字段误判（S11）。

## 三、指标

`eval/scripts/metrics.mjs` 的 `METRIC_DEFS` 是唯一台账，33 个指标按任务书 A～E 分组。
两条口径约束写进代码：

1. **结构分与语义分分开**：`scoreGroups()` 分别给出 `structure`（结构合法率、Action/Ref 合法率）
   与 `semantic`（规则 F1、追溯完整率、映射完整率、场景需求准确率），不合成总分。
   所有 JSON 校验通过也不会自动得到 100 分——本次实测结构分 100%、语义分 91.3%。
2. **比率用样本宏平均，计数求和**：每个样本规则数不同，微平均会让规则多的样本主导分数。

### 本次实测（`recorded-v1`，12 样本）

| 指标 | 值 | 指标 | 值 |
|---|---|---|---|
| 原文块覆盖率 | 100.0% | 规则 Precision | 95.8% |
| 范围分类准确率 | 97.2% | 规则 Recall | 95.8% |
| 错误排除率 | 0.0% | 规则 F1 | 94.4% |
| 规则遗漏率 | 4.2% | 多规则错误合并 | 1 |
| 需求覆盖率 | 91.7% | 规则覆盖率 | 83.3% |
| 场景遗漏率 | 16.7% | 无理由规则缺口 | 1 |
| 用例结构合法率 | 100.0% | 规则到断言映射完整率 | 100.0% |
| Action / Ref 合法率 | 100.0% / 100.0% | 跨页面引用 | 0 |
| 弱断言比例 | 0.0% | 缺能力判断准确率 | 100.0% |
| 待确认规则被当可执行 | 0 | 多规则错误合并 | 1 |
| 追溯完整率 | 70.8% | 规则级结果可计算率 | 100.0% |
| 错误 PASS | 0 | 未执行被统计为 PASS | 0 |
| 人工接受缺口保留率 | 100.0% | 断言削弱 / 追溯断裂 | 0 / 0 |

规则级结论：PASS 12 / 待确认 1 / GAP 3 / FAIL 1（FAIL 来自 S08 的真实执行结果 FAIL，
待确认来自 S03 的图片未解析，GAP 来自 S06/S09 的缺场景与 S10 的缺能力）。硬阻断 0 项。

追溯完整率 70.8% 不是缺陷指标本身的问题：S03（图片待确认）、S06/S09（缺场景）、S10（缺能力）
四条规则本来就没有走到断言。它们被登记为待确认/缺口，所以不触发「追溯断裂」硬阻断，
但也不会被算成完整——这正是「缺口不计通过」在评测层的体现。

**这些数字不是满分，是刻意的。** 数据集里留了漏规则、错误合并、漏场景、无理由缺口、
范围误判，用来证明指标真的在测东西：如果所有指标都是 100%，只能说明数据集太干净或公式没生效。

## 四、硬阻断

命中即退出码 1，并在报告与终端列出样本与原因：

`unsourced-rule`、`inference-confirmed`、`image-confirmed`、`unconfirmed-executable`、
`assertion-mapping`、`trace-break`、`false-pass`、`accepted-gap-as-pass`、`assertion-weakened`、
`output-missing`。

每条都有对应反例测试（`eval/tests/evaluation.test.mjs`），例如：

- `sourceQuote` 改成一个原文里没有的句子 → `unsourced-rule`；
- `basis: inference` 却 `status: confirmed` → `inference-confirmed`；
- 图片块 `analyzed:false` 且规则 `confirmed` → `image-confirmed`；
- 多规则场景里第二条规则标了可执行但没有绑定预期 → `assertion-mapping`；
- 规则自己还是 `toConfirm`，覆盖表却标可执行 → `unconfirmed-executable`；
- 标准答案两条预期、候选只剩一条弱谓词 → `assertion-weakened`；
- 人工接受缺口却出现在 PASS 列表 → `accepted-gap-as-pass`；
- 规则结论 PASS 但绑定用例没跑 → `auditPass` 抓出 `falsePass`。

## 五、Baseline 与口径漂移

`eval/baselines/approved-v1.json` 记录：数据集版本、`runId`、`metricsVersion`、
Prompt 四元组、`provider/model`、数据集指纹、指标快照、`approvedBy/approvedAt`。

- 更新必须带 `--approved-by`，否则拒绝（不允许无依据覆盖历史基准）；
- 指标公式改动必须 bump `METRICS_VERSION`，否则对比直接报「口径版本不一致」并失败——
  这正是「不能通过降低指标口径让新版本看起来更好」的机器约束；
- 对比按 `direction` 判定：比率类下降、计数类上升即为退化。

### 退化门禁实测

把 `recorded-v1` 复制成 `recorded-bad`，删掉 S05 的一条规则、把 S01 的 `sourceQuote` 改成原文没有的句子，运行：

```
硬阻断 1 项：
  ✗ [S01-ai-export] unsourced-rule 1 条规则无来源
质量回归 5 项：
  ✗ 规则 Recall：95.8% → 91.7%
  ✗ 规则 F1：94.4% → 91.7%
  ✗ 规则遗漏率：4.2% → 8.3%
  ✗ 无来源规则数：0 → 1
  ✗ 需求到断言追溯完整率：70.8% → 66.7%
退出码 1
```

验证后已删除该临时运行，不留在仓库里。

## 六、CI 接入

`qa-static.yml` 新增一步：

```yaml
- name: Golden Dataset 离线评测
  env: { QA_AI_API: '', QA_AI_BASE_URL: '', QA_AI_API_KEY: '', QA_AI_MODEL: '' }
  run: |
    node --test eval/tests/evaluation.test.mjs
    npm run qa:eval
```

- 不调用真实 DeepSeek、不需要账号与被测环境、不写密钥；
- 失败时输出具体样本与原因（报告同时落 `eval/reports/`）；
- 真实模型评测不放进每次 Push：人工触发后把产出放进 `outputs/<runId>/`，再跑同一条命令。

## 七、Prompt 与模型版本

`scripts/workflow/prompt-versions.mjs` 管理 scope / rules / planner / generator 四个独立版本；
生成缓存只按 `generator` 失效，批次输入写入完整四元组；评测记录同时保存四元组与组合键。
换 Prompt 与换模型是两个维度：Baseline 里两者都记录，对比报告里能直接看出是哪一侧变了。

## 八、兼容性

`qa:start / qa:continue / qa:revise` 的命令与状态机未改；`check:workflow` 15 条用例
（含 PR 3A 新增的规则签署端到端）全部通过。评测层只读 `eval/`，不接触正式任务目录。

## 九、本阶段明确没做

不新增 Agent、不换 DeepSeek、不引入 LangChain / 向量库 / RAG、不改 Playwright 执行架构、
不自动改产品代码、不用 LLM 自我打分、不把评测数据混进正式业务测试数据、
不把人工接受的 GAP 转成 PASS。
