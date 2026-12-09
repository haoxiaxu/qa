# Playwright 智能体接入

新用户优先使用 README 的 `qa:init → qa:start → 审核 review.xlsx → qa:continue --approved` 流程。Codex CLI 已锁定为项目依赖，初始化后从 `node_modules` 启动，运行状态写在项目 `.runtime/codex`；换机器不需要全局安装或依赖个人登录。下述 `agents:*` 是保留的分阶段维护入口。

框架的 AI 阶段使用项目 `.env` 中的 DeepSeek 配置。Codex CLI 只作为独立工具执行器；`--ignore-user-config` 和显式提供方参数让这些任务不读取日常 Codex 的模型、优先级或插件配置。不会修改 `C:\Users\xuhaoxia\.codex\config.toml`，也不会在 Key 缺失或接口失败时切回 OpenAI。

安装器生成的官方 Codex 定义仍可用于手工调用。框架自动执行时直接加载当前 Playwright 包的官方角色说明和该角色的 MCP 工具，再叠加项目约束；不需要额外创建模型子智能体。

## 只让测试框架使用 DeepSeek

在项目根目录 `.env` 中填写（不要把 Key 发到聊天或提交仓库）：

```dotenv
QA_AI_PROVIDER=deepseek
QA_AI_MODEL=deepseek-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_API_KEY=你的真实Key
```

`npm run ai:doctor` 只检查本地配置和 CLI 能力，不调用模型。`npm run ai:doctor -- --check-api` 会发起一条最小模型请求，验证 Responses API 连通性。默认项目模型元数据位于 `config/deepseek-models.json`，与全局模型目录分开。

### 公司 HTTP / Chat Completions 网关

公司网关使用自己的模型标识，以网关 `/models` 返回值为准。例如当前网关可配置为：

```dotenv
QA_AI_PROVIDER=deepseek
QA_AI_MODEL=DeepSeek-V4.1-Flash
DEEPSEEK_BASE_URL=http://36.155.92.159:33301/v1
QA_AI_API=chat_completions
DEEPSEEK_ALLOW_HTTP=1
DEEPSEEK_API_KEY=公司Key
```

`DEEPSEEK_BASE_URL` 推荐填写根路径 `/v1`，也兼容完整 `/v1/chat/completions` 地址；完整地址会自动识别为 Chat 协议。若只填 `/v1`，需显式设置 `QA_AI_API=chat_completions`。非本机 HTTP 地址需要项目级 `DEEPSEEK_ALLOW_HTTP=1`。

Chat 模式会为本次任务启动仅监听本机、需要独立随机令牌的 Responses → Chat 适配服务。它保留命名空间工具、自定义工具、工具结果和图片内容；不支持的会话类型会明确报错。上游使用公司 Key，本地子进程只收到本地令牌。任务结束后关闭服务，不修改日常 Codex 配置。

网关模型别名会使用项目 DeepSeek 能力模板生成任务内的模型元数据，不要求公司别名与官方 `deepseek-flash` 一致。官方 Responses 网关继续使用 `QA_AI_API=responses`，不经过协议适配。

```powershell
# 规划并探索真实环境，AI 请求使用项目 DeepSeek Key
npm run agents:plan -- --req REQ-181-331-01 --execute

# 规划完成后，使用输出的任务目录生成用例
npm run agents:generate -- --batch reports/agents/<任务目录> --execute

# 对失败批次创建并执行 Healer 任务
npm run agents:heal -- --run <失败批次号> --execute
```

阶段调用信息记录在任务目录的 `<角色>-runtime.json`，只包含提供方、模型、地址和执行状态，不记录 Key。`QA_AI_TIMEOUT_MS` 默认 900000（15 分钟）；超时会停止任务。原生脚本回归命令 `qa:run` 不调用模型，仍负责平台执行、取证和结果回写。

1. `npm run agents:install` 安装 Planner / Generator。重新载入项目以发现新定义。
2. `npm run agents:plan -- --req REQ-331-01` 生成包含需求原文、现有用例、能力契约的任务包。把输出请求交给 `playwright_test_planner`；装有 Codex CLI 时可加 `--execute`。
3. Planner 用真实环境探索并保存 `plan.json`。`npm run agents:generate -- --batch reports/agents/<任务目录>` 校验需求关联和观察证据后生成 Generator 请求。
4. Generator 输出 schemaVersion 2 草稿，走 `ai:validate → ai:merge --commit` 得到工作簿副本。将 `CASE_TABLE` 设置为该副本，再生成 spec、检查并通过 `qa:run` 执行。

`--execute` 需要支持 `--ignore-user-config` 的本机 Codex CLI；可用 `CODEX_BIN` 指定其可执行文件绝对路径。不加 `--execute` 只生成任务包；将任务包交给日常聊天则会使用该聊天自己的模型，因此要固定用 DeepSeek 时应使用上述框架命令。

`playwright.agents.config.ts` 只用于探索 seed。正式回归仍使用 `playwright.config.ts`，不会把探索算成测试通过。

新模型的步骤和预期是对象数组。ui.expect 从动作和 check 编译执行；具名解释器通过 verifies 明确关联预期，业务语义仍需审核和实测。旧表继续以 schemaVersion 1 适配读取，不自动改写已评审的内容；覆盖维度未知时不从标题猜测。

原表在批次启动时绑定并复制为 `reports/runs/<批次>/cases.xlsx`，执行与结果解析读取快照。回写仅针对绑定原表；定义变化、文件锁冲突和回写错误均保留在可重试阶段。修改结果列不会使定义快照失效。

## Healer（在生成链路就绪后启用）

`npm run agents:healer:install` 安装第三个官方智能体。`npm run agents:heal -- --run <失败批次>` 创建修复任务并冻结原始证据与当前工作区基线；将生成的请求交给 `playwright_test_healer`。

Healer 仅能修改已有页面对象和等待辅助函数；修改测试预期、删除断言、增加跳过、改台账或覆盖原报告会导致验收失败。产品缺陷保持失败。它必须另跑一个 `qa:run` 批次，然后执行 `npm run agents:heal:verify -- --batch <修复任务目录> --run <新批次>`。验收结果保存为 `repair-verification.json`。

完整性校验是修复验收条件，不能代替对新旧定位所指业务对象的审核。原失败证据和修复后证据分批保留，表格执行历史保留两次记录。
