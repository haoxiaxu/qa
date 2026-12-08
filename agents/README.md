# Playwright 智能体接入

安装器通过当前工程锁定的 Playwright CLI 生成官方 Codex 定义，再注入项目契约。模型由运行 Codex 的宿主提供，框架不内置第二套模型密钥。

1. `npm run agents:install` 安装 Planner / Generator。重新载入项目以发现新定义。
2. `npm run agents:plan -- --req REQ-331-01` 生成包含需求原文、现有用例、能力契约的任务包。把输出请求交给 `playwright_test_planner`；装有 Codex CLI 时可加 `--execute`。
3. Planner 用真实环境探索并保存 `plan.json`。`npm run agents:generate -- --batch reports/agents/<任务目录>` 校验需求关联和观察证据后生成 Generator 请求。
4. Generator 输出 schemaVersion 2 草稿，走 `ai:validate → ai:merge --commit` 得到工作簿副本。将 `CASE_TABLE` 设置为该副本，再生成 spec、检查并通过 `qa:run` 执行。

`--execute` 使用本机 Codex CLI；可用 `CODEX_BIN` 指定其可执行文件绝对路径。没有 CLI 时，在桌面端以 qa-automation 为项目目录重新载入，并把 request.md 交给已安装的对应智能体即可。任务包的生成本身不会调用模型或访问平台。

`playwright.agents.config.ts` 只用于探索 seed。正式回归仍使用 `playwright.config.ts`，不会把探索算成测试通过。

新模型的步骤和预期是对象数组。ui.expect 从动作和 check 编译执行；具名解释器通过 verifies 明确关联预期，业务语义仍需审核和实测。旧表继续以 schemaVersion 1 适配读取，不自动改写已评审的内容；覆盖维度未知时不从标题猜测。

原表在批次启动时绑定并复制为 `reports/runs/<批次>/cases.xlsx`，执行与结果解析读取快照。回写仅针对绑定原表；定义变化、文件锁冲突和回写错误均保留在可重试阶段。修改结果列不会使定义快照失效。

## Healer（在生成链路就绪后启用）

`npm run agents:healer:install` 安装第三个官方智能体。`npm run agents:heal -- --run <失败批次>` 创建修复任务并冻结原始证据与当前工作区基线；将生成的请求交给 `playwright_test_healer`。

Healer 仅能修改已有页面对象和等待辅助函数；修改测试预期、删除断言、增加跳过、改台账或覆盖原报告会导致验收失败。产品缺陷保持失败。它必须另跑一个 `qa:run` 批次，然后执行 `npm run agents:heal:verify -- --batch <修复任务目录> --run <新批次>`。验收结果保存为 `repair-verification.json`。

完整性校验是修复验收条件，不能代替对新旧定位所指业务对象的审核。原失败证据和修复后证据分批保留，表格执行历史保留两次记录。
