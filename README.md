# KEC QA 自动化测试工程

## 从需求文档自动测试（推荐入口）

首次使用或换设备，安装 Node 22.18+ 和 Python 3.11+ 后，在本目录运行：

```powershell
npm run qa:init
```

初始化会按 `package-lock.json` 安装项目依赖，创建本项目 `.venv`，安装浏览器到 `.runtime/browsers`。正式流程不依赖 Codex CLI 或个人 Codex 账号。首次填写 `.env` 的被测地址、登录态和模型 API 配置，然后执行 `npm run ai:doctor -- --check-api` 检查模型通道。

```powershell
# 导入需求、探索页面、生成 Excel，随后自动停在等待审核
npm run qa:start -- --doc "../科创成果转化集市研发项目1.8.docx" --modules "AI助手,成果集市,成果推广"

# 打开终端输出的 reports/workflows/<任务号>/review.xlsx 审核
# 审核通过后，执行获批用例、取证并回写原表
npm run qa:continue -- --task <任务号> --approved

# 修改步骤/预期或填写审核意见后，重新编译并再次等待审核
npm run qa:revise -- --task <任务号>

# 查询任务；中断后继续时不需要重新导入文档
npm run qa:task -- --task <任务号>
npm run qa:continue -- --task <任务号>
```

支持 `.docx`、`.txt`、`.md`；文件名没有版本号时传 `--version 1.8`。地址默认读取 `BASE_URL`，也可以在启动时传 `--url`；继续任务不能更换环境或范围。任务独立保存原文、范围划分、规划、审核表、审批快照和每轮报告，不覆盖旧的 1.8.1 用例资产。

用例表是事实源：审核表中的文字改变后，程序会要求重新编译和审核，不能带旧断言直接执行。写操作还需 `ALLOW_WRITE=1` 和 `QA_TEST_ENVIRONMENT=1`，策略随审批冻结，请使用专用测试账号。未覆盖需求、缺少的模块、审核不执行和跳过会明确列在报告中，均不计为通过。Excel 被占用导致回写失败时，关闭后继续任务，只重试回写。

审核表除了 `用例总表`、`需求覆盖对照`，还包括三张**必须看**的对照页：

| 工作表 | 作用 | 批准前要做什么 |
|---|---|---|
| `范围排除对照` | 索引阶段排除的每一段原文（章节标题、模板字段、跨模块内容） | 逐条选择「确认排除」；选「纳入需求」会要求重新划分范围；留空则阻止正式执行 |
| `规则验证对照` | 规则 → 场景 → 用例 → 预期 ID → 实际断言标识，以及能力缺口原因 | 核对每条规则是否落到真实断言；可写「通过/不通过/接受缺口」，接受缺口不改变实际覆盖状态 |
| `图片证据` | 原文块关联的图片、是否完成 OCR/视觉解析 | 看到「未解析」即说明依赖该图的规则只能是 `toConfirm`，不能当验收标准 |

`npm run qa:task -- --task <任务号>` 会打印 `pendingExclusions`：大于 0 时说明还有排除项没签署。

运行器会在用例审核后执行类型检查与测试收集，再进行真实测试。Healer 默认关闭，失败及证据保留原批次；`--headed` 可显示执行浏览器。

换设备迁移项目文件、`package-lock.json` 和需要恢复的 `reports/workflows` 任务目录，重新运行 `qa:init` 并单独配置密钥/登录态。不要拷贝 `node_modules`、`.venv` 或 `.runtime` 到不同系统。新流程的检查针对本任务范围，不依赖历史需求索引是否全量覆盖；既有 `qa:run` 和发布门禁继续保留原规则。

当前运行要求 Node **22.18+**、Python **3.11+**（`python -m pip install -r requirements-qa.txt`）。
新 Web 用例默认 schemaVersion 3 + agent，保留 script/manual；旧 schemaVersion 1/2 用例按 script 兼容读取。具体配置、判定和迁移见 [通用 Web Agent 执行](docs/agent-runtime.md)。

先说明正式流程与可选工具的边界，再说明已有用例资产和旧批次命令的维护方式。

## 正式生产流程与可选辅助工具

正式入口保持以下命令，AI 阶段走配置的模型 API，浏览器 Agent 与旧脚本按用例执行模式分发，Healer 默认关闭：

| 命令 | 作用 |
|---|---|
| `npm run qa:start` | 导入需求、划分范围、规划、生成审核表，停在人工审核 |
| `npm run qa:continue` | 审核通过后执行、取证、回写原表 |
| `npm run qa:revise` | 修改步骤/预期或填写审核意见后重新编译，再次等待审核 |

Playwright 官方 Planner / Generator / Healer 已调整为**可选的辅助开发工具**，不属于正式流程；正式执行不会启动它们（`npm run check:agents` 有静态断言）：

- **Planner**：只用于新业务模块的页面探索和流程摸底，输出 `plan.json` 必须人工确认，不直接生成正式用例，不修改已审核资产。
- **Generator**：只辅助开发 Page Object、UI Action、Oracle 和测试代码；代码必须进入独立分支，不允许覆盖正式测试代码，且必须通过 tsc、契约检查和 Playwright 测试。
- **Healer**：默认不参与正式流程，仅在人工确认属于自动化脚本问题后使用（`--reason` 必填）；不允许改预期、删断言、加跳过或改执行结果，修复后必须另跑独立批次并完成审批与回写。

安装、任务包生成与验收细则见 [agents/README.md](agents/README.md)。`agents:* --execute` 与 `--explore` 已停用（传 `--execute` 会明确报错，仅保留上下文包生成）；框架 AI 需要 `QA_AI_API=chat_completions`，先用 `npm run ai:doctor` 检查配置。

### 需求变更驱动的回归（第五阶段）

需求从 1.8.1 升到 1.9.0 时，**不重新生成全部用例**，也不因为旧用例曾经 PASS 就继续当它有效：

```bash
# 1) 冻结需求基线（可重复执行；同内容不会新增版本）
npm run change:snapshot -- --task <任务号> --version 1.8.1

# 2) 新版本产生 index/rules/evidence 后，做差异与影响分析
npm run change:diff -- --from 1.8.1 --to 1.9.0 --task <1.9.0 任务号>
#    生成 docs/requirement-governance/changes/<变更编号>/（manifest / 影响图 / 审核表）
npm run change:review -- --change <变更编号>

# 3) 资产状态、失效/重复识别与复用建议
npm run asset:report -- --change <变更编号> --task <新任务> --previous-task <旧任务>
npm run asset:review -- --workbook docs/requirement-governance/assets/测试资产健康度.xlsx

# 4) 回归计划、审批与执行（执行仍走 qa:continue）
npm run regression:plan -- --change <变更编号> --task <新任务> [--previous-task <旧任务>]
npm run regression:review -- --plan <计划编号> --role QA-值班 --note "已复核断言"
npm run qa:continue -- --task <任务号> --regression <计划编号>
```

每一步都会停在人工签署：变更结论逐条确认、资产状态逐条复核、回归计划逐条批准。
计划外用例保持 `NOT_RUN`，未审核的变更不能缩小回归范围。详见
[PR5A](docs/PR5A-需求版本与影响分析.md) / [PR5B](docs/PR5B-测试资产治理.md) / [PR5C](docs/PR5C-回归测试编排.md)。

Playwright + TypeScript。当前维护 **1.8.1**，已接入 AI 助手、成果集市和成果推广 3 个业务模块，
现有用例包含接口层与界面层。需求中的其它模块仍需补充适配与用例。

> **正式流程入口**：`npm run qa:start` / `qa:continue` / `qa:revise`。
> 旧批次仍可用 `npm run qa:run`（执行）、`npm run qa:check`（静态自检）；编号规则、需求溯源与日常改法见 **[`docs/测试流程说明.md`](docs/测试流程说明.md)**。

---

## 0. 用例从哪来（先读这段，否则会改错文件）

```
需求文档 → (npm run req:index) → docs/requirements/index.json
         → (npm run ai:plan) → 批次目录：缺口矩阵 + 请求清单 + 提示词
         → 外部 AI 产出 draft.jsonl → (ai:validate 五道校验) → (ai:merge 追加行)
         → docs/测试用例表-1.8.1-<日期>.xlsx（唯一事实源，运行时直接读）
         → (npm run specs:append) → specs/*.spec.ts（骨架）
         → (npx playwright test) → reports/results.json
         → (npm run table:backfill) → 表里回填状态/耗时/证据/错误指纹 + 执行历史
```

**编号 `<模块前缀>-<三位序号>`（如 `AI-007`）在表里显式维护**，`ai:merge` 按模块最大号 +1 追加；
spec 与覆盖页都是派生物。改用例只改表，不要手改 spec 的编号与标题。

---

## 1. 第一次使用（换机器 / 换系统都走这几步）

```bash
# 1) Node 22.18+（版本见 .nvmrc）
node -v

# 2) 安装依赖
npm install

# 3) 安装浏览器（Windows / macOS / Linux 通用，Linux 会自动补系统依赖）
npm run setup

# 4) 准备环境变量：复制模板后填自己的值
cp .env.example .env        # Windows: copy .env.example .env

# 5) 自检（不连被测环境，只验代码自身是否健康）
npm run qa:check
```

`qa:check` 通过就说明代码、台账、用例编号、类型检查都是自洽的。
**注意**：它不代表被测环境可用，环境可用性由下一步的 preflight 检查。

### 环境变量

全部通过 `src/config/env.ts` 读取，**没有任何默认主机地址**——换环境只改 `.env`，不改代码。

| 变量 | 说明 |
|---|---|
| `BASE_URL` | 默认环境地址（必填） |
| `BASE_URL_181` | 1.8.1 专用环境地址（不填则回退 `BASE_URL`） |
| `TOKEN` | 接口鉴权 token |
| `TEST_ACCOUNT` / `TEST_PASSWORD` | 登录账号（写用例与界面用例需要） |
| `ALLOW_WRITE` | 置 `1` 才允许执行 `@write` 用例（默认禁止） |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASS` / `DB_NAME` | 仅数据核对类脚本使用 |

`.env` **不入库**。不要把真实 token / 密码写进任何被 git 跟踪的文件。

---

## 2. 日常使用

```bash
# 跑一次发版验证（1.8.1 全量，只读）
npm run qa:run -- start --version 1.8.1 --grep "@181" --scope full

# 只验证某几条用例（按编号前缀）
npm run qa:run -- start --version 1.8.1 --grep "MARKET-00[12]"

# 只验证某个模块
npm run qa:run -- start --version 1.8.1 --grep "TRACK-"

# 先看计划、不执行
npm run qa:plan -- --version 1.8.1 --grep "@181"

# 看批次状态 / 列出所有批次
npm run qa:status -- <RUN_ID>
npm run qa:list
```

### 批次会停在审批点

含写操作的批次（`--mode write`）不会自动跑完，会停在 `AWAITING_APPROVAL`：

```bash
npm run qa:approve -- <RUN_ID> --gate write --role QA-值班 --note "回归验证，允许写入测试商机"
npm run qa:reject  -- <RUN_ID> --gate write --role QA-值班 --note "样本未就绪"
npm run qa:resume  -- <RUN_ID>
```

这是**设计如此**：写操作必须有人明确点头，审批记录会落盘。

### 结果怎么读

```
reports/runs/<RUN_ID>/
  plan.json      本次计划（跑了什么、什么环境）
  preflight.json 开跑前的 5 项前置检查
  results.json   Playwright 原始结果
  manifest.json  批次元信息（条数、耗时、git commit）
  gate.json      门禁结论
  evidence/      每条失败用例的截图 / 响应体 / 失败摘要
```

**门禁结论 PASS ≠ 全绿**。PASS 的含义是：*只有台账里已登记的问题，没有新增红、没有覆盖倒退*。
看结论请永远看 `gate.json`，不要看 Playwright 的通过率。

---

## 3. 常用速查

| 我想… | 命令 |
|---|---|
| 快速看用例清单（不执行） | `npm run test:list` |
| 只跑 P0 | `npm run test:p0` |
| 代码健康自检 | `npm run qa:check` |
| 完整自检（含维护性） | `npm run qa:check:full` |
| 需求索引重建 | `npm run req:tables && npm run req:index` |
| AI 生成用例：算缺口 + 出提示词 | `npm run ai:plan -- --req REQ-xxx` |
| 校验 AI 草稿（五道门） | `npm run ai:validate -- --file <batch>/draft.jsonl` |
| 合并草稿进用例表 | `npm run ai:merge -- --file <batch>/validated.jsonl [--commit]` |
| 校验用例表结构 | `npm run table:check` |
| 回填执行结果到表 | `npm run table:backfill`（`--dry-run` 先看；`--reset-missing` 把未跑用例标未执行） |
| 校验用例清单 | `npm run catalog:check` |
| 需求 ⇄ 用例溯源 | `npm run check:traceability` |
| 校验断言注册表与实现 | `npm run check:oracle` |
| 断言口径自检（谓词/强度） | `npm run oracle:selftest` |
| 校验分层依赖方向 | `npm run check:layers` |
| 校验 spec 没绕过统一入口 | `npm run check:entry` |
| 校验编号与标题的断言一致 | `npm run check:scope` |
| 重新生成 spec 骨架 | `npm run specs:append`（不覆盖已有）／`specs:gen -- --force` |
| 两次执行结果对比（新增红/修复/抖动） | `npm run results:diff -- <旧> <新>` |
| 首次 bootstrap 种子表 | `npm run table:build` |
| 重建索引并检查需求追溯 | `npm run qa:pipeline` |
| 官方 Agent 辅助开发（可选，非正式流程） | 见 [`agents/README.md`](agents/README.md) |
| 看 HTML 报告 | `npm run report` |
| 维护性评分 | `npm run audit:maintainability` |
| AI 生成质量离线评测（对比基准） | `npm run qa:eval`（详见 [`eval/README.md`](eval/README.md)） |
| 评测体系自测（不读模型） | `npm run check:eval` |

---

## 4. 新增需求的正确做法

**完整步骤见 [`docs/测试流程说明.md`](docs/测试流程说明.md) 第四节。** 要点：

1. 需求文档更新后先跑 `npm run req:index`，新的条款会被分配 `REQ-*` 编号。
2. **用例写在表里，不写在 `config/case-catalog.mjs` 里**。推荐走 AI 生产段：
   `npm run ai:plan -- --req REQ-xxx` → 外部 AI 产出 `draft.jsonl` → `npm run ai:validate -- --file …`
   → `npm run ai:merge -- --file …`（默认 dry-run，`--commit` 出副本，`--in-place --yes` 才写原表）。
   手工加就直接改 `docs/测试用例表-1.8.1-*.xlsx` 的「用例总表」，按表头填。
3. `npm run check:oracle` → `npm run oracle:selftest` → `npm run specs:append` → `npm run qa:check`，走完。
   script 用例的 `assert.type` 必须是已注册类型；长尾场景用 `ui.expect`（语义 ref + 谓词，ref 在 `src/pages/elements.ts`），
   不必为每个场景新增 TS 解释器。
4. **用例只能从 `src/fixtures/*` 导入 `test`/`expect`**，不能直接 `import from '@playwright/test'`——否则会丢掉失败自动取证。`qa:check` 的 `spec-entry` 步会拦住这种情况。
5. **断言复用 `src/capabilities/oracles`**：spec 里不写断言，只写 `run*Assertion(…, caseById('编号'), testInfo)`。
6. **已知缺口用 `blocked.knownDefect(id, 原因, 复查期限)` 表达**，同时登进 `docs/known-failures-1.8.1.json`。只写代码不登台账，门禁会判「预期失败未登记」。
7. 确实不测的需求，登进 `docs/requirement-waivers.json` 并写明原因（≥8 字），否则溯源检查直接红。**已被用例覆盖的需求不得出现在豁免表里**（会被判成「用豁免掩盖缺口」，脚本里已有断言防这一步）。
8. 跑 `npm run qa:check`，必须通过。

### 用例表怎么来的

**表是唯一事实源**（`docs/测试用例表-1.8.1-<YYYYMMDD>.xlsx`），`expandCatalog()` 直接读它；
`config/case-catalog.mjs` 只在首次 bootstrap 时用（`npm run table:build` 从种子生成第一张表）：

- 文件名：`docs/测试用例表-1.8.1-<YYYYMMDD>.xlsx`（版本号取自 `config/project.mjs` 的 `DEFAULT_VERSION`）。
- 四个工作表：`用例总表`（按模块 → 需求章节两级分组）、`需求覆盖对照`、`统计`、`执行历史`。
- `用例总表` 每行带**需求摘要原文**；评审不用翻需求文档。
- 新增行由 `ai:merge` 追加（同步覆盖页），或人工在表里追加；编号显式维护，不再由清单顺序分配。
- 「执行状态 / 执行结果 / 执行批次 / 耗时 / 证据 / 错误指纹」由 `npm run table:backfill` 写入，
  `执行历史` 页按 `(批次, 编号)` 追加，同一批次重跑只补不重。
- 默认只写本次结果里出现的用例，其余行保留上次状态（「执行批次」列标明来源批次）；
  想让总表严格反映"最近一次"，加 `--reset-missing`。
- `qa:check` 的 `case-table` 步校验「表能被运行时完整读入 + 编号不重复 + 覆盖页无缺口」。

---

## 5. 目录结构

```
specs/            用例（按模块分目录：ai/ market/ promotion/）。
                  每个用例体只有一行：runUiAssertion(ui, caseById('AI-012'), testInfo)
src/
  config/         环境与配置的唯一入口
  data/           测试数据：语料（corpus）、样本（samples）、周期（period）、路径（endpoints）
  fixtures/       测试夹具（session / status / samples / mail / evidence …）
  clients/        接口客户端（唯一的调用风格与校验）
  pages/          页面对象（DOM 选择器只在这里）
  capabilities/   断言能力
    oracles/        断言的「验什么」→「怎么验」：按 assert.type 一一对应的解释器
scripts/          质量检查、门禁、批次编排
  lib/            纯函数核心（门禁判定、用例编号、清单展开、需求溯源）
  case-table/     用例表生成与校验（Python + openpyxl）
  reviewed/       审核表 → 清单 的溯源工具（extract-reviewed-table.mjs 抽表格三列）
config/
  project.mjs     版本档案（版本 → 标签/台账/基线/环境键）
  modules.mjs     模块注册表（编号前缀 → 中文名 + 承接的需求章节）
  oracles.mjs     断言类型注册表（assert.type 的取值域，唯一事实源）
  params.mjs      数据参数（会随环境/月份变化的样本值 + 环境变量覆盖）
  case-catalog.mjs  首次建表种子与运行时取用例的兼容入口
docs/
  requirements/   需求原文与机器索引
  requirement-governance/
                  需求版本快照（versions/）、变更记录（changes/）、
                  资产状态与健康度（assets/）、回归计划与历史（regressions/）
  datasets/       业务语料（ai-keywords.json：问句/关键词，换环境只改这里）
  测试流程说明.md   编号规则与整条链路（最新）
  requirement-waivers.json  需求豁免登记（未覆盖必须写明理由，否则溯源红）
  known-*-1.8.1.json  台账；baseline/1.8.1.json 基线
eval/              AI 生成质量的离线评测层（Golden Dataset / 指标 / Baseline / 门禁）
  datasets/        标准答案（expected/）与记录态候选输出（outputs/），样本全部脱敏
  scripts/         评测引擎：normalize / metrics / evaluate
  baselines/       人工认可的基准（改基准必须署名）
  reports/         每次评测的 JSON + Markdown 报告
reports/runs/     批次产物（不入库）
```

### 分层与依赖方向

```
src/config + src/data  →  src/clients  →  src/pages  →  src/capabilities/oracles  →  specs/
```

- **选择器只允许出现在 `src/pages`**：`check:oracle` 会扫 `src/capabilities/oracles`，出现 `page.locator` / `getByRole` 直接失败。
- **业务字面量只允许出现在 `src/data` 与 `docs/datasets`**：`check:data-coupling` 扫描 specs + 清单，`prompt: '<中文问句>'`、`from: '2026-06-01'` 这类写法一律报错。
- **断言的取值域在 `config/oracles.mjs`**：script 用例的 `assert.type` 必须在注册表里，且必须在 `src/capabilities/oracles/<tier>/` 有同名实现，否则 `check:oracle` 失败。
- **端层一致**：`api.*` 只能给 `tier: 'api'` 的用例用，`ui.*` 只能给 `ui` 用例用；静态检查与运行期各拦一次。
- **写操作用例**（MARKET-006/007）带 `requiresWrite: true`，没有 `ALLOW_WRITE=1` 时**跳过并登记**，绝不静默通过。

### 新增一条断言类型的规范流程

1. `config/oracles.mjs` 加一行 `{ tier, summary, required, optional }`；
2. `src/capabilities/oracles/<tier>/<name>.ts` 导出同名函数，只调用 `src/pages` 的语义方法与 `assert-strength` 的三族断言；
3. `src/capabilities/oracles/<tier>/index.ts` 注册；
4. 清单里给用例写 `assert: { type: '<tier>.<name>', ... }`；
5. `npm run check:oracle` → `npm run specs:gen` → `npm run qa:check` 三步全绿。

---

## 6. 出问题先看哪里

| 现象 | 先看 |
|---|---|
| preflight 失败 | `reports/runs/<RUN_ID>/preflight.json`，它写明是哪一项没过 |
| 用例红了一片 | 是否 `ECONNREFUSED`——多半是环境不通，不是产品缺陷 |
| 门禁 BLOCK 说「必测用例未执行」 | `--grep` 与版本标签不匹配，用 `npm run test:list` 核对 |
| 门禁 BLOCK 说「新增失败」 | 真回归；确认后在 `docs/known-failures-1.8.1.json` 登记并给出复查期限 |
| 溯源检查报「需求单元没有用例覆盖」 | 补用例，或在 `docs/requirement-waivers.json` 登记豁免原因 |
| `specs:gen` 之后编号异常变化 | 检查 CASE_TABLE 与表内显式编号；不要重新分配已有编号 |
| `case-table` 步红 | 按错误检查表头、模型与展示列一致性，不要重建覆盖已评审用例表 |
| 换了环境后什么都失败 | 检查 `.env` 的 `BASE_URL` / `BASE_URL_181` / `TOKEN`；**不要**拿旧台账 + `--gate` 跑第一批 |

---

## 7. 平台说明

- Windows / macOS / Linux 均可运行。
- 脚本一律通过 `process.execPath` 直接执行 JS 入口，不依赖 shell、不写死任何绝对路径。
- Linux 下 `npm run setup` 会顺带安装浏览器所需的系统依赖；Windows 上该参数自动降级。
- 中文报告需要中文字体，Linux 服务器建议安装 `fonts-noto-cjk`。
