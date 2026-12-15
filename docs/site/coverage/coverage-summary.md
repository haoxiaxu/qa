# WP1 全站页面分类与覆盖分析（摘要）

- 生成时间：2026-12-15T01:44:01.137Z
- 范围：v1.8.2 全站 106 条业务页面（不含 2 条布局）
- 结论：**静态分类 106/106；实际访问 96/106；只读业务链 25/106；仍 BLOCKED 10。**

## 一、分类结果

| 类型 | 条数 | 说明 |
| --- | ---: | --- |
| 列表页 | 31 | 查询/重置/分页/行操作 |
| 详情页 | 22 | 加载/字段/附件/流程 |
| 表单页 | 32 | 字段/必填/提交/回填 |
| 看板页 | 3 | 图表/指标/筛选 |
| 自定义页 | 12 | 门户或组合式页面 |
| 业务流程页 | 6 | 审批/流程/业务状态 |

## 二、关键发现

1. **参数缺口是当前最大阻塞**：23 条页面依赖 query 参数；其中 9 条详情页路由本身没有动态段（`web.NoticeDetailWeb`、`web.activityDetail`、`web.NewsSectionDetail`、`platform.DetailInfoManage`、`platform.BenefitOverview`、`platform.QuestionView`、`platform.NoticeDetail`、`platform.HelpDetail`、`platform.AutoOutcomeDetail`）。Day2 无参访问的 FAIL 不能直接当产品缺陷。
2. **Day2 FAIL 需要重新归因**：13 条 FAIL 中 11 条已确认依赖 query/任务参数；剩余 2 条（`platform.Configuration`、`platform.OutcomeSetting`）才需要优先人工复核。
3. **动态路由缺样本**：26 条动态路由，10 条仍无真实 ID；已由业务链补齐 16 条，未猜任何 ID。
4. **业务流程页需要独立口径**：6 条页面按源码证据归为业务流程页（platform.FlowTrack、platform.Flowconfig、platform.PlanConfrimBusiness、platform.ProfitShareAudit、platform.BusinessFinish、platform.DetailsBusiness），其中 4 条仍 BLOCKED，测试必须先构造业务状态。
5. **接口注册表有扫描缺口**：46 条页面在 pages.json 中登记 0 个接口（其中 8 条已有业务链实测接口、2 条看板配置了 requiredQueries）；系统管理类页面尤其明显，WP2/WP4 不能据此认定“页面无接口”。
6. **共用组件需要分别验证入口**：11 组页面共用同一个组件文件，新增/编辑成对出现是预期，但 `platform.NoticeDetail` 与 `platform.HelpDetail` 共用 `helpDetail.vue`，需确认是否路由配置重复。
7. **角色覆盖不足**：Day2 只跑 admin，viewer 菜单数为 0；普通用户、审批人、部门管理员均未验证，当前 PASS/WARN 不能外推为全角色通过。

## 三、WP2 基础资料模块接入面

| 模块 | 路由数 | 动态路由 | 已访问/结构 | 业务链已验证 | 备注 |
| --- | ---: | ---: | ---: | ---: | --- |
| Patent | 4 | 2 | 4 | 3 | 入口 `platform.PatentManage`，POST /api/sys/outcomemanage/patent/page（Day4 实测）；注册表未登记 |
| Paper | 4 | 2 | 4 | 3 | 入口 `platform.PaperManage`，POST /api/sys/outcomemanage/thesis/page（WP2 实测）；注册表未登记 |
| Standard | 4 | 2 | 4 | 3 | 入口 `platform.StandardManage`，POST /api/sys/outcomemanage/standard/page（WP2 实测）；注册表未登记 |
| Copyright | 4 | 2 | 4 | 3 | 入口 `platform.CopyrightManage`，POST /api/sys/outcomemanage/softwareright/page（WP2 实测）；注册表未登记 |
| Award | 4 | 2 | 3 | 2 | 入口 `platform.AwardManage`，POST /api/sys/outcomemanage/award/page（WP2 实测）；注册表未登记 |
| ThreeTop | 4 | 2 | 4 | 3 | 入口 `platform.ThreeTopManage`，POST /api/sys/outcomemanage/threefirst/page（WP2 实测）；注册表未登记 |
| List | 4 | 2 | 4 | 3 | 入口 `platform.ListManage`，POST /api/sys/outcomemanage/achivementconversion/page（WP2 实测）；注册表未登记 |
| Research | 4 | 2 | 4 | 3 | 入口 `platform.ResearchManage`，POST /api/sys/outcomemanage/project/page（WP2 实测）；注册表未登记 |

> 8 个模块结构高度同构：列表页 + 详情 + 新增/编辑共用 addEdit；适合一次抽取差异后批量接入，不再逐模块做概念验证。

## 四、WP3 指定动态页面入口

| routeId | 类型 | 参数 | 真实入口 | 样本 | 当前结论 |
| --- | --- | --- | --- | --- | --- |
| `web.achievementFairDetail` | 详情页 | id | 成果集市（web.achievementfair） | 缺 | BLOCKED：导航失败：动态路由缺少有效样本，未发起访问 |
| `web.SpecialAreaDetail` | 详情页 | id | 专区（web.SpecialArea） | 缺 | BLOCKED：导航失败：动态路由缺少有效样本，未发起访问 |
| `platform.DetailOutcome` | 详情页 | id | 我的成果 → 成果详情（:id） | 缺 | BLOCKED：导航失败：动态路由缺少有效样本，未发起访问 |
| `platform.ProductDetail` | 详情页 | id | 产品管理（platform.ProductManage） | 缺 | BLOCKED：导航失败：动态路由缺少有效样本，未发起访问 |
| `platform.revolutionDetail` | 详情页 | id | 在岗革新管理（platform.RevolutionManage） | 缺 | BLOCKED：导航失败：动态路由缺少有效样本，未发起访问 |
| `platform.Flowconfig` | 业务流程页 | id | 流程管理 → 流程配置（:id） | 缺 | BLOCKED：导航失败：动态路由缺少有效样本，未发起访问 |
| `platform.DetailsBusiness` | 业务流程页 | id | 商机管理 / 调度中心 → 商机详情（:id） | 缺 | BLOCKED：导航失败：动态路由缺少有效样本，未发起访问 |
| `platform.BusinessFinish` | 业务流程页 | id | 商机管理 / 调度中心 → 结项（:id） | 缺 | BLOCKED：导航失败：动态路由缺少有效样本，未发起访问 |
| `platform.FlowTrack` | 业务流程页 | id | 我的应用 / 调度中心 → 流程跟踪（:id + query） | 缺 | BLOCKED：导航失败：动态路由缺少有效样本，未发起访问 |

## 五、WP2/WP3 启动条件

- WP2 先做差异表：列表查询字段、详情接口与字段、addEdit 的必填/附件/状态约束、权限点；没有真实记录时记 BLOCKED。
- WP3 一律从父级页面操作进入：成果集市/专区走门户列表，成果/产品/在岗革新走各自列表，流程配置走流程管理，商机三条走调度中心或商机管理。
- FlowTrack 单独确认 `:id` 可选参数与 `taskId/recordId/dealType` query；BusinessFinish 先确认商机状态与结项前置条件。

