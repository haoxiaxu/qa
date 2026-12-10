# eval/ — AI 生成质量的离线评测与回归体系

> 这一层回答的问题不是「AI 能不能生成用例」，而是：
> **换 Prompt、换模型、换生成策略之后，我们能不能用同一套标准证明质量提升了、而且没有悄悄退化。**

## 一、为什么单独一层

`scripts/workflow/` 里的校验回答的是「这份产物结构上自洽吗」：需求有没有被引用、断言有没有注册、
映射是不是指向真实预期。它们全部通过，仍然可能抽错规则、漏场景、把弱断言当业务验证。

`eval/` 补的是另一半：**和人工确认过的标准答案逐项对比**。所以它：

- 只读 `eval/` 下的数据，不写正式执行台账、不改 `reports/workflows`、不连被测环境；
- 不调用任何模型（CI 里没有密钥也能跑）；
- 同一份数据 + 同一套公式，任何机器跑出的数字一致（时间戳不参与计算）。

## 二、目录

```
eval/
  datasets/golden-v1/
    dataset.json                 数据集元信息（版本、样本清单、默认运行、Prompt/模型记录）
    cases/<样本>/                评测输入：document.json、index.json（人工确认的范围划分）
    expected/<样本>/             人工标准答案：expected-rules / expected-plan / expected-cases /
                                 expected-gaps / equivalence
    outputs/<runId>/<样本>/      记录态候选输出：index / rules / plan / coverage-plan /
                                 coverage-map / models / capability-gaps（+ 可选 results、accepted）
  baselines/approved-v1.json     人工认可的基准（含指标口径版本与署名）
  reports/                       每次评测的 JSON + Markdown 报告（生成物，不入库；交付报告在 docs/）
  scripts/normalize.mjs          归一化与人工等价关系匹配
  scripts/metrics.mjs            指标、汇总、硬阻断、PASS 复核
  scripts/evaluate.mjs           命令行入口（对比基准、出报告、退出码）
  tests/evaluation.test.mjs      评测体系自测（每条硬阻断都有反例）
```

## 三、标准答案的口径

1. **人工确认，不由被测模型生成。** `expected-*` 里的规则、场景、用例、缺口是人工写的；
   `outputs/` 是真实运行落盘的候选产出，两者分开存放，避免「自己判自己」。
2. **稳定编号。** 每条标准规则有 `goldRuleKey`（`GOLD-RULE-001`），不依赖模型生成的
   `RULE-0002-01` 作为匹配依据。
3. **语义等价靠人工标注。** `equivalence.json` 明确写出 `goldKey → [候选编号]`。
   不用字符串相等、不用相似度、更不用模型打分。一个候选同时命中两条标准规则会记为
   「错误合并」，不会被 Recall 掩盖。
4. **脱敏。** 样本只保留需求语义，不含真实账号、密钥、业务数据。

### 样本覆盖

| 样本 | 覆盖点 |
|---|---|
| S01 AI 导出历史对话 | 正常流程 |
| S02 AI 复制回答 | 边界条件、两条规则被错误合并 |
| S03 意向弹窗结构 | 图片依赖、规则遗漏 |
| S04 取消意向停留详情 | 异常流程、多出推断规则 |
| S05 成果类型分流 | 多规则多场景映射 |
| S06 未登录入口拦截 | 权限与角色、场景遗漏 |
| S07 排行榜刷新 | 正常流程、边界 |
| S08 推广列表筛选 | 多场景 |
| S09 统计看板 | 无理由缺口 |
| S10 活动详情并发报名 | 缺少环境能力（正确落缺口） |
| S11 推广详情范围排除 | 需求范围排除、模板字段误判 |
| S12 AI 追问上下文 | 多个前置条件、多规则精确绑定 |

## 四、怎么用

```bash
npm run qa:eval                                  # 跑默认数据集并对比 Baseline
npm run qa:eval -- --sample S01-ai-export,S12-ai-context-followup
npm run qa:eval -- --run recorded-v2             # 换一份候选输出
npm run qa:eval -- --no-baseline                 # 只看本次指标
npm run qa:eval -- --format json                 # 只出 JSON
npm run check:eval                               # 评测体系自测（不读模型）
```

退出码：`0` 通过；`1` 命中硬阻断、质量回归或基准不可比；`2` 参数错误。

### 记录一份新的候选输出

1. 用正式链路（`qa:start` / `qa:continue`）跑一批需求；
2. 把该任务目录里的 `index.json`、`rules.json`、`plan.json`、`coverage-plan.json`、
   `coverage-map.json`、`models.json`、`capability-gaps.json` 复制到
   `eval/datasets/golden-v1/outputs/<runId>/<样本>/`；
3. 有真实执行结果时，把 `normalized-results.json` 另存为 `results.json`；
   人工接受了缺口就把 `accepted` 写成 `{"accepted":{"RULE-...":true}}`；
4. 在 `dataset.json` 里更新 `defaultRun`（或运行时用 `--run`）。

### 更新 Baseline

```bash
npm run qa:eval -- --update-baseline --approved-by "姓名"
```

没有 `--approved-by` 直接拒绝。基准里记录 `metricsVersion`、`inputHash`、Prompt 四元组、
数据集版本与模型；**改了指标公式必须 bump `METRICS_VERSION`**，否则新旧基准不可比，
评测会直接报「口径版本不一致」而不是给出一个更好看的分数。

## 五、硬阻断（命中即失败）

| ID | 含义 |
|---|---|
| `unsourced-rule` | 规则原文引用不在原文块里（凭空造规则） |
| `inference-confirmed` | 原文没规定的内容被标成 confirmed |
| `image-confirmed` | 依赖未解析图片的规则被标成 confirmed |
| `unconfirmed-executable` | 规则本身未确认（toConfirm/risk），覆盖表却标可执行 |
| `unconfirmed-executable` | 规则本身未确认（toConfirm/risk），覆盖表却标可执行 |
| `assertion-mapping` | 可执行规则没有任何预期绑定到它 |
| `trace-break` | 场景/用例/规则追溯关系断裂 |
| `false-pass` | 规则被判 PASS 但绑定用例没有真实 PASS |
| `accepted-gap-as-pass` | 人工接受的缺口被算成通过 |
| `assertion-weakened` | 断言预期被静默削弱（条数减少或全用弱谓词） |
| `output-missing` | 候选输出缺文件（不能当 0 分或满分） |

其余指标（Precision / Recall / F1 / 弱断言比例等）在首轮基准建立后才有意义，
阈值不在没有真实基准数据的情况下拍脑袋设定；当前用「相对基准不得退化」作为门禁。

## 六、不做的事

- 不新增 Agent、不换模型、不引入 LangChain / 向量库 / RAG；
- 不改 Playwright 执行架构、不自动改产品代码；
- 不用 LLM 自我打分替代 Golden Dataset；
- 不把评测数据混进正式业务测试数据；
- 不把人工接受的 GAP 转成 PASS。
