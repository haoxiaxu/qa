# 通用 Web Agent 执行

保留 `qa:start → review.xlsx → qa:continue → report.md`。需求解析、图片证据、规则提取、场景规划、人工审核和历史批次继续使用原有链路。正式运行通过模型 API 和 Playwright 完成，不要求安装 Codex CLI 或 Playwright MCP。

## 配置与启动

```dotenv
QA_AI_PROVIDER=deepseek
QA_AI_API=chat_completions
QA_AI_MODEL=填写实际支持工具调用的模型名
QA_AI_BASE_URL=https://api.deepseek.com
QA_AI_API_KEY=填写密钥
```

其他 OpenAI 兼容网关使用同一套通用字段。`DEEPSEEK_BASE_URL`、`DEEPSEEK_API_KEY` 保持兼容，通用字段优先。网关地址填 API 根路径（包含需要的 `/v1`）；也接受完整 `/chat/completions` 地址。

```powershell
npm run qa:init
npm run ai:doctor -- --check-api
npm run qa:start -- --doc "需求.docx" --version 2.0
# 审核 review.xlsx 的用例、范围排除、规则和图片证据
npm run qa:continue -- --task <任务编号> --approved
npm run qa:task -- --task <任务编号>
```

doctor 会验证普通 JSON 响应、工具调用和 `tool_call_id` 续传。通过文本连通性探测不代表支持 Agent。

## 用例契约

旧 schemaVersion 1/2 用例仍按 `script` 读取，不批量改写历史表。新版为 schemaVersion 3：

```json
{
  "schemaVersion": 3,
  "executionMode": "agent",
  "sideEffects": "write",
  "identity": "admin",
  "id": "MARKET-001",
  "module": "成果集市",
  "title": "收藏后刷新保留状态",
  "reqs": ["REQ-200-0001-01"],
  "tier": "ui",
  "prio": "P1",
  "dimension": "consistency",
  "fingerprint": "REQ-200-0001-01|consistency|favoritePersist",
  "preconditions": ["存在指定的未收藏成果，当前角色具备收藏权限"],
  "inputs": [],
  "steps": [{"id":"S1","text":"打开指定成果，收藏后刷新页面"}],
  "expected": [{"id":"E1","text":"刷新后同一条成果仍显示已收藏","ruleId":"RULE-0001-01"}]
}
```

模块、需求编号和规则编号均取自本任务，示例中的编号不能照抄。规则阶段存在时，预期逐条绑定真实 `ruleId`。

| 模式 | 执行契约 |
|---|---|
| agent | 首版支持 Web UI；自然语言步骤和预期，不绑定业务 Action/Ref/Oracle |
| script | 保持现有结构化动作和断言的严格校验 |
| manual | 保留完整设计并填写 `manualReason`，自动执行记录为 BLOCKED，留给人工执行 |

非 Web、纯视觉、邮件、埋点和文件上传等首版未提供通用工具的能力，使用现有 script 或 manual。不因缺 Page Object 而删除测试设计。一个场景可以关联多条独立用例。

执行模式、写操作声明、角色和预期都保存在模型定义中，并受审核表及审批哈希约束。修改可见文字或执行模式后，必须 `qa:revise` 重新生成并审核。

## 登录和执行策略

`QA_AGENT_AUTH_MODE=kec` 复用本项目登录注入，按 `identity` 选 TOKEN、VIEWER_TOKEN、PROVIDER_TOKEN。普通角色不会使用管理员 token 兜底。非管理员角色还需用 `QA_AGENT_VIEWER_USER_INFO` / `QA_AGENT_PROVIDER_USER_INFO` 配置对应用户信息 JSON，完整替换管理员信息。

其他系统使用：

- `storage`：加载 Playwright storageState 文件；管理员用 `QA_AGENT_STORAGE_STATE`，其他角色分别用 `QA_AGENT_VIEWER_STORAGE_STATE`、`QA_AGENT_PROVIDER_STORAGE_STATE`。
- `none`：不注入登录态，可测试公开系统或由用例通过公开流程准备状态。
- `identity=anonymous`：任何模式下都不注入凭据。

每条 Agent 用例新建独立浏览器上下文，清除基础项目的管理员请求头。首版串行执行；服务端业务数据仍需使用独立样本、账号和 QA 命名空间隔离。

写操作需要同时满足：已审核用例声明 `sideEffects=write`、`ALLOW_WRITE=1`、`QA_TEST_ENVIRONMENT=1`。策略在批准时冻结；之后修改策略或项目配置需重新审核。前置检查与运行时使用同一策略，缺授权记录 BLOCKED。

默认只访问被测 origin；其他 API 或资源域名用 `QA_AGENT_ALLOWED_ORIGINS` 明确配置。只读用例阻止非 GET/HEAD/OPTIONS 请求；确认属于查询的 POST 可逐路径加入 `QA_AGENT_READ_POST_PATHS`。不要将写接口加入此表。HTTP 方法无法识别通过 GET 改数据的业务，因此只读账号的服务端权限仍应限制写入。

## 工具与判定

工具包括 navigate、snapshot、click、fill、select、press、reload、wait、check、screenshot、tabs、switchTab、finish。没有 shell、任意代码执行、文件编辑或修改预期工具。优先可访问性定位；iframe 与多页签可显式选择。操作后必须重新观察。

`QA_AGENT_MAX_ROUNDS`（默认 40）、`QA_AGENT_CASE_TIMEOUT_MS`（默认 480000）、`QA_AGENT_TOOL_TIMEOUT_MS`（默认 10000）限制成本和执行时长。工具调用按序执行；相同调用 ID 的重放只回送原结果，不重复提交。

每条预期需要实际浏览器检查，记录实际值、比较条件、目标、调用 ID、顺序、URL、截图和时间。执行器完成后，用单独的只读模型会话复核检查是否覆盖预期语义；复核不能产生实际值或决定 PASS。最终结果由程序结合真实检查计算。

| 结果 | 含义 |
|---|---|
| PASS | 步骤完整，所有预期均有适当的实际检查且通过 |
| FAIL | 有效检查观察到与预期不符 |
| BLOCKED | 缺少角色、登录态、授权或需要人工执行 |
| INCONCLUSIVE | 已尝试，但定位、模型、验证方法或证据不足 |
| SKIP / NOT_RUN | 明确跳过 / 未执行 |

“成功提示”不能代替记录类型、字段或持久化；刷新预期额外要求刷新后的检查。单独截图、模型口头宣称成功、缺失检查文件、复核未通过都不能产生 PASS。自然语言语义对应仍需模型复核，复杂业务首轮应检查逐条证据。

`agent-session.json` 保存工具轨迹及复核，`agent-result.json` 保存逐条预期和结果；截图、Trace、console/network 日志进入原运行清单。`traceability.json` 同时保存设计绑定与运行检查。Excel 可回填 INCONCLUSIVE，报告分别统计设计覆盖、执行尝试和验证通过。

Healer 默认关闭，Agent 不修改源码或测试预期。失败及复测保留原批次。源码或策略改动后，可对旧任务运行 `qa:revise`；已完成任务的审批和运行记录进入 `previousRevisions`，报告另存为带修订号的文件，新版本重新审核。

## 项目模块和页面入口

通过 `QA_PROJECT_CONFIG` 指向 JSON 文件：

```json
{
  "modules": {"DEMO":{"name":"示例业务","sections":{},"pages":[]}},
  "routes": [{"key":"home","module":"DEMO","route":"/"}]
}
```

不配置则使用当前 KEC 模块及已有路由提示。配置新项目时使用项目 routes；没有入口配置则观察首页。页面快照不可用仍按需求生成设计并标记未验证，执行时再动态定位。ActionCatalog 对 Agent 只是可选复用提示。

## 验证

```powershell
npm run check:agent-runtime
npm run check:case-contract
npm run check:workflow
npm run check:types
```

Agent 自测使用本机网页和录制式模型网关，覆盖实际交互、持久化、缺证据、真实不符、工具重放、请求策略、Excel 往返和正式 Playwright 子进程链路；不消耗外部模型额度，也不修改产品测试环境。
