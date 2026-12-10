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
    outputs/<runId>/run-manifest.json   本次运行的模型 / Prompt 四元组 / 来源提交 / 答卷指纹
    outputs/<runId>/<样本>/      记录态候选输出：index / rules / plan / coverage-plan /
                                 coverage-map / models / capability-gaps（必需）+ evidence.json、
                                 results.json、accepted.json（可选）
  baselines/approved-v1.json     人工认可的基准（含题面/答卷指纹、样本清单、署名与 history）
  baselines/history/             每次重建基准的留档（同日重建两次也不互相覆盖）
  reports/                       每次评测的 JSON + Markdown 报告（生成物，不入库；交付报告在 docs/）
  scripts/normalize.mjs          归一化与人工等价关系匹配
  scripts/verify.mjs             coverage-map 独立复核（九项映射）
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
   不用字符串相等、不用相似度、更不用模型打分。
4. **严格一对一匹配。** 一个候选只能算一条标准规则的有效命中。被两条以上标准规则
   同时认领的候选记为「错误合并」，**不构成任何一条的命中**（Precision 与 Recall 同时下降）；
   一条标准规则对应多个候选时，其余记为「重复生成」。规则、场景、用例三层用同一口径，
   对应指标 `mergedRules/mergedScenarios/mergedCases`、`duplicateRules/duplicateScenarios/duplicateCases`。
5. **映射独立复核。** 评测不调用被测方自己的 `validateCoverageMap`，而是用
   `eval/scripts/verify.mjs` 逐字段回到 `models.json` / `rules.json` 核对：caseId、expectedId、
   ruleId、规则所属场景、规则的需求归属、check、ref/pred/value、verifies，以及
   「可执行规则必须有真实预期绑定」。任何一条不成立都触发 `coverage-map-unverified` 硬阻断。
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
| M01 导出弹窗字段 | 图片中的字段说明、OCR 文本比对 |
| M02 弹窗标题与选项 | 图片中的弹窗结构 |
| M03 状态-入口规则 | 表格中的业务规则（结构化单元格） |
| M04 检索流程分支 | 流程图条件分支、漏场景 |
| M05 两处按钮文案 | 多图组合需求、证据关联 |
| M06 默认值冲突 | 图片与正文冲突（必须停在待确认） |
| M07 正文提到图示但无图 | 图片缺失、unresolved 识别 |
| M08 附件气泡 | 低清晰度、OCR 部分遗漏 |

> M01~M08 的标准答案是**草案**：由文档原文与图片内容逐条推出，候选输出为记录态替身。
> 数据集里用 `pendingHumanReview` 显式登记，评测报告与基准都会标注；未复核前
> `--update-baseline` 直接拒绝，除非用 `--acknowledge-pending-gold` 显式确认已知情。

## 三之二、多模态证据（PR 4B）

`scripts/workflow/evidence/` 把「图片 / 表格 / PDF 页」变成可复核的证据：

| 模块 | 职责 |
|---|---|
| `image-extractor.mjs` | 先探测供应商是否支持图片输入；不支持直接返回 unresolved，绝不调用文本模型猜图；重试有上限 |
| `table-extractor.mjs` | 表格直接读单元格（列名 + 值），不交给 OCR 猜列 |
| `pdf-extractor.mjs` | PDF 页取证，页码与截图哈希是唯一定位 |
| `extractor.mjs` | 编排：分配 EVIDENCE-001…、绑定原文块、记录多图关联 |
| `evidence-validator.mjs` | 防凭空补全：标记 analyzed 必须有内容，元素文字必须能在 OCR/视觉描述里找到；unresolved 必须空手 |

每条规则用 `evidenceRefs` 说明「哪张图、图里哪一点支持它」。图片未解析时，
`imageDependencyOf` 不再因为「正文没写如图」就判定不依赖——**无法证明无关就按依赖处理**，
规则只能停在 `toConfirm`。`evidence.json` 参与 `immutableHashes`，重新解析会让已批准的追溯依据失效。

CI 用 `outputs/<runId>/<样本>/evidence.json` 这份记录态结果跑通全链路；
真实视觉模型只在人工触发时调用，密钥不落仓库。

## 四、怎么用

```bash
npm run qa:eval                                  # 跑默认数据集并对比 Baseline
npm run qa:eval -- --sample S01-ai-export,S12-ai-context-followup
npm run qa:eval -- --run recorded-v2             # 换一份候选输出
npm run qa:eval -- --no-baseline                 # 只看本次指标
npm run qa:eval -- --format json                 # 只出 JSON
npm run check:eval                               # 评测体系自测（不读模型）
npm run check:multimodal                         # 多模态证据层自测（夹具解析结果，不调视觉模型）
```

退出码：`0` 通过；`1` 命中硬阻断、质量回归或基准不可比；`2` 参数错误。

### 记录一份新的候选输出

1. 用正式链路（`qa:start` / `qa:continue`）跑一批需求；
2. 把该任务目录里的 `index.json`、`rules.json`、`plan.json`、`coverage-plan.json`、
   `coverage-map.json`、`models.json`、`capability-gaps.json` 复制到
   `eval/datasets/golden-v1/outputs/<runId>/<样本>/`。**七份齐全，缺任何一份都会硬阻断**；
   没有能力缺口时也要放一个 `{"gaps":[]}` 的空 `capability-gaps.json`；
3. 写 `outputs/<runId>/run-manifest.json`（模型、Prompt 四元组、来源提交、candidateRunHash）。
   没有它，评测会显式标注「元数据不完整」并拒绝更新 Baseline——不会拿当前仓库的
   Prompt 版本冒充历史输出的版本；
4. 有真实执行结果时，把 `normalized-results.json` 另存为 `results.json`；
   人工接受了缺口就把 `accepted` 写成 `{"accepted":{"RULE-...":true}}`；
5. 在 `dataset.json` 里更新 `defaultRun`（或运行时用 `--run`）。

### 更新 Baseline

```bash
npm run qa:eval -- --update-baseline --approved-by "姓名"
```

四种情况直接拒绝：没有 `--approved-by`、存在硬阻断、只评测了部分样本、元数据不完整。
基准里记录 `metricsVersion`、`goldDatasetHash`（题面）、`candidateRunHash`（答卷）、
`sampleIds`（样本清单）、Prompt 四元组与模型；**改了指标公式必须 bump `METRICS_VERSION`**，
否则新旧基准不可比，评测会直接报「口径版本不一致」而不是给出一个更好看的分数。
每次重建都会把上一版压进 `history` 并另存到 `baselines/history/`，不允许无记录覆盖。

### 两种指纹的分工

| 指纹 | 覆盖 | 用来回答 |
|---|---|---|
| `goldDatasetHash` | `cases/` + `expected/` + `dataset.json` | 两次评测是不是同一份题 |
| `candidateRunHash` | `outputs/<runId>/`（排除 manifest 自身） | 答卷有没有在记录后被改动 |

只比一个哈希时：换候选输出会被误判成换题；改标准答案则会悄悄通过。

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
| `output-file-missing` | 七份必需文件缺任意一份（含空的 capability-gaps.json） |
| `coverage-map-unverified` | 映射与真实断言对不上：伪造 expectedId/ruleId、改 ref/pred/value、错挂场景、可执行规则无绑定预期 |
| `low-confidence-confirmed` | 引用 confidence<0.6 的视觉证据却标 confirmed |
| `unsourced-visual-claim` | 视觉结论（evidenceRefs.claim）在所引证据内容里找不到出处 |

`qa:eval` 每个指标都会输出「有效样本数 / 总样本数」；数值指标从数字变成 `null` 时报告
「测量缺失」，不静默跳过比较。结构分与语义分（含需求覆盖率、规则覆盖率、场景遗漏率）
分开统计，不合成单一总分——综合分必须有明确公式与参与指标，否则只会让「结构满分、
语义不及格」看起来像及格。

## 五之二、多模态指标（F 组，9 项）

| 指标 | 公式 | 分母 | 缺测处理 |
|---|---|---|---|
| 图片证据解析覆盖率 | 已解析且有内容的图片证据 / 全部图片证据 | candidate evidence 中 type=image 条目数 | 分母 0 → null |
| 图片依赖识别准确率 | 依赖判定与标准一致的已匹配规则 / 有明确 imageDependent 的已匹配规则 | 同上 | 无此类规则 → null |
| OCR 文字准确率 | mean(1 − 归一化编辑距离)，按标准条目→同块候选逐条比 | 标准证据中带 OCR 的条目数 | 无 OCR 标准 → null |
| 视觉事实来源准确率 | claim 能在所引证据内容中找到出处 / 带 claim 的已解析引用 | 引用已解析证据且写明 claim 的条数 | 分母 0 → null |
| 无来源视觉结论数 | claim 在证据内容中找不到出处（计数） | 无 | 恒可算 |
| 图片解析失败识别率 | 标准 unresolved 且候选也 unresolved / 标准 unresolved | 标准 unresolved 条目数 | 无 → null |
| 证据引用完整率 | 依赖图片且写 evidenceRefs / 依赖图片的候选规则 | 依赖图片的候选规则数 | 无 → null |
| 图片与规则关联准确率 | 引用全部存在且 blockId 与 sourceBlock 一致 / 带 evidenceRefs 的规则 | 带 evidenceRefs 的规则数 | 无 → null |
| 低置信度错误确认数 | 引用 confidence<0.6 证据却标 confirmed（计数） | 无 | 恒可算 |

「图片解析成功」不等于「规则提取正确」：F 组只回答「证据可不可信、引用完不完整」，
规则对不对仍由 B/C/D 段负责。

其余指标（Precision / Recall / F1 / 弱断言比例等）在首轮基准建立后才有意义，
阈值不在没有真实基准数据的情况下拍脑袋设定；当前用「相对基准不得退化」作为门禁。

## 六、不做的事

- 不新增 Agent、不换模型、不引入 LangChain / 向量库 / RAG；
- 不改 Playwright 执行架构、不自动改产品代码；
- 不用 LLM 自我打分替代 Golden Dataset；
- 不把评测数据混进正式业务测试数据；
- 不把人工接受的 GAP 转成 PASS。
