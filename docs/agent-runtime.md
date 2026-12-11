# 通用 Web Agent 执行

保留 `qa:start → review.xlsx → qa:continue → report.md`。需求解析、图片证据、规则提取、场景规划、人工审核和历史批次继续使用原有链路。正式运行通过模型 API 和 Playwright 完成，不要求安装 Codex CLI 或 Playwright MCP。

## 配置与启动

```dotenv
QA_AI_PROVIDER=deepseek
QA_AI_API=chat_completions
QA_AI_MODEL=填写实际支持工具调用的模型名
QA_AI_BASE_URL=https://api.deepseek.com
QA_AI_API_KEY=填写密钥

# 可选：按阶段使用不同模型，未填写的阶段沿用 QA_AI_MODEL
QA_AI_MODEL_PLANNER=
QA_AI_MODEL_GENERATOR=
QA_AI_MODEL_EXECUTOR=
QA_AI_MODEL_REVIEWER=
QA_AI_MODEL_VISION=

# 可选：执行期截图视觉观察（默认关闭，只做观察，不参与判定）
QA_VISION_LIVE=0
QA_VISION_MODEL=
QA_VISION_API_KEY=
QA_VISION_BASE_URL=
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
  "expected": [{"id":"E1","text":"刷新后同一条成果仍显示已收藏","ruleId":"RULE-0001-01",
    "verification": {"kind":"textEquals","targetHint":"收藏状态","value":"已收藏","requiresReload":true}}]
}
```

模块、需求编号和规则编号均取自本任务，示例中的编号不能照抄。规则阶段存在时，预期逐条绑定真实 `ruleId`。

### 验证契约（verification）

`text` 是给人读的预期，`verification` 是程序执行时必须遵守的比较方式。执行器只能按已审核的 `kind` 与 `value`
去浏览器读真实值；模型在执行时既不能填预期值，也不能改谓词：

| 字段 | 含义 |
|---|---|
| `kind` | 通用浏览器比较方式，见下表 |
| `targetHint` | 帮助定位页面元素的自然语言提示，不参与判定 |
| `value` | 已审核的预期值（`visible`/`hidden` 不写） |
| `attribute` | 仅 `attributeEquals` 使用，禁止凭据类属性 |
| `requiresReload` | 是否必须在 reload 之后检查（持久化、重新进入、跨页保持） |

| kind | 比较 |
|---|---|
| `visible` / `hidden` | 元素可见 / 不可见 |
| `textEquals` / `textContains` | 元素文本完全一致 / 包含 |
| `valueEquals` | 输入框值 |
| `checked` | 选中状态（布尔） |
| `count` | 元素数量（非负整数） |
| `attributeEquals` | 指定属性值 |
| `urlEquals` / `urlContains` | 当前 URL 完全匹配 / 包含 |

这里全部是通用能力，不需要为业务新增解释器。审核表的「验证方式」列展示的就是这份契约；
修改该列会改变审批哈希，必须重新审核。历史 `schemaVersion: 3` 任务没有 `verification` 时仍可读取，
但前置检查会拦下并要求重新生成、重新审核验证方式，不会带病执行。

| 模式 | 执行契约 |
|---|---|
| agent | 首版支持 Web UI；自然语言步骤和预期，不绑定业务 Action/Ref/Oracle |
| script | 保持现有结构化动作和断言的严格校验 |
| manual | 保留完整设计并填写 `manualReason`，自动执行记录为 BLOCKED，留给人工执行 |

非 Web、纯视觉、邮件、埋点和文件上传等首版未提供通用工具的能力，使用现有 script 或 manual。不因缺 Page Object 而删除测试设计。一个场景可以关联多条独立用例。

执行模式、写操作声明、角色、预期和验证方式都保存在模型定义中，并受审核表及审批哈希约束。审核表的「验证方式」列由模型投影生成，供审核人确认「准备怎么证明通过」；修改该列或可见文字后，必须 `qa:revise` 重新生成并审核。

## 登录和执行策略

`QA_AGENT_AUTH_MODE=kec` 复用本项目登录注入，按 `identity` 选 TOKEN、VIEWER_TOKEN、PROVIDER_TOKEN。普通角色不会使用管理员 token 兜底。非管理员角色还需用 `QA_AGENT_VIEWER_USER_INFO` / `QA_AGENT_PROVIDER_USER_INFO` 配置对应用户信息 JSON，完整替换管理员信息。

其他系统使用：

- `storage`：加载 Playwright storageState 文件；管理员用 `QA_AGENT_STORAGE_STATE`，其他角色分别用 `QA_AGENT_VIEWER_STORAGE_STATE`、`QA_AGENT_PROVIDER_STORAGE_STATE`。
- `none`：不注入登录态，可测试公开系统或由用例通过公开流程准备状态。
- `identity=anonymous`：任何模式下都不注入凭据。

每条 Agent 用例新建独立浏览器上下文，清除基础项目的管理员请求头。首版串行执行；服务端业务数据仍需使用独立样本、账号和 QA 命名空间隔离。

写操作需要同时满足：已审核用例声明 `sideEffects=write`、`ALLOW_WRITE=1`、`QA_TEST_ENVIRONMENT=1`。策略在批准时冻结；之后修改策略或项目配置需重新审核。前置检查与运行时使用同一策略，缺授权记录 BLOCKED。

写请求还有两道限制，同样在批准时冻结：

- `QA_AGENT_MAX_WRITE_REQUESTS`（默认 8，1–50）：单条用例允许发起的写请求总数，超过即中止该请求并记 `requestBlocked`。
- `QA_AGENT_WRITE_PATHS`：写接口白名单，逗号分隔完整路径，可用末尾 `*` 作前缀（如 `/api/favorite,/api/outcome/*`）。不配置表示只按 origin 与方法拦截。

默认只访问被测 origin；其他 API 或资源域名用 `QA_AGENT_ALLOWED_ORIGINS` 明确配置。只读用例阻止非 GET/HEAD/OPTIONS 请求；确认属于查询的 POST 可逐路径加入 `QA_AGENT_READ_POST_PATHS`。不要将写接口加入此表。HTTP 方法无法识别通过 GET 改数据的业务，因此测试账号的服务端权限仍应限制写入。

## 工具与判定

工具包括 navigate、snapshot、click、fill、select、press、reload、wait、check、screenshot、tabs、switchTab、finish，
以及执行能力扩展的 hover、doubleClick、scroll、drag、waitForResponse、networkSummary。没有 shell、任意代码执行、文件编辑或修改预期工具。优先可访问性定位；iframe 与多页签可显式选择。操作后必须重新观察。

`check` 只接受 `expectedId`、`target`、`predicate`，预期值与比较方式来自审核后的 `verification`；
谓词与契约不一致、预期缺少契约、检查目标不唯一或不存在，都会拒绝该检查并留下记录。截图作为检查证据必须真实存在。

`QA_AGENT_MAX_ROUNDS`（默认 40）、`QA_AGENT_CASE_TIMEOUT_MS`（默认 480000）、`QA_AGENT_TOOL_TIMEOUT_MS`（默认 10000）限制成本和执行时长。工具调用按序执行；相同调用 ID 的重放只回送原结果，不重复提交。

`QA_VISION_LIVE=1` 时，截图会先保存为证据，再交给视觉模型描述并把描述返回执行器，用于图表、Canvas、复杂布局等
可访问性快照不足的场景。视觉只负责观察和定位，PASS/FAIL 仍由真实浏览器检查与验证契约决定；视觉调用失败时
截图照常保留，执行继续。

每条预期需要实际浏览器检查，记录实际值、比较条件、目标、调用 ID、顺序、URL、截图和时间。执行器完成后，用单独的只读模型会话复核检查是否覆盖预期语义；复核不能产生实际值或决定 PASS。最终结果由程序结合真实检查计算。

| 结果 | 含义 |
|---|---|
| PASS | 步骤完整，所有预期均有适当的实际检查且通过 |
| FAIL | 有效检查观察到与预期不符 |
| BLOCKED | 缺少角色、登录态、授权或需要人工执行 |
| INCONCLUSIVE | 已尝试，但定位、模型、验证方法或证据不足 |
| SKIP / NOT_RUN | 明确跳过 / 未执行 |

判定按固定优先级计算：有被策略阻止的请求 → INCONCLUSIVE；存在「契约一致且复核通过」的真实失败 → FAIL；
其余只有「全部预期 PASS + 步骤复核通过 + 正常 finish + 无错误」才 PASS，任何一环缺失都是 INCONCLUSIVE。
刷新后验证只看契约的 `requiresReload`，不再从预期文本里猜。

“成功提示”不能代替记录类型、字段或持久化；单独截图、模型口头宣称成功、缺失检查文件、复核未通过都不能产生 PASS。

`agent-session.json` 保存工具轨迹及复核，`agent-result.json` 保存逐条预期和结果：
`schemaVersion`、`provider`/`model`（实际调用的模型）、`promptVersion`、起止时间与 `durationMs`、
`usage`（token 汇总）、`writeRequests`、`vision`、`expectedRecords`（每条预期的契约、实际值、检查截图、调用 ID、复核结论）。
截图、Trace、console/network 日志进入原运行清单。`traceability.json` 同时保存设计绑定与运行检查。
Excel 可回填 INCONCLUSIVE，报告分别统计设计覆盖、执行尝试和验证通过。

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
