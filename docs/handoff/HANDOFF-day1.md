# HANDOFF · 全站测试 Day 1

- 分支：`feat/site-inventory`（从 `a3333de` 创建；创建前 `git status` 的 246 项全是未跟踪垃圾文件，已跟踪改动为 0，因此无需 WIP 提交、也无需 cherry-pick）
- 时间：2026-12-14
- 结论：**Day 1 代码与静态资产已完成；14:06 起环境可达、AI 切火山方舟并验证通过，5 条冒烟已跑出结果（4 PASS / 1 BLOCKED）。**
- 14:06 状态更新：平台 `192.168.100.153:8861` 恢复可达，`site:env` 抓到 admin/viewer 两套真实身份（admin 菜单 9 项、viewer 菜单为空）；AI 主通道切到火山方舟 `deepseek-v4-1-flash-261017`，连通性与 `usage` 均有数据。下表保留 13:00 的首次记录并在末尾补「最新状态」列。

## 一、结论先行

| 项目 | 状态 | 依据 |
| --- | --- | --- |
| 路由扫描 → 页面注册表 | 完成 | 106 业务页面 / 95 组件 / 26 动态路由，与评审基线完全一致 |
| API 扫描与写操作审计 | 完成 | 426 前端接口，395 条与后端对上；2 条危险 GET 进入 deny 名单 |
| 请求安全守卫（顺序 + 放行 + 纵深） | 完成，已离线实测 | `site/tests/guard-order.spec.ts` 1 passed |
| 路由解析 / 策略 / 判定单测 | 完成 | 15 passed |
| 环境与账号验证 | ~~未通过~~ **已通过（14:06）** | 首次超时；复测 admin / viewer 的 `getUserInfo` 与 `/api/auth/menu` 都返回 0 |
| AI 网关验证 | ~~未通过~~ **已通过（14:06 起）** | 首次 401；现为火山方舟 `deepseek-v4-1-flash-261017`，`usage` 35/27/62 |
| 5 条代表性页面冒烟 | ~~阻塞~~ **已完成** | 4 PASS + 1 BLOCKED：`web.achievementFairDetail` 缺动态样本，未猜 ID |

## 二、已验证的数字（可复核）

```
node scripts/site/scan-routes.mjs --no-baseline
total 108 = 106 业务页面 + 2 布局容器
web 17 = 16 页面 + 1 布局；platform 91 = 90 页面 + 1 布局
distinctComponents 95；dynamic 26
list 32 / detail 35 / form 23 / dashboard 2 / custom 14
CommonTable 36；SearchForm 25；两者都有 23
```

- 106 / 95 / 26 三个关键数与评审给出的基线一致；`CommonTable 36 / SearchForm 25 / 23` 也与评审独立清点一致。
- 第一次扫描曾得到 37 / 29 / 25，原因是把注释里出现的组件名和「引入未使用」算成了页面能力；改为只认模板标签后与基线吻合。这条差异已写进单测，后续谁改坏了会直接红。

```
node scripts/site/scan-apis.mjs
frontendApis 426；backendEndpoints 503；matched 395；httpMismatch 0
get 97；post 323；pagesWithApis 60；pagesWithoutApis 46
```

- 危险 GET 确认两条（与代码审查结论一致）：
  - `/api/businessOpportunity/deleteProgress/${businessOppId}`
  - `/api/activity/cancelTopActivity/${id}`
- 只读 POST 白名单 83 条（`page/list/detail/query/search/...` 语义），其余 240 条 POST 一律视为写。

```
node scripts/site/audit-writes.mjs
allowGet 85；allowPost 83；denyGet 2；suspectGet 4
```

## 三、五个评审修正点的落地位置

| 修正点 | 落地 | 验证 |
| --- | --- | --- |
| ① 对比拆成「页面探索」与「同场景执行」两个实验 | 计划文档 §4；Day 3 产物拆 `explore.json` / `same-scenario.json` | 待 Day 3 |
| ② 守卫真实集成测试（注册作用域 / SW / 非 `/api` 写通道） | `scripts/site/lib/policy-guard.mjs`、`site/tests/guard-order.spec.ts`、`playwright.site.config.ts` 的 `serviceWorkers: 'block'` | **已实测**：危险 GET 拦下、只读 POST 双层放行、未知请求拦下、站点放行但原守卫拒绝的写仍被拦 |
| ③ 登录态不伪造 | `site/lib/session.ts` 只读 `config/site/identity.<role>.json`（`site:env` 用真实 token 调 `/api/auth/getUserInfo` 落盘）；不写 `menuList` | 无身份文件时执行器直接报错退出（已实测） |
| ④ L2 按页面类型判定 | `scripts/site/lib/judge.mjs`（`site/lib/judge.ts` 只是类型门面）：列表看表格+查询区、详情看详情块、表单看表单、看板看图表；主查询被策略拦截 → `BLOCKED` | 7 个判定单测覆盖 PASS/WARN/FAIL/BLOCKED |
| ⑤ Git 分支矛盾 | 直接 `git checkout -b feat/site-inventory`（HEAD 即 `a3333de`，无 WIP 提交） | `git log --oneline -1` 核对 |

另外三个优化点：

- Agent 探索总量上限 10 页：写进计划 §3.6（本轮未动 Agent 代码）。
- Token 用量：`ai-check.mjs` 只在响应含 `usage` 时记录数字，否则写 `"unavailable"`；本轮实测就是 `unavailable`。
- 最小闭环：只做 `PageInspector` 的四类 DOM 计数 + `judge.ts`，没有建 7 个 POM，也没有注册进 `config/oracles.mjs`。

## 四、为什么环境门禁没过（需要你处理）

> 本节是 13:00 的首次记录。14:06 起平台已可达（VPN/内网恢复），AI 已切火山方舟并通过，以下两条均不再阻塞。

1. **平台不可达**：`Test-NetConnection 192.168.100.153:8861` 为 False；`fetch` 报 `TimeoutError`。本机当前没有到该内网的链路，需要连 VPN / 换到能访问的机器。
2. **AI 网关 401**：`36.155.92.159:33301` 端口通，`/v1/chat/completions` 与 `/v1/models` 都返回 `Invalid token`。`.env` 里只有一个 `DEEPSEEK_API_KEY`（51 位，`sk-DYU...`），判断为密钥失效或被网关吊销，需要换一把有效 key。
3. `PROVIDER_TOKEN` 仍然缺失（相关页面按计划记 BLOCKED，不作为产品缺陷）。

按计划的 GO/NO-GO：这两项不过，Day 2 的 106 条巡检不能开跑，Day 3 的 Agent 对照也不能开跑。代码可以先就位（本轮就是这样做的），但不能假装跑过。

## 五、本轮落盘清单

新增（全部在隔离目录，未改任何共享入口）：

```
scripts/site/lib/util.mjs              通用路径 / JSON / .env / CLI 参数
scripts/site/lib/route-parse.mjs       去注释 + 括号配对 + 顶层字段提取
scripts/site/lib/classify.mjs          写操作风险分级（camelCase 词元）
scripts/site/lib/request-policy.mjs    策略加载 + 路径模板匹配 + 请求裁决
scripts/site/lib/policy-guard.mjs      context 级只读守卫（fallback 给原守卫）
scripts/site/lib/judge.mjs             L2 分类判定（纯函数）
scripts/site/scan-routes.mjs           路由扫描 + 基线比对
scripts/site/scan-apis.mjs             前后端接口扫描 + 页面↔接口关联
scripts/site/registry.mjs              生成 pages.json（保留人工字段）
scripts/site/audit-writes.mjs          写操作审计 + 生成 request-policy.json
scripts/site/env-check.mjs             环境 / 双账号 / 真实身份落盘
scripts/site/ai-check.mjs              模型网关连通 + usage 记录
scripts/site/site-cli.mjs              day1 / inventory / scan / audit 入口
scripts/tests/site-policy.test.mjs     策略与分级单测
scripts/tests/site-route-parse.test.mjs 路由基线单测
scripts/tests/site-judge.test.mjs      判定器单测
site/lib/session.ts                    真实身份注入（不写 menuList）
site/lib/judge.ts                     判定器的类型门面（逻辑在 scripts/site/lib/judge.mjs）
site/tests/guard-order.spec.ts         守卫顺序离线集成测试
site/tests/inventory.spec.ts           逐路由巡检采集器（断点续跑）
playwright.site.config.ts              独立巡检配置（serviceWorkers: block）
tsconfig.site.json                     站点侧类型配置
config/site/route-baseline.json        路由数量基线（冻结）
config/site/routes.generated.json      路由明细
config/site/apis.generated.json        接口明细
config/site/pages.json                 页面注册表（menuStatus/roles/sample 待人工补）
config/site/request-policy.json        请求白名单（生成）
config/site/request-policy.override.json 人工补充位
docs/handoff/HANDOFF-day1.md           本文件
```

改动既有文件仅 1 个：`package.json`（新增 13 条 `site:*` / `site:guard:test` 脚本，未动既有脚本）。

## 六、可复现命令

```powershell
cd D:\KEC1.8.2\qa-automation
npm run site:policy:test          # 15 passed（策略 / 路由基线 / 判定器）
npm run site:guard:test           # 1 passed（不需要被测平台）
npm run site:scan                 # 106 / 95 / 26，与基线不一致会 exit 1
npm run site:audit                # 生成 request-policy.json
npm run site:day1                 # 门禁汇总；当前 exit 2
npm run site:smoke                # 5 条冒烟；当前因缺 identity.admin.json 直接拒绝
```

## 七、下一步（按优先级）

1. **解阻塞**：连内网 / 换可达环境；换有效 `DEEPSEEK_API_KEY`（或 `QA_AI_API_KEY`）。然后 `npm run site:env` 应写出 `identity.admin.json` 与 `identity.viewer.json`。
2. **验证门禁脚本本身**：`site:env` 第一次在真实网络下跑通后，核对 `roleDivergence`（管理员与普通用户菜单数是否真的不同）——这是判断「有没有权限差异可测」的第一手证据。
3. **5 条冒烟**：建议先取有数据的列表页 + 1 个详情页 + 1 个看板，`npm run site:smoke`，人工核对截图与 `routes.json` 判定是否符合直觉；判定器偏差先改 `judge.ts`，不要改采集器。
4. **判定器阈值校准**：`decide()` 的 7 个 case 已覆盖类型与主查询分支，但「文本多长算挂载」「详情块选择器是否命中真实页面」只能用真页面校准；5 条冒烟跑完后先调 `judge.mjs` 阈值，别改采集器。
5. **动态路由样本**：26 条仍为 `sample: null`，需业务方给真实 ID，或授权从测试环境现有数据里取；没有样本就记 BLOCKED，不猜 ID。

## 八、口径提醒（写报告时必须坚持）

- 106 条是「路由条数」，不是「106 个独立页面」；2 条是布局容器，95 个不同组件。
- 巡检的 `PASS` 只代表「页面挂载 + 类型对应的容器在 + 主查询成功」，**不代表业务正确**。
- 主查询被策略拦截记 `BLOCKED`，不算产品失败；`FAIL` 只留给页面打不开、容器缺失、接口非 200/非 0。
- 本轮没有执行任何新增/编辑/删除/审批，危险 GET 一条都没发出去（离线测试里服务端 0 命中）。
