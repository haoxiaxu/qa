# HANDOFF · 全站测试 Day 5 / WP1 全站页面分类

- 分支：`feat/site-inventory`
- 基线提交：`cc18bbe fix(site): harden patent chain verification`
- 执行时间：2026-12-15
- 当前状态：WP1 代码与矩阵已落地，未提交前工作区有 4 处改动（脚本、npm script、docs 产物、本交接）。
- 结论：**106 条业务页面已全部完成静态分类并形成 11 字段覆盖矩阵；实际访问 83 条，只读业务链验证 5 条，仍 BLOCKED 23 条。当前最大缺口不是页面数量，而是动态路由样本、query 参数和写测试数据。**

## 一、WP1 基线数字

```
node scripts/site/coverage-matrix.mjs
pages 106（另有 2 条布局容器，不计入）
list 31 / detail 22 / form 32 / dashboard 3 / custom 12 / business 6
dynamic 26；有真实样本 0；业务链补齐 3；仍缺样本 23
visited 83；chain-verified 5；blocked 23
queryDependent 23；新增/编辑表单 26
Day2：PASS 10 / WARN 57 / FAIL 13 / BLOCKED 26
```

- 业务链验证的 5 条：`platform.ActivityList`、`platform.ActivityListEdit`、`platform.PatentManage`、`platform.PatentDetail`、`platform.PatentEdit`。
- 核心验证只覆盖只读链：活动编辑页字段回填、专利详情/编辑页字段回填；没有执行保存、提交、审批、删除等写操作。

## 二、WP1 产出

| 文件 | 用途 |
| --- | --- |
| `scripts/site/coverage-matrix.mjs` | 从 pages.json、源码、Day2 巡检、Day3/4 业务链生成矩阵；基线不一致时 exit 2 |
| `package.json` → `site:matrix` | 复现入口 |
| `docs/site/coverage/coverage-matrix.md` | 完整覆盖矩阵，按页面类型分表，含动态路由、BLOCKED、FAIL/WARN 复核清单 |
| `docs/site/coverage/coverage-matrix.csv` | 106 行 × 13 列，UTF-8 BOM，可直接用 Excel 打开筛选 |
| `docs/site/coverage/coverage-matrix.json` | 机器可读全量字段，供 WP2/WP3/WP5 直接消费 |
| `docs/site/coverage/coverage-summary.md` | 分类结果、7 条关键发现、WP2 模块接入面、WP3 指定动态页入口 |

矩阵每条路由包含：routeId、页面名称、页面类型、业务模块、父级入口、是否动态路由、所需角色、主要接口、核心页面操作、当前自动化覆盖、尚缺测试数据/条件。JSON 另带 query 参数、权限点、源码证据文件、搜索/列/行操作/Tab 等结构化事实。

## 三、关键发现

1. **参数缺口是最大阻塞**：23 条页面依赖 query 参数；9 条详情页路由本身没有动态段，却依赖 query 才能渲染：`web.NoticeDetailWeb`、`web.activityDetail`、`web.NewsSectionDetail`、`platform.DetailInfoManage`、`platform.BenefitOverview`、`platform.QuestionView`、`platform.NoticeDetail`、`platform.HelpDetail`、`platform.AutoOutcomeDetail`。
2. **Day2 的 13 条 FAIL 需要重新归因**：11 条已确认依赖 query/任务参数，无参访问失败不代表页面缺陷；只剩 `platform.Configuration`、`platform.OutcomeSetting` 两条需要优先人工复核。
3. **业务流程页不能按普通详情/自定义页测**：按源码审批/流程证据归入 6 条：`FlowTrack`、`Flowconfig`、`PlanConfrimBusiness`、`ProfitShareAudit`、`BusinessFinish`、`DetailsBusiness`；其中 4 条仍 BLOCKED，测试前必须构造业务状态。
4. **接口注册表有扫描缺口**：46 条页面在 `pages.json` 中登记 0 个接口（其中 `platform.PatentManage` 已由业务链实测到接口、2 条看板配置了 requiredQueries）；系统管理类页面尤其明显。WP2/WP4 不能把“注册表 0 接口”当成“页面无接口”。
5. **路由配置疑似重复**：`platform.NoticeDetail` 与 `platform.HelpDetail` 共用 `systemManage/messageManage/helpDetail.vue`，需确认是否应拆成公告/帮助两个页面。
6. **角色覆盖不足**：Day2 只跑 admin；`menu.viewer.json` 的 menu.count 为 0，普通用户、审批人、部门管理员都未验证。矩阵中的 PASS/WARN 不能外推为全角色通过。
7. **专利链最新复跑失败**：矩阵采用最近一次 PASS `day4-patent-final-20261214-1805`（2026-12-14 18:05）；20:15 的复跑 `patent-chain-20261214T121506` 因 `ERR_CONNECTION_TIMED_OUT` FAIL，属于测试环境连接问题，需复跑确认，不能写成产品回归。

## 四、WP2 接入面

8 个基础资料模块共 32 条路由，结构高度同构：列表页 + 详情 + 新增/编辑共用 addEdit。

```
Patent     4 条：3 条已由 Day4 业务链验证（只读）
Paper      4 条：0 条业务链
Standard   4 条：0 条业务链
Copyright  4 条：0 条业务链
Award      4 条：0 条业务链
ThreeTop   4 条：0 条业务链
List       4 条：0 条业务链
Research   4 条：0 条业务链
```

- 未验证模块的 14 条动态路由全部缺真实 ID：Paper/Standard/Copyright/Award/ThreeTop/List/Research 的 Detail/Edit。
- 新增页不需要 ID，但需要可清理的写测试数据；编辑页同时依赖真实 ID 和写数据。
- 批量接入前先做差异表：列表查询字段、详情接口/字段、addEdit 必填与附件、状态约束、权限点；不要直接复制 Patent 链的字段断言。
- 建议顺序：先只读详情链（Paper → Standard → Copyright → Award → ThreeTop → List → Research），再编辑回填链；没有合格记录就记 BLOCKED，不伪造 ID。

## 五、WP3 入口结论

| 页面 | 真实入口 | 当前状态 |
| --- | --- | --- |
| `web.achievementFairDetail` | 成果集市列表 → 详情 | 缺 id |
| `web.SpecialAreaDetail` | 专区列表 → 详情 | 缺 id |
| `platform.DetailOutcome` | 我的成果 → 详情 | 缺 id |
| `platform.ProductDetail` | 产品管理 → 详情 | 缺 id |
| `platform.revolutionDetail` | 在岗革新管理 → 详情 | 缺 id |
| `platform.Flowconfig` | 流程管理 → 流程配置 | 缺 id |
| `platform.DetailsBusiness` | 商机管理/调度中心 → 商机详情 | 缺 id |
| `platform.BusinessFinish` | 商机管理/调度中心 → 结项 | 缺 id + 商机状态 |
| `platform.FlowTrack` | 我的应用/调度中心 → 流程跟踪 | 缺 id + taskId/recordId/dealType |

- FlowTrack 的 `:id` 是可选的，源码同时读 `route.query.taskId/recordId/dealType`，不能只拼一个 `:id` 就访问。
- BusinessFinish 除 `:id` 外还读 `query.opportunityType`，并且需要商机达到可结项状态；直接从 URL 打开不等于可测。
- 商机三条（PlanConfrimBusiness/ProfitShareAudit/BusinessFinish）由调度中心 `formPath` 分发，测试应优先从调度中心待办进入。

## 六、复现与校验

```powershell
cd D:\KEC1.8.2\qa-automation
npm run site:matrix
```

- 期望输出：`pages 106 / dynamic 26 / visited 83 / chainVerified 5 / blocked 23 / unclassified 0`，exit 0。
- 基线 106/26/2 不一致或存在未归类页面时，脚本 exit 2，不静默放过。
- 本次已校验：类型合计 106、模块合计 106、CSV 107 行（含表头）、文档无本机绝对路径。

## 七、已知限制

1. 核心操作来自静态源码提取：QuickForm/配置化表单（如 `EditOutcome`）可能提取不到字段 label，矩阵会写“未提取到显式 label”，不猜字段。
2. `所需角色` 只能写 admin 实测；角色矩阵需要 viewer/审批人账号和有效菜单数据后才能补。
3. 46 条页面接口未登记，属于 `scan-apis` 扫描范围问题，不在 WP1 修扫描器；WP2 接入前应先决定是否补扫描。
4. 矩阵不替代真实业务验证：`PASS` 只代表页面挂载、类型容器存在、主查询成功；`WARN` 多数是未配置主查询。

## 八、下一步

WP2 可以从 Paper 开始批量接入详情链，但启动前需要确认两件事：

1. Paper 等 7 个模块是否有可用的真实记录 ID；没有就统一记 BLOCKED，不猜。
2. 写操作测试数据如何创建与清理；未确认前只做只读详情/编辑回填链，不点保存。

WP1 未修改 `pages.json`、`request-policy.json`、`chain-kit.mjs`、`patent-chain.mjs`、`activity-edit-chain.ts`，未执行任何浏览器访问或业务写操作。