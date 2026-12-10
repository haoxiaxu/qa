# 官方 Playwright Test Agents（可选辅助开发工具）

Planner / Generator / Healer 是 Playwright 官方的三个 Test Agents。在本工程里它们是**可选的辅助开发工具**：用于新模块摸底、代码辅助开发和人工判定后的脚本修复，**不属于正式测试生产流程**。

正式生产流程只有三条命令：

```powershell
npm run qa:start      # 导入需求、探索、规划、生成审核表，停在人工审核
npm run qa:continue   # 审核通过后执行、取证、有限修复复测、回写原表
npm run qa:revise     # 修改步骤/预期后重新编译并再次等待审核
```

正式流程里的 AI 阶段直连 DeepSeek（`QA_AI_API=chat_completions`），失败自动修复只有 **Diagnosis Engine + `directRepair`**。`qa:start` / `qa:continue` / `qa:revise` **不会启动** 这三个官方 Agent；这条约束由 `scripts/tests/agents.test.mjs` 静态断言守住（`npm run check:agents`）。

## 两套流程怎么分

| | 正式 QA 生产流程 | 官方 Agent 辅助开发 |
|---|---|---|
| 入口 | `qa:start` / `qa:continue` / `qa:revise` | `npm run agents:*` 生成任务包 + 自己的 Agent 客户端 |
| 模型通道 | DeepSeek 直连（chat_completions） | 官方 Agent 定义 + 项目 MCP（`.codex/agents/*.toml`） |
| 失败修复 | Diagnosis Engine + `directRepair`（唯一自动修复） | 官方 Healer，人工触发、独立批次验收 |
| 产出 | 审核表 → 快照 → 执行 → 原表回写 | `plan.json` / `draft.jsonl` / 定位补丁，人工确认后另行采纳 |
| 触发方式 | 命令驱动，自动跑到审批点 | 全部人工触发，不进入任何自动链路 |

## 三个角色的职责边界

### Planner — 页面探索与流程摸底

- 只用于**新业务模块**的页面探索、流程摸底、能力缺口盘点。
- 输出 `plan.json`（场景 + 步骤 + 需求预期 + 真实观察证据）**必须人工确认**，证据为空不允许进入生成阶段。
- 不直接生成正式测试用例，不修改已审核通过的测试资产，不执行写操作（任务包里 `allowWrite: false`）。

### Generator — 代码辅助开发

- 只用于辅助开发 Page Object、UI Action、Oracle、测试代码。
- 生成代码**必须进入独立分支**，不允许直接覆盖正式测试代码，不允许改已评审的用例定义。
- 必须通过 `npm run check:types`（tsc）、`npm run check:oracle`（契约注册）、`npm run check:layers` / `check:scope` 等静态检查，并跑过 Playwright 测试才算可用。
- 草稿仍走 `ai:validate → ai:merge`（默认 dry-run），是否入表由人决定。

### Healer — 人工判定后的脚本修复

- **默认不参与**正式自动化测试流程。
- 仅在人工确认「属于自动化脚本/定位问题，不是产品缺陷」后使用；`--reason` 是必填项，会写入任务包并作为验收条件。
- 不允许修改测试预期、删除断言、增加跳过/吞错/强制点击，也不允许修改台账与执行结果；产品缺陷保持 FAIL。
- 修复后必须另跑一个**独立批次**，该批次要完成审批与回写，原失败用例要真实通过（跳过、预期失败、重试都不算）。
- 不能与 `directRepair` 并行修复同一批失败用例：检测到正式工作流正在执行/修复同一组用例时，`prepare` 直接拒绝。

## 安装

```powershell
npm run agents:install                     # Planner + Generator（默认）
npm run agents:install -- --only healer    # 只装一个角色，三个角色都支持独立安装
npm run agents:install -- --only planner,generator
npm run agents:install -- --with-healer    # 三个都装（旧参数，等价于 --only planner,generator,healer）
npm run agents:install -- --output <目录>  # 装到工程内指定目录（相对工程根）
```

定义写到 `.codex/agents/playwright_test_{planner,generator,healer}.toml`，安装前会把同名旧定义备份到 `reports/agents/install/<时间戳>/`；未选中的角色只保留官方原始定义在备份目录里，不会被激活。新增或替换定义后需要重新载入项目才能发现。

定义里的 MCP 使用工程内 CLI 与绝对路径配置（`playwright.agents.config.ts`），并通过 `DOTENV_CONFIG_PATH` 读取项目 `.env`，不读取、也不修改用户全局 Codex 配置。安装器还会把 `agents/policies/*.md` 的仓库契约追加进 `developer_instructions`，官方通用示例与项目契约冲突时以仓库契约为准。

## 使用方式（任务包）

```powershell
# 1) 生成 Planner 任务包：复用某个工作流任务的需求索引与审核表（推荐）
npm run agents:plan -- --task <工作流任务号> --req REQ-181-331-01

# 或显式指定索引/用例表；都没有时先重建全局索引
npm run agents:plan -- --index docs/requirements/index.json --table docs/测试用例表-1.8.1-*.xlsx --req REQ-181-331-01
npm run req:index

# 2) 把任务目录交给 playwright_test_planner，产出 plan.json 后人工确认观察证据
# 3) 校验规划并生成 Generator 任务包
npm run agents:generate -- --batch reports/agents/<任务目录>

# 4) 把任务目录交给 playwright_test_generator，草稿按 ai:validate → ai:merge 处理
npm run ai:validate -- --file reports/agents/<任务目录>/draft.jsonl
npm run ai:merge -- --file reports/agents/<任务目录>/validated.jsonl    # 默认 dry-run
```

任务包只冻结输入，不产生结论：

- `task.json`：需求原文、现有用例、能力契约（refs / actions / oracles / predicates / 数据键）、用例表快照绑定、`boundary` 标记（`mode: dev-assist`、`production: false`、`humanConfirmation: true`）。
- `request.md`：交给官方 Agent 的说明与边界提醒。
- `cases.xlsx`：任务开始时的用例表快照，`verifyCaseBinding` 会校验源表与快照的 `definitionHash` 一致，防止「探索时看的表」和「生成时用的表」不是一份。

Healer 任务包：

```powershell
npm run agents:heal -- --run <失败批次> --reason "定位器失效，页面结构变更，非产品缺陷"
npm run agents:heal:verify -- --batch reports/agents/<修复任务目录> --run <新批次>
```

`prepare` 会做三件事：冻结原始证据（`original-*.json`）；记录当前工作区基线（只允许 `src/pages/*.ts` 与 `src/fixtures/wait.ts` 变更）；拒绝没有 write 审批的写批次、以及和 `directRepair` 抢同一批用例的任务。`verify` 把结论写到 `repair-verification.json`，任一条件不满足即 `accepted: false` 并退出码 1。

## 模型通道

官方 Agent 定义通过项目 `.env` 取被测地址与登录态；框架侧的 AI 阶段（规划/生成/修复）使用同一份 `.env` 里的 DeepSeek 配置：

```dotenv
QA_AI_PROVIDER=deepseek
QA_AI_MODEL=deepseek-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_API_KEY=你的真实Key
```

`npm run ai:doctor` 只查本地配置与连通性，不调用模型；`npm run ai:doctor -- --check-api` 会发一条最小请求。公司网关的写法（`/v1` + `QA_AI_API=chat_completions` + `DEEPSEEK_ALLOW_HTTP=1`）见 README 的「环境变量」一节。任务包不会记录 Key。

## 已停用的参数

- `--execute`：不再启动 Codex 执行器跑任务。`agents:plan --execute` / `agents:generate --execute` / `agents:heal --execute` 会直接报错并提示正确入口，保留该参数只为让旧脚本得到明确提示，而不是静默改变行为。
- `--explore`：仅保留给单测替身，不再触发现场探索。

## 与正式流程共享的部分

官方 Agent 不引入新的数据库、用例格式或执行框架：用例仍是同一张 xlsx（schemaVersion 2，旧表兼容读取）、同一套断言能力（`config/oracles.mjs` + `src/capabilities/oracles`）、同一套审批冻结与结果回写。官方 Agent 的产出在人工采纳前，对正式流程不产生任何影响。
