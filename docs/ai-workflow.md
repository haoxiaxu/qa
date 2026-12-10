# AI 协作契约（需求 → 用例 → 执行 → 证据）

本文件约定「外部 AI 参与用例生产」时的输入、输出与验收标准。框架自动执行的 AI 阶段使用项目 DeepSeek Key；独立工具执行器不读取或修改日常 Codex 模型配置。框架负责结构化契约、执行与证据。

当前草稿使用 **schemaVersion 2**：`steps` 为 `{id,text,action?,args?}` 对象数组，`expected` 为 `{id,text,check? ,verifies?}` 对象数组。声明式 `ui.expect` 从 steps/expected 编译 setup/checks；具名解释器的预期通过 verifies 绑定 assert.type。普通字符串数组草稿须转换后才能合并。

合并后「模型定义」是统一内容，「测试步骤、输入数据、预期结果、断言定义、测试维度」是投影；两者不一致会阻止运行。旧表仍可用兼容适配器读取，不自动改写已评审内容。维度只读显式字段，不再根据标题推断覆盖。

数据引用必须占据完整字段，支持 `$CORPUS.key`、`$PARAM.SEARCH_RANGE.from`、`$SAMPLE.main.id`、允许的 `$ENV.BASE_URL`，参数组可使用 `$DATA.key`。密钥环境变量不能写入用例。参数组行须在「参数数据」填 JSON 对象。

Playwright 官方 Planner／Generator／Healer 是**可选的辅助开发工具**，不在正式流程内：正式执行不会启动它们，正式失败修复只有 Diagnosis Engine + directRepair。安装、职责边界与验收见 [agents/README.md](../agents/README.md)。用例表在批次启动时固定快照，执行后回写绑定原表；Excel 回写失败会保留可重试状态，不能按完成归档。

`qa:start`／`qa:continue` 里的 generate 与 repair 两个阶段默认走网关直连（`QA_AI_API=chat_completions`）：generate 一次请求写一批 JSONL，repair 一次请求换回 `diagnosis` 与页对象全文补丁。两个阶段都不再拉起工具循环，因为实测 codex 路线会空转（批次输入 25KB 级别、响应过长时进程挂住）。repair 的补丁只允许落在 `src/pages/*.ts` 与 `src/fixtures/wait.ts`，写完立即用修复基线校验：越界、删断言、新增跳过或 catch 一律整体回滚，按「无可修复项」收敛并保留原失败。注入自定义 agent 的单测场景自动回退到工具执行器。

## 一、闭环与角色

```
需求索引 ──ai:plan──▶ 草稿 JSONL ──ai:validate──▶ 人工评审 ──ai:merge──▶ 用例表
                                                                            │
   结果回写（执行状态/批次/耗时/证据/错误指纹 + 执行历史） ◀── qa:run ◀── specs:append
```

唯一事实源是**测试用例表**（`docs/测试用例表-<版本>-*.xlsx`）。`expandCatalog()` 只读表，
spec 由表生成；`config/case-catalog.mjs` 只在首次 bootstrap 时使用，不再参与生成与校验。

| 角色 | 负责 | 不负责 |
|---|---|---|
| 人 | 确认需求口径、审核 AI 产出、决定挂起/豁免、发布审批 | 手写重复骨架、手工统计四率 |
| 外部 AI | 读上下文包，补用例体、断言、失败归因草稿 | 改编号/标题、改台账结论、跳过检查、直接发布 |
| 脚本/门禁 | 生成上下文、静态检查、执行、取证、回写、判定 | 代替人做产品裁决 |

三条硬边界：

1. **AI 不直接改 `config/case-ids.json`、`docs/known-failures-*.json` 的结论**，只能建议。
2. **AI 不执行写操作**；`@write` 用例必须由人用 `--mode write` 审批后运行。
3. **AI 产出必须过静态检查**（`qa:check`）与至少一次真实执行，才算完成。
4. **AI 不直接改用例表**；它只产出草稿 JSONL，`ai:merge` 默认 dry-run，写表要人显式 `--commit`。

## 二、用例草稿流水线（ai:plan → ai:validate → ai:merge）

```bash
npm run ai:plan                                  # 需求覆盖缺口 → 批次目录（plan/requests/prompt）
npm run ai:plan -- --limit 20 --priority 高      # 按优先级截断
npm run ai:plan -- --req REQ-331-01              # 点名某条需求（豁免也生成）

# 把 requests.jsonl + prompt.md 交给外部 AI，产出 draft.jsonl（一行一条）
npm run ai:validate -- --file reports/case-drafts/<批次>/draft.jsonl
npm run ai:merge -- --file reports/case-drafts/<批次>/validated.jsonl              # dry-run
npm run ai:merge -- --file ... --commit                                           # 生成副本
npm run ai:merge -- --file ... --commit --in-place --yes                           # 写回原表
```

`ai:plan` 的缺口口径是「需求 × 验证维度」，不是「需求条数」：

- 维度：正常 / 边界 / 异常 / 权限 / 幂等 / 一致性 / 埋点 / 视觉；
- 高优先级需求至少覆盖「正常 + 边界/异常之一」，其余至少「正常」；
- 已登记豁免（`docs/requirement-waivers.json`）默认不生成，点名 `--req` 才越过；
- 需求章节没挂到 `config/modules.mjs` 的模块时跳过并计入「未开模块」——没有编号前缀，
  生成出来也进不了表。

`ai:validate` 会挡下这些（每条都带行号与修法）：

- 模块/端层/优先级/维度不在取值域；
- 需求编号不存在于 `index.json`；
- `assert.type` 未注册（可在草稿里写 `newOracle` 提建议，但该条不参与合并）；
- 断言必填字段缺失、端层与 `assert.type` 前缀不一致；
- 写死日期 / 长 ID / URL（业务值必须 `$CORPUS.*`、`$PARAM.*`、`$SAMPLE.*`）；
- `fingerprint` 格式错误、同批重复、与表里已有标题重复；
- 步骤 < 2、预期 < 2。

合并规则：编号按模块现有最大号 +1；不覆盖已有行；同步「需求覆盖对照」页；
写入 `执行批次/耗时/证据/错误指纹` 由 `table:backfill` 负责，`ai:merge` 不伪造结果列。

## 三、上下文包（ai:context）

```bash
npm run ai:context -- --req REQ-311-01
npm run ai:context -- --req REQ-311-01 --out reports/ai/REQ-311-01.md
```

上下文包只包含生成一条需求用例所需的最小信息：

- 需求原文、章节、优先级、类型；
- 已登记用例（编号/标题/端层/优先级/已实现或挂起/参数化组）；
- spec 位置与现有断言所在行；
- 可复用页面对象（`src/pages/index.ts` 导出）；
- 样本与提示词入口（`src/fixtures/samples.ts` 的 `SAMPLES`/`FIXTURES`/`PROMPTS`）；
- 环境变量**键名**（不输出值）、只读/写开关；
- 产出约束（见下节）。

上下文包不包含：完整源码、账号密码、Token、数据库连接串、历史批次原始日志。

## 四、生成契约

### 1. 编号与标题

- 编号由 `config/case-ids.json` 固定，AI **不得**改编号或标题。
- 标题要改，先由人执行 `npm run ids:rename -- --module AI --from "旧" --to "新"`，再改清单。
- 新增用例先登记 `config/case-catalog.mjs`，再 `npm run ids:freeze` 固化编号，最后 `npm run specs:append` 只追加缺失编号。

### 2. 断言

- 必须使用 `must* / should* / sanity*` 或工程封装的 `expect*`，禁止裸 `expect` 作为唯一断言。
- 标题承诺与断言类型一致：

| 标题出现 | 必须有的断言 |
|---|---|
| 跳转/进入/返回页面 | `await expect(page).toHaveURL(...)` 或标题断言 |
| 提交/创建/保存/删除/发布 | `@write` 标签 + 请求方法/响应断言 |
| 提示/文案/说明/展示/齐全 | 文本、可见性或输入值断言 |
| 条数/数量/前 N 条/列表 | `toHaveCount` / `shouldExactCount` 等 |
| 占比/排序/统计/分布 | 数值、集合或正则断言 |

`npm run check:scope` 会按上表做启发式检查；确属「只校验文案」的，在用例体内写 `// @scope-ok: 原因` 豁免。

### 3. 挂起

- 需求缺口：`blocked.notImplemented('原因', 'REQ-xxx')`
- 样本缺失：`blocked.missingSample('原因')`
- 环境阻塞：`blocked.envBlocked('原因')`
- 定位器失效：`blocked.locatorDrift('原因')`

禁止用 `test.skip(true, '...')` 静默跳过——台账无法归类，门禁会当成未登记跳过。

### 4. 数据

- 不写死成果 ID、组织 ID、时间、环境地址；用 `src/fixtures/samples.ts` 或 `config/params.mjs`。
- 参数化用例必须给出 `key`（字母/数字/下划线）与 `label`，`label` 不含 `｜` 和 `@`。

### 5. 失败指纹

新增已知问题时，`docs/known-failures-<版本>.json` 必须写 `match`（能命中真实错误消息的正则），不能只写描述式 `signature`。发布门禁在 strict 模式下对「无 match 的描述式指纹」直接阻断。

## 五、证据包（ai:evidence）

```bash
npm run ai:evidence -- --run 20261207-014958
npm run ai:evidence -- --run 20261207-014958 --stdout
```

证据包包含：

- 批次元信息（版本、环境、提交、时间、统计）；
- 失败项：编号、标题、错误消息（截断）、trace/截图路径；
- 跳过项：编号、标题、挂起原因；
- `gate.json` 的阻断/提示与 `review.json` 的审批结论；
- 建议的下一步（归因、断言检查、台账登记、重跑命令）。

AI 基于证据包输出的是**归因草稿**，不是最终结论；最终分类由人确认后写入台账。

## 六、归因表

| 归因 | 判据 | 处理 |
|---|---|---|
| 产品缺陷 | 需求明确、环境正常、断言正确，实际行为不符 | 登 `known-failures`，写 `match`，挂 owner/expires |
| 断言问题 | 标题/需求与断言不一致，或断言过弱 | 修断言，`check:scope` 复核 |
| 环境问题 | 网络、登录、数据不可用、服务未起 | 修环境后重跑，**不得**登记为已知问题放行 |
| 用例问题 | 定位器漂移、步骤错、样本错 | 修用例；定位器失效属阻断项 |
| 数据问题 | 样本 ID/时间/租户不匹配 | 换样本或参数化，不写死 |

## 七、完成定义（DoD）

一条 AI 产出用例满足以下全部条件才算完成：

1. `npm run qa:check` 通过（advisory 项已阅读并处理）；
2. `npm run specs:check` 无缺口，编号/标题与清单一致；
3. `npm run check:scope` 无未解释的标题-断言错位；
4. 在真实环境至少跑过一次，结果为 PASS，或已按规范挂起并登记；
5. 结果已回写 `docs/results-<版本>.json` 与同版本用例表；
6. 若为发布范围，`npm run gate:release` 结论为 PASS。

## 八、命令速查

| 目的 | 命令 |
|---|---|
| 取需求上下文 | `npm run ai:context -- --req REQ-311-01` |
| 生成/补全骨架 | `npm run specs:append` |
| 编号固化/校验/改名 | `npm run ids:freeze` / `ids:check` / `ids:rename` |
| 四率报告 | `npm run coverage` / `npm run coverage:write` |
| 标题-断言一致性 | `npm run check:scope` |
| 静态质量链 | `npm run qa:check` |
| 断言自检（闭包/强度） | `npm run oracle:selftest` |
| 依赖方向 | `npm run check:layers` |
| 两批结果对比 | `npm run results:diff -- --a <旧.json> --b <新.json>` |
| 日常点测 | `npm run qa -- --grep "MARKET-001"` |
| 发布验证 | `npm run qa:release` |
| 取批次证据 | `npm run ai:evidence -- --run <批次>` |
