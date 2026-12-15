# 科创平台 v1.8.2 全站页面覆盖矩阵（WP1）

- 生成时间：2026-12-15T07:35:35.995Z
- 页面基线：106 条业务页面（另有 2 条布局容器，不计入矩阵）
- 输入：`config/site/pages.json`、页面源码、Day2 巡检 `day2-p1-final-clean-20261214-163712`、Day3/4 业务链
- 口径：矩阵只记录已由源码、路由或运行结果确认的事实；缺样本记缺口，不猜 ID、不伪造 PASS。

## 一、总览

| 页面类型 | 条数 | 已实际访问 | 已完成核心功能验证 | 仍 BLOCKED |
| --- | ---: | ---: | ---: | ---: |
| 列表页 | 30 | 30 | 9 | 0 |
| 详情页 | 23 | 23 | 13 | 0 |
| 表单页 | 32 | 31 | 8 | 1 |
| 看板页 | 3 | 3 | 0 | 0 |
| 自定义页 | 12 | 12 | 0 | 0 |
| 业务流程页 | 6 | 5 | 3 | 1 |
| **合计** | **106** | **104** | **33** | **2** |

- 动态路由：26 条；有真实样本 0 条；业务链补齐 24 条；仍缺样本 2 条。
- 当前覆盖率：实际访问 104/106（98.1%）；核心功能验证 33/106（31.1%）。
- Day2 判定分布：PASS 10 / WARN 57 / FAIL 13 / BLOCKED 26。

## 二、证据与口径

- Day2 巡检：`day2-p1-final-clean-20261214-163712`，共 106 条，结论只代表页面挂载与结构判定。
- 活动编辑链：采用 `activity-edit-20261215T034941`（status=PASS）。
- 专利详情/编辑链：采用 `patent-chain-20261215T035003`（status=PASS）。
- 基础资料批量链：采用 `basic-chain-20261215T035027`，7 个模块；详情 PASS 7/7，编辑 PASS 6/7；编辑 BLOCKED：获奖。
- WP3 动态路由链：采用 `wp3-chain-wp31-20261215-r2`，9 条路由；PASS 8、BLOCKED 1、FAIL 0。
- WP4-A 列表页功能测试：采用 `wp4a-list-20261215-final`，30 条列表页；PASS 29、FAIL 1、BLOCKED 0、N/A 0。结论来自真实查询/重置/分页/行操作，不是结构巡检。
- 角色口径：Day2 只跑了 admin；viewer 菜单数为 0，普通用户/审批人角色未验证，不能把 admin 结果当成全角色通过。
- 类型口径：注册表 5 类之外，按源码证据把 6 条页面归为业务流程页（流程配置/跟踪、结项、分润制定/审核、商机详情），不按页面名称猜测。
- 接口口径：注册表未登记接口的页面保留“需补扫描”，业务链实际观察到的接口单独标注，不把扫描缺口写成“无接口”。

## 三、业务模块分布

| 业务模块 | 页面数 | 动态路由 | 已访问 | 核心验证 |
| --- | ---: | ---: | ---: | ---: |
| 基础资料 | 36 | 18 | 35 | 25 |
| 成果管理 | 14 | 2 | 13 | 1 |
| 系统管理 | 13 | 0 | 13 | 0 |
| 成果转化 | 8 | 2 | 8 | 2 |
| 个人中心 | 6 | 0 | 6 | 0 |
| 资讯管理 | 4 | 0 | 4 | 0 |
| 活动管理 | 4 | 1 | 4 | 2 |
| 成果集市 | 3 | 1 | 3 | 1 |
| 数据看板 | 3 | 0 | 3 | 0 |
| 专区 | 2 | 1 | 2 | 1 |
| 公告管理 | 2 | 0 | 2 | 0 |
| 成果推广 | 2 | 0 | 2 | 0 |
| 资讯专区 | 2 | 0 | 2 | 0 |
| 流程管理 | 2 | 1 | 2 | 1 |
| 问题反馈 | 2 | 0 | 2 | 0 |
| AI 助手 | 1 | 0 | 1 | 0 |
| 门户首页 | 1 | 0 | 1 | 0 |
| 调度中心 | 1 | 0 | 1 | 0 |

## 四、页面覆盖矩阵

### 列表页（30）

| routeId | 页面 | 页面类型 | 业务模块 | 父级入口 | 动态 | 所需角色 | 主要接口 | 核心页面操作 | 当前自动化覆盖 | WP4-A | 尚缺测试数据/条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `web.DispatchingCenter` | 调度中心 | 列表页 | 调度中心 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | GET /api/flow/category/list | 查询：工单名称；重置；列：工单名称、工单类型、流程环节、起草人、上环节提交 等 7 列；行操作：查看、编辑、删除 | 已访问/结构 PASS | PASS / list-functional-verified | — |
| `web.InfoManage` | 公告管理 | 列表页 | 公告管理 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：文档标题、文档类型；重置/分页；列：文档标题、文档类型、发布日期；行操作：查看 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.RoleManage` | 角色管理 | 列表页 | 系统管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 未发现独立查询区；分页；列：角色名称、角色属性；行操作：编辑、删除 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.UserManage` | 用户管理 | 列表页 | 系统管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：用户名、OA账号、所属组织、角色名称；重置/分页；列：用户名、OA账号、员工编号、职位、所属组织 等 13 列；页头操作：新建；行操作：编辑、删除、积分分配 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.OrgManage` | 组织管理 | 列表页 | 系统管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：组织名称、组织简称、组织编码、ihr最近更新时间；重置/分页；列：组织名称、组织编码、组织简称、组织属性、组织类型 等 6 列；行操作：编辑、删除 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.TagManage` | 标签管理 | 列表页 | 系统管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 未发现独立查询区；分页；列：标签名称、标签ID、标记、是否作为搜索项、是否作为专区 等 6 列；行操作：编辑、删除 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.LineManage` | 流程管理 | 列表页 | 流程管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：流程名称、所属组织、业务分类；重置/分页；列：流程名称、业务分类、所属组织、流程版本；行操作：编辑、复制、流程发布、删除 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.MessageManage` | 信息帮助 | 列表页 | 系统管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：文档标题、文档类型；重置/分页；列：文档标题、文档类型、发布日期；行操作：编辑、删除 | 已访问/结构 WARN | FAIL / reset-failed | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.TabletManage` | 系统公告 | 列表页 | 系统管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：公告标题、公告类型；重置/分页；列：公告标题、公告类型、发布日期；行操作：编辑、删除 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.InformationManage` | 资讯管理 | 列表页 | 资讯管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：资讯标题、发布日期、资讯标签、资讯主题；重置/分页；列：资讯标题、资讯简介、发布日期、资讯主题、资讯标签 等 6 列；行操作：编辑、下架、发布、删除 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.MyOutcome` | 我的成果 | 列表页 | 成果管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | GET /api/outcome/detail/${id} 等 6 个 | 查询：成果编号、成果名称、所属单位、成果来源；重置/分页；页头操作：数据报表；行操作：编辑、查看、下架、上架、撤回、删除 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定 |
| `platform.MyApplication` | 我的应用 | 列表页 | 成果管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：成果编号、成果名称、所属组织；重置/分页；列：成果编号、成果名称、所属组织、对外创收（万元）、节约成本（万元） 等 6 列 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.MyManage` | 我的管理 | 列表页 | 个人中心 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/outcome/manage/page 等 7 个 | 查询：已上架、已下架、待审核、修订中；重置/分页；行操作：查看、查看查重结果、查看查重进度、编辑、下架、上架 | 已访问/结构 PASS | PASS / list-functional-verified | — |
| `platform.PatentManage` | 专利管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/patent/page（Day4 实测）；注册表未登记 | 查询：专利名称、案件状态；重置/分页；列：提案编号、专利号、专利名称、第一发明人、所有发明人 等 10 列；行操作：编辑、删除、详情、撤回 | 业务链已验证（专利详情/编辑链） | PASS / list-functional-verified | 注册表接口未登记，以业务链实测为准 |
| `platform.PaperManage` | 论文管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/thesis/page（WP2 实测）；注册表未登记 | 查询：论文名称、出版类型；重置/分页；列：论文编号、论文名称、主要完成人、出版类型、论文级别 等 7 列；行操作：编辑、删除、详情、撤回 | 业务链已验证（论文-列表链） | PASS / list-functional-verified | 注册表接口未登记，以业务链实测为准 |
| `platform.StandardManage` | 标准管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/standard/page（WP2 实测）；注册表未登记 | 查询：标准名称、标准类型；重置/分页；列：标准号、标准名称、所属领域、主导/共签、标准类型 等 7 列；行操作：编辑、删除、详情、撤回 | 业务链已验证（标准-列表链） | PASS / list-functional-verified | 注册表接口未登记，以业务链实测为准 |
| `platform.CopyrightManage` | 软著管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/softwareright/page（WP2 实测）；注册表未登记 | 查询：软件名称、登记号；重置/分页；列：登记号、证书号、软件名称、著作权人、登记日期 等 6 列；行操作：编辑、删除、详情、撤回 | 业务链已验证（软著-列表链） | PASS / list-functional-verified | 注册表接口未登记，以业务链实测为准 |
| `platform.AwardManage` | 奖项管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/award/page（WP2 实测）；注册表未登记 | 查询：成果名称、获奖级别、社会力量细分等级；重置/分页；列：成果名称、获奖年份、获奖级别、社会力量细分等级、奖项名称 等 8 列；行操作：编辑、删除、详情、撤回 | 业务链已验证（获奖-列表链） | PASS / list-functional-verified | 注册表接口未登记，以业务链实测为准 |
| `platform.ThreeTopManage` | 三首管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/threefirst/page（WP2 实测）；注册表未登记 | 查询：产品名称、认定类型；重置/分页；列：产品名称、认定时间、认定类型、认定部门、有效期 等 7 列；行操作：编辑、删除、详情、撤回 | 业务链已验证（三首-列表链） | PASS / list-functional-verified | 注册表接口未登记，以业务链实测为准 |
| `platform.ListManage` | 成果转化清单管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/achivementconversion/page（WP2 实测）；注册表未登记 | 查询：成果名称、成果类型；重置/分页；列：所属版本、成果类型、清单成果ID值、成果名称、产品属性 等 10 列；行操作：编辑、删除、详情、撤回 | 业务链已验证（转化清单-列表链） | PASS / list-functional-verified | 注册表接口未登记，以业务链实测为准 |
| `platform.ResearchManage` | 研发项目管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/project/page（WP2 实测）；注册表未登记 | 查询：项目名称、项目级别；重置/分页；列：年份、项目名称、项目编号、项目类型、牵头单位 等 8 列；行操作：编辑、删除、详情、撤回 | 业务链已验证（研发项目-列表链） | PASS / list-functional-verified | 注册表接口未登记，以业务链实测为准 |
| `platform.ProductManage` | 产品管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：产品类别ID、产品类别、产品名称、产品经理；重置/分页；列：产品类别、产品ID、产品名称、产品总收益（万元）、子产品ID 等 10 列；行操作：删除、详情 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.RevolutionManage` | 在岗革新管理 | 列表页 | 基础资料 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：成果名称、业务领域、奖项级别、成果分类；重置/分页；列：成果名称、申报单位、业务领域、成果负责人、联系电话 等 7 列；行操作：删除、详情 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.QuestionFeedback` | 问题反馈 | 列表页 | 问题反馈 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：问题标题、发布人；重置/分页；列：问题标题、发布人、发布日期；行操作：查看 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.TaskCenter` | 任务中心 | 列表页 | 个人中心 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：任务环节、任务类型；重置/分页；列：任务环节、任务类型、创建时间、结束时间、任务状态 等 11 列；行操作：下载 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.MenuManage` | 菜单管理 | 列表页 | 系统管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 未发现独立查询区；分页；列：菜单名称、排序序号、菜单类型、路由地址、图标名称 等 7 列；行操作：编辑、删除 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.MyComment` | 我的评价 | 列表页 | 个人中心 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 未发现独立查询区；分页；列：被评价成果、所属单位、评价内容、发表时间；行操作：删除、查看、撤回 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.MyQuestion` | 我的提问 | 列表页 | 个人中心 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：主题、状态、发布时间；重置/分页；列：被评价成果、所属单位、评价内容、发表时间；行操作：删除、查看、撤回 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.ActivityList` | 活动列表 | 列表页 | 活动管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/activity/queryActivityPage 等 7 个 | 查询：活动标题、拟稿人、拟稿部门、活动主题；重置/分页 | 业务链已验证（活动编辑链） | PASS / list-functional-verified | — |
| `platform.AutoOutcome` | 分公司自主成果 | 列表页 | 成果管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 查询：申报单编号、成果名称、所属组织、申报人；重置/分页；列：申报单编号、成果名称、所属组织、申报人、申报状态 等 6 列；行操作：详情、编辑、查看成果、撤回 | 已访问/结构 WARN | PASS / list-functional-verified | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |

### 详情页（23）

| routeId | 页面 | 页面类型 | 业务模块 | 父级入口 | 动态 | 所需角色 | 主要接口 | 核心页面操作 | 当前自动化覆盖 | WP4-A | 尚缺测试数据/条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `web.achievementFairDetail` | 成果集市详情 | 详情页 | 成果集市 | 成果集市（web.achievementfair） | 是（id） | admin（实测）/ 其他待验证 | GET /api/outcome/detail/${id} 等 10 个 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；区块：头部、Tab 导航、成果详情 | 业务链已验证（WP3 真实入口详情） | - | — |
| `web.SpecialAreaDetail` | 专区详情 | 详情页 | 专区 | 专区（web.SpecialArea） | 是（id） | admin（实测）/ 其他待验证 | GET /api/sys/presetData/${module} | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；区块：头部区域、内容区域、AI 搜索框 | 业务链已验证（WP3 真实入口详情） | - | — |
| `web.NoticeDetailWeb` | 详情（NoticeDetailWeb） | 详情页 | 公告管理 | 公告管理 → 公告详情（query.type/id） | 否 | admin（实测）/ 其他待验证 | GET /api/sys/infohelp/detail 等 2 个 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions） | 已访问/结构 WARN | - | 依赖 query：type/id；需存在可访问的真实记录；主查询未配置，仅结构判定 |
| `web.activityDetail` | 成果推广详情 | 详情页 | 成果推广 | 成果推广 / 调度中心 → 成果推广详情（query.from/taskId） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/achivementconversion/add 等 6 个 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；区块：顶部操作、提交处理、已阅；流程跟踪 | 已访问/结构 FAIL | - | 依赖 query：from/taskId/categoryType/instanceId；需存在可访问的真实记录；主查询未配置，仅结构判定 |
| `web.NewsSectionDetail` | 资讯专区详情 | 详情页 | 资讯专区 | 资讯专区 → 资讯详情（query.newsId） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/market/recommend 等 6 个 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；区块：顶部操作、已阅、附件下载；按钮：全量下载 | 已访问/结构 FAIL | - | 依赖 query：newsId；需存在可访问的真实记录；主查询未配置，仅结构判定 |
| `platform.DetailInfoManage` | 资讯详情 | 详情页 | 资讯管理 | 资讯管理 → 资讯详情（query.newsId） | 否 | admin（实测）/ 其他待验证 | POST /api/news/queryNewsDetail 等 5 个 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；区块：头部、Tab 标签页、基础信息；按钮：导入详情、下载 | 已访问/结构 FAIL | - | 依赖 query：newsId；需存在可访问的真实记录 |
| `platform.DetailOutcome` | 成果详情 | 详情页 | 成果管理 | 我的成果 → 成果详情（:id） | 是（id） | admin（实测）/ 其他待验证 | 注册表未登记接口 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；区块：任务进度 流程跟踪、tab流程、审批处理弹窗；流程跟踪 | 业务链已验证（WP3 真实入口详情） | - | 接口未登记，需补扫描或人工确认 |
| `platform.ProjectInputs` | 项目导入 | 详情页 | 成果管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；区块：表格 | 已访问/结构 WARN | - | 依赖 query：row/instanceId；需存在可访问的真实记录；主查询未配置，仅结构判定 |
| `platform.BenefitOverview` | 效益详情 | 详情页 | 成果管理 | 我的应用 → 效益详情（query.outcomeName） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions） | 已访问/结构 FAIL | - | 依赖 query：outcomeName/id；需存在可访问的真实记录；主查询未配置，仅结构判定 |
| `platform.PatentDetail` | 专利详情 | 详情页 | 基础资料 | 专利管理（platform.PatentManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/patent/detail 等 3 个 | 页面加载与详情数据展示；详情字段：附件；区块：附件单独一行；按钮：返回 | 业务链已验证（专利详情/编辑链） | - | — |
| `platform.PaperDetail` | 论文详情 | 详情页 | 基础资料 | 论文管理（platform.PaperManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/thesis/detail 等 3 个 | 页面加载与详情数据展示；详情字段：附件；区块：附件单独一行；按钮：返回 | 业务链已验证（论文-详情链） | - | — |
| `platform.StandardDetail` | 标准详情 | 详情页 | 基础资料 | 标准管理（platform.StandardManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/standard/detail 等 3 个 | 页面加载与详情数据展示；详情字段：附件；区块：附件单独一行；按钮：返回 | 业务链已验证（标准-详情链） | - | — |
| `platform.CopyrightDetail` | 软著详情 | 详情页 | 基础资料 | 软著管理（platform.CopyrightManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/softwareright/detail 等 3 个 | 页面加载与详情数据展示；详情字段：附件；区块：附件单独一行；按钮：返回 | 业务链已验证（软著-详情链） | - | — |
| `platform.AwardDetail` | 奖项详情 | 详情页 | 基础资料 | 奖项管理（platform.AwardManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/award/detail 等 2 个 | 页面加载与详情数据展示；详情字段：证明材料；区块：附件单独一行；按钮：返回 | 业务链已验证（获奖-详情链） | - | — |
| `platform.ThreeTopDetail` | 三首详情 | 详情页 | 基础资料 | 三首管理（platform.ThreeTopManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/threefirst/detail 等 3 个 | 页面加载与详情数据展示；详情字段：附件；按钮：返回 | 业务链已验证（三首-详情链） | - | — |
| `platform.ListDetail` | 成果转化清单详情 | 详情页 | 基础资料 | 成果转化清单管理（platform.ListManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/achivementconversion/detail 等 3 个 | 页面加载与详情数据展示；详情字段：附件；区块：附件单独一行；按钮：返回 | 业务链已验证（转化清单-详情链） | - | — |
| `platform.ResearchDetail` | 研发项目详情 | 详情页 | 基础资料 | 研发项目管理（platform.ResearchManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/project/detail 等 3 个 | 页面加载与详情数据展示；详情字段：附件；区块：附件单独一行；按钮：返回 | 业务链已验证（研发项目-详情链） | - | — |
| `platform.ProductDetail` | 产品详情 | 详情页 | 基础资料 | 产品管理（platform.ProductManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/product/productInfoPage 等 2 个 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；按钮：返回 | 业务链已验证（WP3 真实入口详情） | - | — |
| `platform.revolutionDetail` | 在岗革新详情 | 详情页 | 基础资料 | 在岗革新管理（platform.RevolutionManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/innovation/onTheJobInnovationPage 等 3 个 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；按钮：返回 | 业务链已验证（WP3 真实入口详情） | - | — |
| `platform.QuestionView` | 问题详情 | 详情页 | 问题反馈 | 问题反馈 → 问题详情（query.id） | 否 | admin（实测）/ 其他待验证 | GET /api/sys/personal/questionfeedback/detail | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；区块：统一的Header组件、问题详情内容 | 已访问/结构 FAIL | - | 依赖 query：id；需存在可访问的真实记录；主查询未配置，仅结构判定 |
| `platform.NoticeDetail` | 详情（NoticeDetail） | 详情页 | 系统管理 | 信息帮助 → 公告详情（query.id，与 HelpDetail 共用组件） | 否 | admin（实测）/ 其他待验证 | GET /api/sys/infohelp/detail | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions） | 已访问/结构 FAIL | - | 依赖 query：id；需存在可访问的真实记录；主查询未配置，仅结构判定 |
| `platform.HelpDetail` | 详情（HelpDetail） | 详情页 | 系统管理 | 信息帮助 → 帮助详情（query.id） | 否 | admin（实测）/ 其他待验证 | GET /api/sys/infohelp/detail | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions） | 已访问/结构 FAIL | - | 依赖 query：id；需存在可访问的真实记录；主查询未配置，仅结构判定 |
| `platform.AutoOutcomeDetail` | 详情（AutoOutcomeDetail） | 详情页 | 成果管理 | 分公司自主成果 → 详情（query.recordId） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 页面加载与详情数据展示；详情字段按页面分组展示（未使用 el-descriptions）；区块：头部导航、表单主体卡片、成果入库审批进度；附件区；按钮：取 消、提 交 | 已访问/结构 FAIL | - | 依赖 query：from/recordId/definitionId/curNodeCode；需存在可访问的真实记录；主查询未配置，仅结构判定 |

### 表单页（32）

| routeId | 页面 | 页面类型 | 业务模块 | 父级入口 | 动态 | 所需角色 | 主要接口 | 核心页面操作 | 当前自动化覆盖 | WP4-A | 尚缺测试数据/条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `platform.AddUser` | 新增用户 | 表单页 | 系统管理 | 用户管理 → 新增用户 | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 表单字段：17 项；必填规则：18 条 | 已访问/结构 WARN | - | 依赖 query：isEdit/id；写操作需专用测试数据并可清理；主查询未配置，仅结构判定 |
| `platform.UpdateUser` | 编辑用户 | 表单页 | 系统管理 | 用户管理 → 编辑用户 | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 表单字段：12 项；必填规则：18 条；编辑回填 | 已访问/结构 WARN | - | 依赖 query：id，需真实任务或记录；写操作需专用测试数据并可清理；主查询未配置，仅结构判定 |
| `platform.Configuration` | 属性配置 | 表单页 | 系统管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 表单字段（未提取到显式 label） | 已访问/结构 FAIL | - | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.AddInfoManage` | 新增资讯 | 表单页 | 资讯管理 | 资讯管理 → 新增资讯 | 否 | admin（实测）/ 其他待验证 | GET /api/outcome/detail/${id} 等 5 个 | 表单字段（未提取到显式 label） | 已访问/结构 WARN | - | 依赖 query：fromType/newsId；写操作需专用测试数据并可清理；主查询未配置，仅结构判定 |
| `platform.EditInfoManage` | 编辑资讯 | 表单页 | 资讯管理 | 资讯管理 → 编辑资讯 | 否 | admin（实测）/ 其他待验证 | GET /api/outcome/detail/${id} 等 5 个 | 表单字段（未提取到显式 label）；编辑回填 | 已访问/结构 WARN | - | 依赖 query：fromType/newsId；写操作需专用测试数据并可清理；主查询未配置，仅结构判定 |
| `platform.AddOutcome` | 新建成果 | 表单页 | 成果管理 | 我的成果 → 新建成果 | 否 | admin（实测）/ 其他待验证 | POST /api/outcome/add 等 3 个 | 表单字段（未提取到显式 label）；Tab：当前处理状态、成果提交；附件上传 | 已访问/结构 WARN | - | 依赖 query：instanceId；主查询未配置，仅结构判定 |
| `platform.EditOutcome` | 编辑成果 | 表单页 | 成果管理 | 我的成果 → 编辑成果（query.id） | 否 | admin（实测）/ 其他待验证 | GET /api/outcome/detail/${id} 等 4 个 | 表单字段（未提取到显式 label）；Tab：当前处理状态、成果提交；附件上传；编辑回填 | 已访问/结构 FAIL | - | 依赖 query：id/from/taskId，需真实任务或记录；写操作需专用测试数据并可清理；主查询未配置，仅结构判定 |
| `platform.OutcomeSetting` | 属性配置 | 表单页 | 成果管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 表单字段（未提取到显式 label） | 已访问/结构 FAIL | - | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.PatentAdd` | 新增专利 | 表单页 | 基础资料 | 专利管理（platform.PatentManage） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/patent/add 等 4 个 | 表单字段：12 项；必填规则：4 条；附件上传 | 已访问/结构 WARN | - | 写操作需专用测试数据并可清理；主查询未配置，仅结构判定；与 platform.PatentEdit 共用组件，需分别验证入口参数 |
| `platform.PatentEdit` | 编辑专利 | 表单页 | 基础资料 | 专利管理（platform.PatentManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/patent/add 等 4 个 | 表单字段：12 项；必填规则：4 条；附件上传；编辑回填 | 业务链已验证（专利详情/编辑链） | - | 写操作需专用测试数据并可清理；与 platform.PatentAdd 共用组件，需分别验证入口参数 |
| `platform.PaperAdd` | 新增论文 | 表单页 | 基础资料 | 论文管理（platform.PaperManage） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/thesis/add 等 4 个 | 表单字段：7 项；必填规则：6 条；附件上传 | 已访问/结构 WARN | - | 写操作需专用测试数据并可清理；主查询未配置，仅结构判定；与 platform.PaperEdit 共用组件，需分别验证入口参数 |
| `platform.PaperEdit` | 编辑论文 | 表单页 | 基础资料 | 论文管理（platform.PaperManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/thesis/add 等 4 个 | 表单字段：7 项；必填规则：6 条；附件上传；编辑回填 | 业务链已验证（论文-编辑链） | - | 写操作需专用测试数据并可清理；与 platform.PaperAdd 共用组件，需分别验证入口参数 |
| `platform.StandardAdd` | 新增标准 | 表单页 | 基础资料 | 标准管理（platform.StandardManage） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/standard/add 等 4 个 | 表单字段：7 项；必填规则：2 条；附件上传 | 已访问/结构 WARN | - | 写操作需专用测试数据并可清理；主查询未配置，仅结构判定；与 platform.StandardEdit 共用组件，需分别验证入口参数 |
| `platform.StandardEdit` | 编辑标准 | 表单页 | 基础资料 | 标准管理（platform.StandardManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/standard/add 等 4 个 | 表单字段：7 项；必填规则：2 条；附件上传；编辑回填 | 业务链已验证（标准-编辑链） | - | 写操作需专用测试数据并可清理；与 platform.StandardAdd 共用组件，需分别验证入口参数 |
| `platform.CopyrightAdd` | 新增软著 | 表单页 | 基础资料 | 软著管理（platform.CopyrightManage） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/softwareright/add 等 4 个 | 表单字段：6 项；必填规则：3 条；附件上传 | 已访问/结构 WARN | - | 写操作需专用测试数据并可清理；主查询未配置，仅结构判定；与 platform.CopyrightEdit 共用组件，需分别验证入口参数 |
| `platform.CopyrightEdit` | 编辑软著 | 表单页 | 基础资料 | 软著管理（platform.CopyrightManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/softwareright/add 等 4 个 | 表单字段：6 项；必填规则：3 条；附件上传；编辑回填 | 业务链已验证（软著-编辑链） | - | 写操作需专用测试数据并可清理；与 platform.CopyrightAdd 共用组件，需分别验证入口参数 |
| `platform.AwardAdd` | 新增奖项 | 表单页 | 基础资料 | 奖项管理（platform.AwardManage） | 否 | admin（实测）/ 其他待验证 | GET /api/sys/outcomemanage/award/catalog/list 等 6 个 | 表单字段：8 项；附件上传 | 已访问/结构 PASS | - | 写操作需专用测试数据并可清理；与 platform.AwardEdit 共用组件，需分别验证入口参数 |
| `platform.AwardEdit` | 编辑奖项 | 表单页 | 基础资料 | 奖项管理（platform.AwardManage） | 是（id） | admin（实测）/ 其他待验证 | GET /api/sys/outcomemanage/award/catalog/list 等 6 个 | 表单字段：8 项；附件上传；编辑回填 | BLOCKED：存在 1 条 draft/rejected 记录，但都缺少可用于真实搜索的名称，无法从 UI 定位 | - | 存在 1 条 draft/rejected 记录，但都缺少可用于真实搜索的名称，无法从 UI 定位 |
| `platform.ThreeTopAdd` | 新增三首 | 表单页 | 基础资料 | 三首管理（platform.ThreeTopManage） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/threefirst/add 等 4 个 | 表单字段：6 项；必填规则：5 条；附件上传 | 已访问/结构 WARN | - | 写操作需专用测试数据并可清理；主查询未配置，仅结构判定；与 platform.ThreeTopEdit 共用组件，需分别验证入口参数 |
| `platform.ThreeTopEdit` | 编辑三首 | 表单页 | 基础资料 | 三首管理（platform.ThreeTopManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/threefirst/add 等 4 个 | 表单字段：6 项；必填规则：5 条；附件上传；编辑回填 | 业务链已验证（三首-编辑链） | - | 写操作需专用测试数据并可清理；与 platform.ThreeTopAdd 共用组件，需分别验证入口参数 |
| `platform.ListAdd` | 新增成果转化清单 | 表单页 | 基础资料 | 成果转化清单管理（platform.ListManage） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/achivementconversion/add 等 5 个 | 表单字段：11 项；必填规则：7 条；附件上传 | 已访问/结构 WARN | - | 写操作需专用测试数据并可清理；主查询未配置，仅结构判定；与 platform.ListEdit 共用组件，需分别验证入口参数 |
| `platform.ListEdit` | 编辑成果转化清单 | 表单页 | 基础资料 | 成果转化清单管理（platform.ListManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/achivementconversion/add 等 5 个 | 表单字段：11 项；必填规则：7 条；附件上传；编辑回填 | 业务链已验证（转化清单-编辑链） | - | 写操作需专用测试数据并可清理；与 platform.ListAdd 共用组件，需分别验证入口参数 |
| `platform.ResearchAdd` | 新增研发项目 | 表单页 | 基础资料 | 研发项目管理（platform.ResearchManage） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/project/add 等 5 个 | 表单字段：8 项；必填规则：7 条；附件上传 | 已访问/结构 WARN | - | 写操作需专用测试数据并可清理；主查询未配置，仅结构判定；与 platform.ResearchEdit 共用组件，需分别验证入口参数 |
| `platform.ResearchEdit` | 编辑研发项目 | 表单页 | 基础资料 | 研发项目管理（platform.ResearchManage） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/outcomemanage/project/add 等 5 个 | 表单字段：8 项；必填规则：7 条；附件上传；编辑回填 | 业务链已验证（研发项目-编辑链） | - | 写操作需专用测试数据并可清理；与 platform.ResearchAdd 共用组件，需分别验证入口参数 |
| `platform.BasicSetting` | 用户画像 | 表单页 | 系统管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | GET /api/sys/user/detail/${id} 等 2 个 | 表单字段（未提取到显式 label） | 已访问/结构 FAIL | - | 依赖 query：fromLogin；主查询未配置，仅结构判定 |
| `platform.ActivityListAdd` | 新增活动 | 表单页 | 活动管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/file/upload 等 8 个 | 表单字段：21 项；必填规则：15 条；附件上传 | 已访问/结构 PASS | - | 写操作需专用测试数据并可清理；与 platform.ActivityListEdit 共用组件，需分别验证入口参数 |
| `platform.ActivityListEdit` | 编辑活动 | 表单页 | 活动管理 | 平台布局（一级菜单） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/file/upload 等 8 个 | 表单字段：21 项；必填规则：15 条；附件上传；编辑回填 | 业务链已验证（活动编辑链） | - | 依赖 query：taskId/from/curNodeCode/instanceId，需真实任务或记录；写操作需专用测试数据并可清理；与 platform.ActivityListAdd 共用组件，需分别验证入口参数 |
| `platform.ActivitySubmit` | 活动投稿 | 表单页 | 活动管理 | 活动列表 → 活动投稿 | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 表单字段（未提取到显式 label） | 已访问/结构 WARN | - | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.AddBusiness` | 新建商机 | 表单页 | 成果转化 | 商机管理 → 新建商机 | 否 | admin（实测）/ 其他待验证 | POST /api/businessOpportunity/addBusinessOpportunity | 表单字段：2 项；必填规则：36 条；Tab：基础信息；操作：取消 | 已访问/结构 WARN | - | 依赖 query：opportunityType/categoryType/id/recordId；主查询未配置，仅结构判定 |
| `platform.EditBusiness` | 编辑商机 | 表单页 | 成果转化 | 商机管理 → 编辑商机 | 否 | admin（实测）/ 其他待验证 | POST /api/businessOpportunity/updateBusinessOpportunity | 表单字段：1 项；必填规则：36 条；Tab：基础信息、转化进展；操作：取消；编辑回填 | 已访问/结构 WARN | - | 依赖 query：opportunityType/categoryType/id/recordId；写操作需专用测试数据并可清理；主查询未配置，仅结构判定 |
| `platform.AddAutoOutcome` | 新增申报 | 表单页 | 成果管理 | 分公司自主成果 → 新增申报 | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 表单字段（未提取到显式 label）；必填规则：6 条；附件上传；操作：模板下载、取 消、保存、提交审批 | 已访问/结构 WARN | - | 依赖 query：id/recordId；写操作需专用测试数据并可清理；主查询未配置，仅结构判定 |
| `platform.EditAutoOutcome` | 编辑申报 | 表单页 | 成果管理 | 分公司自主成果 → 编辑申报（query.id） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 表单字段（未提取到显式 label）；必填规则：6 条；附件上传；操作：模板下载、取 消、保存、提交审批；编辑回填 | 已访问/结构 FAIL | - | 依赖 query：id/from/taskId，需真实任务或记录；写操作需专用测试数据并可清理；主查询未配置，仅结构判定 |

### 看板页（3）

| routeId | 页面 | 页面类型 | 业务模块 | 父级入口 | 动态 | 所需角色 | 主要接口 | 核心页面操作 | 当前自动化覆盖 | WP4-A | 尚缺测试数据/条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `web.DataGovernance` | 数据治理 | 看板页 | 数据看板 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记；必需指标接口 7 个 | 指标接口：7 个；指标数据加载 | 已访问/结构 PASS | - | 需指标基线数据；主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `web.DataSolute` | 成果溯源 | 看板页 | 数据看板 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 区块：Left Column: 成果信息；指标数据加载 | 已访问/结构 WARN | - | 需指标基线数据；主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.DataBoard` | 数据看板 | 看板页 | 数据看板 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记；必需指标接口 2 个 | 区块：标签头、整体情况、趋势统计、统计指标、成果统计；筛选：排名前十、排名后十、对外转化金额、转化利润；指标接口：2 个；指标数据加载 | 已访问/结构 PASS | - | 需指标基线数据；主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |

### 自定义页（12）

| routeId | 页面 | 页面类型 | 业务模块 | 父级入口 | 动态 | 所需角色 | 主要接口 | 核心页面操作 | 当前自动化覆盖 | WP4-A | 尚缺测试数据/条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `web.AIAssitant` | AI助手 | 自定义页 | AI 助手 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | GET /api/sys/aichat/capabilities 等 2 个 | 区块组件：Slider、NoticeBar、UnifiedAiSession、EmptyAiSesstion | 已访问/结构 WARN | - | 主查询未配置，仅结构判定 |
| `web.Main` | 首页 | 自定义页 | 门户首页 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 区块：搜索框、表格内容 | 已访问/结构 WARN | - | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `web.achievementfair` | 成果集市 | 自定义页 | 成果集市 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | GET /api/sys/market/myTags | 区块：右侧贴边标签、顶部banner、四个数量 展示、AI专属推荐、最新榜 | 已访问/结构 WARN | - | 主查询未配置，仅结构判定 |
| `web.achievementFairFirstlevel` | 成果集市一级筛选 | 自定义页 | 成果集市 | 成果集市（web.achievementfair） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 区块：AI搜索 | 已访问/结构 WARN | - | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `web.SpecialArea` | 专区 | 自定义页 | 专区 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/specialarea/page 等 5 个 | 区块：卡片列表 | 已访问/结构 PASS | - | — |
| `web.PromotionManage` | 成果推广 | 自定义页 | 成果推广 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | GET /api/sys/achievementpromotion/queryActivityNavigationTree | 区块：顶部banner、搜索框、AI搜索提示、活动展示区域、左侧菜单 | 已访问/结构 WARN | - | 主查询未配置，仅结构判定 |
| `web.NewsSection` | 资讯专区 | 自定义页 | 资讯专区 | 门户布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/market/outcome/search 等 2 个 | 区块：顶部banner、搜索框、展示区域、左侧菜单 | 已访问/结构 PASS | - | — |
| `platform.UserInfo` | 个人中心 | 自定义页 | 个人中心 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 区块：主内容区域、左侧导航栏、右侧内容区域、重定向到基本设置 | 已访问/结构 WARN | - | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.ProfitMaintenance` | 效益维护 | 自定义页 | 成果管理 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 区块组件：Header | 已访问/结构 WARN | - | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.MyFavorite` | 我的收藏 | 自定义页 | 个人中心 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | POST /api/sys/personal/collection/page 等 3 个 | 区块：左侧导航栏、右侧内容区域、底部信息、空状态、分页 | 已访问/结构 PASS | - | — |
| `platform.BusinessManage` | 商机管理 | 自定义页 | 成果转化 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 区块组件：BusinessList | 已访问/结构 WARN | - | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |
| `platform.AutoOutcomeProcess` | 分公司自主成果转化进展 | 自定义页 | 成果转化 | 平台布局（一级菜单） | 否 | admin（实测）/ 其他待验证 | 注册表未登记接口 | 区块组件：BusinessList | 已访问/结构 WARN | - | 主查询未配置，仅结构判定；接口未登记，需补扫描或人工确认 |

### 业务流程页（6）

| routeId | 页面 | 页面类型 | 业务模块 | 父级入口 | 动态 | 所需角色 | 主要接口 | 核心页面操作 | 当前自动化覆盖 | WP4-A | 尚缺测试数据/条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `platform.FlowTrack` | 流程跟踪 | 业务流程页 | 成果管理 | 我的应用 / 调度中心 → 流程跟踪（:id + query） | 是（id） | admin（实测）/ 其他待验证 | POST /api/sys/application/${type}/detail 等 2 个 | 审批状态/审批流；按钮：返回；query：dealType、taskId、recordId、categoryType | BLOCKED：已扫描 39 条应用、1 页、39 条效益接口，0 条效益记录（经济效益/市场效益/其他效益） | - | 已扫描 39 条应用、1 页、39 条效益接口，0 条效益记录（经济效益/市场效益/其他效益） |
| `platform.Flowconfig` | 流程配置 | 业务流程页 | 流程管理 | 流程管理 → 流程配置（:id） | 是（id） | admin（实测）/ 其他待验证 | POST /api/flow/design/saveConfig 等 3 个 | 审批状态/审批流；按钮：返回；query：iscopy、flow | 业务链已验证（WP3 真实入口详情） | - | 业务状态前置条件需构造 |
| `platform.PlanConfrimBusiness` | 分润计划制定 | 业务流程页 | 成果转化 | 商机管理 / 调度中心 → 分润计划制定（query.id） | 否 | admin（实测）/ 其他待验证 | POST /api/businessOpportunity/updateBusinessOpportunity 等 2 个 | Tab：基础信息、转化进展、分润信息、结项信息；审批状态/审批流；按钮：取消；query：instanceId、opportunityType、id、categoryType | 已访问/结构 WARN | - | 依赖 query：id/recordId/categoryType/definitionId/opportunityType，需真实任务或记录；主查询未配置，仅结构判定；业务状态前置条件需构造 |
| `platform.ProfitShareAudit` | 分润审核 | 业务流程页 | 成果转化 | 商机管理 / 调度中心 → 分润审核（query.id） | 否 | admin（实测）/ 其他待验证 | POST /api/businessOpportunity/confirmProfitShareConfig 等 2 个 | Tab：基础信息、转化进展、分润信息、结项信息；审批状态/审批流；按钮：取消；query：instanceId、opportunityType、id、categoryType | 已访问/结构 WARN | - | 依赖 query：id/recordId/categoryType/definitionId/opportunityType，需真实任务或记录；主查询未配置，仅结构判定；业务状态前置条件需构造 |
| `platform.BusinessFinish` | 结项收入确认 | 业务流程页 | 成果转化 | 商机管理 / 调度中心 → 结项（:id） | 是（id） | admin（实测）/ 其他待验证 | POST /api/businessOpportunity/updateBusinessOpportunity 等 2 个 | Tab：基础信息、转化进展、分润信息、结项信息；审批状态/审批流；按钮：取消；query：opportunityType、categoryType、id、recordId | 业务链已验证（WP3 真实入口详情） | - | 业务状态前置条件需构造 |
| `platform.DetailsBusiness` | 商机详情 | 业务流程页 | 成果转化 | 商机管理 / 调度中心 → 商机详情（:id） | 是（id） | admin（实测）/ 其他待验证 | POST /api/businessOpportunity/activateBusinessOpportunity/${id} 等 3 个 | Tab：基础信息、转化进展、分润信息、结项信息；审批状态/审批流；按钮：取消；query：from、curNodeCode、definitionId、opportunityType | 业务链已验证（WP3 真实入口详情） | - | 业务状态前置条件需构造 |

## 五、动态路由与参数缺口

| routeId | 页面 | 类型 | 参数 | 真实入口 | 样本 | 当前结论 |
| --- | --- | --- | --- | --- | --- | --- |
| `web.achievementFairDetail` | 成果集市详情 | 详情页 | id | 成果集市（web.achievementfair） | 缺 | 业务链已验证（WP3 真实入口详情） |
| `web.SpecialAreaDetail` | 专区详情 | 详情页 | id | 专区（web.SpecialArea） | 缺 | 业务链已验证（WP3 真实入口详情） |
| `web.NoticeDetailWeb` | 详情（NoticeDetailWeb） | 详情页 | query:type/id | 公告管理 → 公告详情（query.type/id） | 缺 | 已访问/结构 WARN |
| `web.activityDetail` | 成果推广详情 | 详情页 | query:from/taskId/categoryType/instanceId | 成果推广 / 调度中心 → 成果推广详情（query.from/taskId） | 缺 | 已访问/结构 FAIL |
| `web.NewsSectionDetail` | 资讯专区详情 | 详情页 | query:newsId | 资讯专区 → 资讯详情（query.newsId） | 缺 | 已访问/结构 FAIL |
| `platform.AddUser` | 新增用户 | 表单页 | query:isEdit/id | 用户管理 → 新增用户 | 缺 | 已访问/结构 WARN |
| `platform.UpdateUser` | 编辑用户 | 表单页 | query:id | 用户管理 → 编辑用户 | 缺 | 已访问/结构 WARN |
| `platform.AddInfoManage` | 新增资讯 | 表单页 | query:fromType/newsId | 资讯管理 → 新增资讯 | 缺 | 已访问/结构 WARN |
| `platform.EditInfoManage` | 编辑资讯 | 表单页 | query:fromType/newsId | 资讯管理 → 编辑资讯 | 缺 | 已访问/结构 WARN |
| `platform.DetailInfoManage` | 资讯详情 | 详情页 | query:newsId | 资讯管理 → 资讯详情（query.newsId） | 缺 | 已访问/结构 FAIL |
| `platform.AddOutcome` | 新建成果 | 表单页 | query:instanceId | 我的成果 → 新建成果 | 缺 | 已访问/结构 WARN |
| `platform.EditOutcome` | 编辑成果 | 表单页 | query:id/from/taskId | 我的成果 → 编辑成果（query.id） | 缺 | 已访问/结构 FAIL |
| `platform.DetailOutcome` | 成果详情 | 详情页 | id | 我的成果 → 成果详情（:id） | 缺 | 业务链已验证（WP3 真实入口详情） |
| `platform.ProjectInputs` | 项目导入 | 详情页 | query:row/instanceId | 平台布局（一级菜单） | 缺 | 已访问/结构 WARN |
| `platform.BenefitOverview` | 效益详情 | 详情页 | query:outcomeName/id | 我的应用 → 效益详情（query.outcomeName） | 缺 | 已访问/结构 FAIL |
| `platform.FlowTrack` | 流程跟踪 | 业务流程页 | id | 我的应用 / 调度中心 → 流程跟踪（:id + query） | 缺 | BLOCKED：已扫描 39 条应用、1 页、39 条效益接口，0 条效益记录（经济效益/市场效益/其他效益） |
| `platform.PatentDetail` | 专利详情 | 详情页 | id | 专利管理（platform.PatentManage） | 缺 | 业务链已验证（专利详情/编辑链） |
| `platform.PatentEdit` | 编辑专利 | 表单页 | id | 专利管理（platform.PatentManage） | 缺 | 业务链已验证（专利详情/编辑链） |
| `platform.PaperDetail` | 论文详情 | 详情页 | id | 论文管理（platform.PaperManage） | 缺 | 业务链已验证（论文-详情链） |
| `platform.PaperEdit` | 编辑论文 | 表单页 | id | 论文管理（platform.PaperManage） | 缺 | 业务链已验证（论文-编辑链） |
| `platform.StandardDetail` | 标准详情 | 详情页 | id | 标准管理（platform.StandardManage） | 缺 | 业务链已验证（标准-详情链） |
| `platform.StandardEdit` | 编辑标准 | 表单页 | id | 标准管理（platform.StandardManage） | 缺 | 业务链已验证（标准-编辑链） |
| `platform.CopyrightDetail` | 软著详情 | 详情页 | id | 软著管理（platform.CopyrightManage） | 缺 | 业务链已验证（软著-详情链） |
| `platform.CopyrightEdit` | 编辑软著 | 表单页 | id | 软著管理（platform.CopyrightManage） | 缺 | 业务链已验证（软著-编辑链） |
| `platform.AwardDetail` | 奖项详情 | 详情页 | id | 奖项管理（platform.AwardManage） | 缺 | 业务链已验证（获奖-详情链） |
| `platform.AwardEdit` | 编辑奖项 | 表单页 | id | 奖项管理（platform.AwardManage） | 缺 | BLOCKED：存在 1 条 draft/rejected 记录，但都缺少可用于真实搜索的名称，无法从 UI 定位 |
| `platform.ThreeTopDetail` | 三首详情 | 详情页 | id | 三首管理（platform.ThreeTopManage） | 缺 | 业务链已验证（三首-详情链） |
| `platform.ThreeTopEdit` | 编辑三首 | 表单页 | id | 三首管理（platform.ThreeTopManage） | 缺 | 业务链已验证（三首-编辑链） |
| `platform.ListDetail` | 成果转化清单详情 | 详情页 | id | 成果转化清单管理（platform.ListManage） | 缺 | 业务链已验证（转化清单-详情链） |
| `platform.ListEdit` | 编辑成果转化清单 | 表单页 | id | 成果转化清单管理（platform.ListManage） | 缺 | 业务链已验证（转化清单-编辑链） |
| `platform.ResearchDetail` | 研发项目详情 | 详情页 | id | 研发项目管理（platform.ResearchManage） | 缺 | 业务链已验证（研发项目-详情链） |
| `platform.ResearchEdit` | 编辑研发项目 | 表单页 | id | 研发项目管理（platform.ResearchManage） | 缺 | 业务链已验证（研发项目-编辑链） |
| `platform.ProductDetail` | 产品详情 | 详情页 | id | 产品管理（platform.ProductManage） | 缺 | 业务链已验证（WP3 真实入口详情） |
| `platform.revolutionDetail` | 在岗革新详情 | 详情页 | id | 在岗革新管理（platform.RevolutionManage） | 缺 | 业务链已验证（WP3 真实入口详情） |
| `platform.QuestionView` | 问题详情 | 详情页 | query:id | 问题反馈 → 问题详情（query.id） | 缺 | 已访问/结构 FAIL |
| `platform.Flowconfig` | 流程配置 | 业务流程页 | id | 流程管理 → 流程配置（:id） | 缺 | 业务链已验证（WP3 真实入口详情） |
| `platform.BasicSetting` | 用户画像 | 表单页 | query:fromLogin | 平台布局（一级菜单） | 缺 | 已访问/结构 FAIL |
| `platform.NoticeDetail` | 详情（NoticeDetail） | 详情页 | query:id | 信息帮助 → 公告详情（query.id，与 HelpDetail 共用组件） | 缺 | 已访问/结构 FAIL |
| `platform.HelpDetail` | 详情（HelpDetail） | 详情页 | query:id | 信息帮助 → 帮助详情（query.id） | 缺 | 已访问/结构 FAIL |
| `platform.ActivityListEdit` | 编辑活动 | 表单页 | id + query:taskId/from/curNodeCode/instanceId | 平台布局（一级菜单） | 缺 | 业务链已验证（活动编辑链） |
| `platform.AddBusiness` | 新建商机 | 表单页 | query:opportunityType/categoryType/id/recordId | 商机管理 → 新建商机 | 缺 | 已访问/结构 WARN |
| `platform.EditBusiness` | 编辑商机 | 表单页 | query:opportunityType/categoryType/id/recordId | 商机管理 → 编辑商机 | 缺 | 已访问/结构 WARN |
| `platform.PlanConfrimBusiness` | 分润计划制定 | 业务流程页 | query:id/recordId/categoryType/definitionId | 商机管理 / 调度中心 → 分润计划制定（query.id） | 缺 | 已访问/结构 WARN |
| `platform.ProfitShareAudit` | 分润审核 | 业务流程页 | query:id/recordId/categoryType/definitionId | 商机管理 / 调度中心 → 分润审核（query.id） | 缺 | 已访问/结构 WARN |
| `platform.BusinessFinish` | 结项收入确认 | 业务流程页 | id | 商机管理 / 调度中心 → 结项（:id） | 缺 | 业务链已验证（WP3 真实入口详情） |
| `platform.DetailsBusiness` | 商机详情 | 业务流程页 | id | 商机管理 / 调度中心 → 商机详情（:id） | 缺 | 业务链已验证（WP3 真实入口详情） |
| `platform.AddAutoOutcome` | 新增申报 | 表单页 | query:id/recordId | 分公司自主成果 → 新增申报 | 缺 | 已访问/结构 WARN |
| `platform.EditAutoOutcome` | 编辑申报 | 表单页 | query:id/from/taskId | 分公司自主成果 → 编辑申报（query.id） | 缺 | 已访问/结构 FAIL |
| `platform.AutoOutcomeDetail` | 详情（AutoOutcomeDetail） | 详情页 | query:from/recordId/definitionId/curNodeCode | 分公司自主成果 → 详情（query.recordId） | 缺 | 已访问/结构 FAIL |

## 六、仍 BLOCKED 的页面

| routeId | 页面 | 原因 | 补齐条件 |
| --- | --- | --- | --- |
| `platform.FlowTrack` | 流程跟踪 | 已扫描 39 条应用、1 页、39 条效益接口，0 条效益记录（经济效益/市场效益/其他效益） | 已扫描 39 条应用、1 页、39 条效益接口，0 条效益记录（经济效益/市场效益/其他效益） |
| `platform.AwardEdit` | 编辑奖项 | 存在 1 条 draft/rejected 记录，但都缺少可用于真实搜索的名称，无法从 UI 定位 | 存在 1 条 draft/rejected 记录，但都缺少可用于真实搜索的名称，无法从 UI 定位 |

## 七、Day2 FAIL / WARN 需人工复核

| routeId | 页面 | 判定 | 原因 | 初判 |
| --- | --- | --- | --- | --- |
| `web.AIAssitant` | AI助手 | WARN | 未配置主查询，仅按页面结构判定 | 自定义页结构判定偏保守，需人工确认页面是否确有可测结构 |
| `web.Main` | 首页 | WARN | 未配置主查询，仅按页面结构判定 | 自定义页结构判定偏保守，需人工确认页面是否确有可测结构 |
| `web.achievementfair` | 成果集市 | WARN | 未配置主查询，仅按页面结构判定 | 自定义页结构判定偏保守，需人工确认页面是否确有可测结构 |
| `web.achievementFairFirstlevel` | 成果集市一级筛选 | WARN | 未配置主查询，仅按页面结构判定 | 自定义页结构判定偏保守，需人工确认页面是否确有可测结构 |
| `web.InfoManage` | 公告管理 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `web.NoticeDetailWeb` | 详情（NoticeDetailWeb） | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `web.PromotionManage` | 成果推广 | WARN | 未配置主查询，仅按页面结构判定 | 自定义页结构判定偏保守，需人工确认页面是否确有可测结构 |
| `web.activityDetail` | 成果推广详情 | FAIL | 详情页缺少详情区域；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `web.NewsSectionDetail` | 资讯专区详情 | FAIL | 详情页缺少详情区域；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `web.DataSolute` | 成果溯源 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.UserInfo` | 个人中心 | WARN | 未配置主查询，仅按页面结构判定；自定义页只有文本，缺少表格/表单/画布/详情块等结构证据 | 自定义页结构判定偏保守，需人工确认页面是否确有可测结构 |
| `platform.RoleManage` | 角色管理 | WARN | 列表页没有查询区（可能是查询条件内联或页面结构不同，需人工确认）；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.UserManage` | 用户管理 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.AddUser` | 新增用户 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.UpdateUser` | 编辑用户 | WARN | 未配置主查询，仅按页面结构判定 | 依赖 query 参数（id），Day2 无参访问结果不代表页面缺陷，需带真实参数复核 |
| `platform.OrgManage` | 组织管理 | WARN | 未配置主查询，仅按页面结构判定；控制台报错 291 条 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.TagManage` | 标签管理 | WARN | 列表页没有查询区（可能是查询条件内联或页面结构不同，需人工确认）；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.LineManage` | 流程管理 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.MessageManage` | 信息帮助 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.TabletManage` | 系统公告 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.Configuration` | 属性配置 | FAIL | 表单页没有表单容器；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.InformationManage` | 资讯管理 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.AddInfoManage` | 新增资讯 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.EditInfoManage` | 编辑资讯 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.DetailInfoManage` | 资讯详情 | FAIL | 页面未渲染出可读内容（文本过短且无表格/表单/图表）；详情页缺少详情区域；主查询未观察到响应（可能未发出、被导航取消或超出等待时间） | 需人工复核页面结构与数据 |
| `platform.MyOutcome` | 我的成果 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.AddOutcome` | 新建成果 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.EditOutcome` | 编辑成果 | FAIL | 页面未渲染出可读内容（文本过短且无表格/表单/图表）；表单页没有表单容器；未配置主查询，仅按页面结构判定 | 依赖 query 参数（id/from/taskId），Day2 无参访问结果不代表页面缺陷，需带真实参数复核 |
| `platform.ProjectInputs` | 项目导入 | WARN | 列表页没有查询区（可能是查询条件内联或页面结构不同，需人工确认）；未配置主查询，仅按页面结构判定；控制台报错 1 条 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.MyApplication` | 我的应用 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.ProfitMaintenance` | 效益维护 | WARN | 未配置主查询，仅按页面结构判定；控制台报错 1 条 | 自定义页结构判定偏保守，需人工确认页面是否确有可测结构 |
| `platform.BenefitOverview` | 效益详情 | FAIL | 详情页缺少详情区域；未配置主查询，仅按页面结构判定；控制台报错 1 条 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.OutcomeSetting` | 属性配置 | FAIL | 页面未渲染出可读内容（文本过短且无表格/表单/图表）；表单页没有表单容器；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.PatentManage` | 专利管理 | WARN |  | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.PatentAdd` | 新增专利 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.PaperManage` | 论文管理 | WARN |  | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.PaperAdd` | 新增论文 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.StandardManage` | 标准管理 | WARN |  | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.StandardAdd` | 新增标准 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.CopyrightManage` | 软著管理 | WARN |  | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.CopyrightAdd` | 新增软著 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.AwardManage` | 奖项管理 | WARN |  | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.ThreeTopManage` | 三首管理 | WARN |  | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.ThreeTopAdd` | 新增三首 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.ListManage` | 成果转化清单管理 | WARN |  | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.ListAdd` | 新增成果转化清单 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.ResearchManage` | 研发项目管理 | WARN |  | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.ResearchAdd` | 新增研发项目 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.ProductManage` | 产品管理 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.RevolutionManage` | 在岗革新管理 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.QuestionFeedback` | 问题反馈 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.QuestionView` | 问题详情 | FAIL | 详情页缺少详情区域；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.TaskCenter` | 任务中心 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.MenuManage` | 菜单管理 | WARN | 列表页没有查询区（可能是查询条件内联或页面结构不同，需人工确认）；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.BasicSetting` | 用户画像 | FAIL | 表单页没有表单容器；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.MyComment` | 我的评价 | WARN | 列表页没有查询区（可能是查询条件内联或页面结构不同，需人工确认）；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.MyQuestion` | 我的提问 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.NoticeDetail` | 详情（NoticeDetail） | FAIL | 页面未渲染出可读内容（文本过短且无表格/表单/图表）；详情页缺少详情区域；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.HelpDetail` | 详情（HelpDetail） | FAIL | 页面未渲染出可读内容（文本过短且无表格/表单/图表）；详情页缺少详情区域；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.ActivitySubmit` | 活动投稿 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.BusinessManage` | 商机管理 | WARN | 未配置主查询，仅按页面结构判定 | 自定义页结构判定偏保守，需人工确认页面是否确有可测结构 |
| `platform.AutoOutcomeProcess` | 分公司自主成果转化进展 | WARN | 未配置主查询，仅按页面结构判定 | 自定义页结构判定偏保守，需人工确认页面是否确有可测结构 |
| `platform.AddBusiness` | 新建商机 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.EditBusiness` | 编辑商机 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.PlanConfrimBusiness` | 分润计划制定 | WARN | 未配置主查询，仅按页面结构判定 | 依赖 query 参数（id/recordId/categoryType），Day2 无参访问结果不代表页面缺陷，需带真实参数复核 |
| `platform.ProfitShareAudit` | 分润审核 | WARN | 未配置主查询，仅按页面结构判定 | 依赖 query 参数（id/recordId/categoryType），Day2 无参访问结果不代表页面缺陷，需带真实参数复核 |
| `platform.AutoOutcome` | 分公司自主成果 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.AddAutoOutcome` | 新增申报 | WARN | 未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |
| `platform.EditAutoOutcome` | 编辑申报 | FAIL | 页面未渲染出可读内容（文本过短且无表格/表单/图表）；表单页没有表单容器；未配置主查询，仅按页面结构判定 | 依赖 query 参数（id/from/taskId），Day2 无参访问结果不代表页面缺陷，需带真实参数复核 |
| `platform.AutoOutcomeDetail` | 详情（AutoOutcomeDetail） | FAIL | 详情页缺少详情区域；未配置主查询，仅按页面结构判定 | 未配置主查询，PASS/WARN 只代表页面可挂载 |

## 八、阶段验收回答（WP1 口径）

- 106 条页面分别覆盖了什么：106 条完成静态分类；104 条完成实际访问（结构巡检）；33 条完成只读业务链（web.achievementFairDetail、web.SpecialAreaDetail、platform.DetailOutcome、platform.PatentManage、platform.PatentDetail、platform.PatentEdit、platform.PaperManage、platform.PaperDetail、platform.PaperEdit、platform.StandardManage、platform.StandardDetail、platform.StandardEdit、platform.CopyrightManage、platform.CopyrightDetail、platform.CopyrightEdit、platform.AwardManage、platform.AwardDetail、platform.ThreeTopManage、platform.ThreeTopDetail、platform.ThreeTopEdit、platform.ListManage、platform.ListDetail、platform.ListEdit、platform.ResearchManage、platform.ResearchDetail、platform.ResearchEdit、platform.ProductDetail、platform.revolutionDetail、platform.Flowconfig、platform.ActivityList、platform.ActivityListEdit、platform.BusinessFinish、platform.DetailsBusiness）；写操作 0 条。
- 已实际访问：104 条，其中 Day2 PASS 10、WARN 57、FAIL 13。
- 仍 BLOCKED：2 条，全部是缺真实记录/任务参数或业务状态前置条件，未猜 ID、未放宽请求策略。
- 需要测试数据：26 条动态路由中有 2 条缺样本；24 条页面依赖 query 参数；26 条新增/编辑表单需要可清理的写测试数据。
- 疑似产品缺陷：1 条已确认页面文案缺陷（platform.StandardDetail 把“标准号”显示为“标准”）；1 组待复核路由重复（platform.NoticeDetail / platform.HelpDetail 共用 helpDetail.vue）。Day2 13 条 FAIL 中 11 条已确认依赖 query 参数，无参访问失败不代表页面缺陷。
- 需求用例未覆盖：WP5 需求驱动回归尚未开始，当前矩阵不回答需求覆盖率。
- 新版本回归：按 WP5 的 A（106 条全站页面）+ B（需求用例 Excel 回填）两套范围执行；本矩阵可直接作为 A 的范围清单。

## 九、WP4-A 列表页逐页功能结论

- 运行：`wp4a-list-20261215-final`；覆盖 30 条真实列表页；PASS 29 / FAIL 1 / BLOCKED 0 / N/A 0。
- ProjectInputs 是项目投入详情页（需要 `row` 参数），不属于列表页，已转入 WP4-B。

| routeId | 页面 | 结论 | 原因码 | 主查询 | HTTP/code | 接口/页面行数 | 查询（值 / 页面行） | 重置（请求/重复/恢复） | 分页（请求 / 接口/页面 / 首行） | 行操作 | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `web.DispatchingCenter` | 调度中心 | **PASS** | list-functional-verified | `POST /api/approval/todo` | 200 / 0 | 2 / 2 | 无查询区 | PASS（1/0/已恢复） | NOT_APPLICABLE（page=-，-/-，首行未变） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/dispatchingCenter/chain.json` |
| `web.InfoManage` | 公告管理 | **PASS** | list-functional-verified | `POST /api/sys/systemnotice/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，6/6，首行变化） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/infoManage/chain.json` |
| `platform.RoleManage` | 角色管理 | **PASS** | list-functional-verified | `GET /api/sys/role/page` | 200 / 0 | 10 / 10 | 无查询区 | NOT_APPLICABLE（-/0/未恢复） | PASS（page=2，4/4，首行变化） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/roleManage/chain.json` |
| `platform.UserManage` | 用户管理 | **PASS** | list-functional-verified | `POST /api/sys/user/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/userManage/chain.json` |
| `platform.OrgManage` | 组织管理 | **PASS** | list-functional-verified | `GET /api/sys/dept/tree` | 200 / 0 | 14 / 291 | 无查询区 | NOT_APPLICABLE（-/0/未恢复） | NOT_APPLICABLE（page=-，-/-，首行未变） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/orgManage/chain.json` |
| `platform.TagManage` | 标签管理 | **PASS** | list-functional-verified | `GET /api/sys/tag/tree` | 200 / 0 | 58 / 597 | 无查询区 | NOT_APPLICABLE（-/0/未恢复） | NOT_APPLICABLE（page=-，-/-，首行未变） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/tagManage/chain.json` |
| `platform.LineManage` | 流程管理 | **PASS** | list-functional-verified | `POST /api/flow/design/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/lineManage/chain.json` |
| `platform.MessageManage` | 信息帮助 | **FAIL** | reset-failed | `POST /api/sys/infohelp/page` | 200 / 0 | 10 / 10 | 无查询区 | FAIL（1/1/未恢复） | BLOCKED（page=-，-/-，首行未变） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/messageManage/chain.json` |
| `platform.TabletManage` | 系统公告 | **PASS** | list-functional-verified | `POST /api/sys/systemnotice/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，8/8，首行变化） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/tabletManage/chain.json` |
| `platform.InformationManage` | 资讯管理 | **PASS** | list-functional-verified | `POST /api/news/queryNewsPage` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/informationManage/chain.json` |
| `platform.MyOutcome` | 我的成果 | **PASS** | list-functional-verified | `POST /api/outcome/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/myOutcome/chain.json` |
| `platform.MyApplication` | 我的应用 | **PASS** | list-functional-verified | `POST /api/sys/application/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/myApplication/chain.json` |
| `platform.MyManage` | 我的管理 | **PASS** | list-functional-verified | `POST /api/outcome/manage/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/myManage/chain.json` |
| `platform.PatentManage` | 专利管理 | **PASS** | list-functional-verified | `POST /api/sys/outcomemanage/patent/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/patentManage/chain.json` |
| `platform.PaperManage` | 论文管理 | **PASS** | list-functional-verified | `POST /api/sys/outcomemanage/thesis/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/paperManage/chain.json` |
| `platform.StandardManage` | 标准管理 | **PASS** | list-functional-verified | `POST /api/sys/outcomemanage/standard/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/standardManage/chain.json` |
| `platform.CopyrightManage` | 软著管理 | **PASS** | list-functional-verified | `POST /api/sys/outcomemanage/softwareright/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/copyrightManage/chain.json` |
| `platform.AwardManage` | 奖项管理 | **PASS** | list-functional-verified | `POST /api/sys/outcomemanage/award/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/awardManage/chain.json` |
| `platform.ThreeTopManage` | 三首管理 | **PASS** | list-functional-verified | `POST /api/sys/outcomemanage/threefirst/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/threeTopManage/chain.json` |
| `platform.ListManage` | 成果转化清单管理 | **PASS** | list-functional-verified | `POST /api/sys/outcomemanage/achivementconversion/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/listManage/chain.json` |
| `platform.ResearchManage` | 研发项目管理 | **PASS** | list-functional-verified | `POST /api/sys/outcomemanage/project/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/researchManage/chain.json` |
| `platform.ProductManage` | 产品管理 | **PASS** | list-functional-verified | `POST /api/sys/product/productInfoPage` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/productManage/chain.json` |
| `platform.RevolutionManage` | 在岗革新管理 | **PASS** | list-functional-verified | `POST /api/sys/innovation/onTheJobInnovationPage` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/revolutionManage/chain.json` |
| `platform.QuestionFeedback` | 问题反馈 | **PASS** | list-functional-verified | `POST /api/sys/market/questionFeedback/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，2/2，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/questionFeedback/chain.json` |
| `platform.TaskCenter` | 任务中心 | **PASS** | list-functional-verified | `POST /api/tasks/list` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/taskCenter/chain.json` |
| `platform.MenuManage` | 菜单管理 | **PASS** | list-functional-verified | `GET /api//sys/menu/tree` | 200 / 0 | 9 / 240 | 无查询区 | NOT_APPLICABLE（-/0/未恢复） | NOT_APPLICABLE（page=-，-/-，首行未变） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/menuManage/chain.json` |
| `platform.MyComment` | 我的评价 | **PASS** | list-functional-verified | `POST /api/sys/personal/evaluation/page` | 200 / 0 | 10 / 10 | 无查询区 | NOT_APPLICABLE（-/0/未恢复） | PASS（page=2，7/7，首行变化） | NOT_APPLICABLE | `reports/site/wp4a-list/wp4a-list-20261215-final/myComment/chain.json` |
| `platform.MyQuestion` | 我的提问 | **PASS** | list-functional-verified | `POST /api/sys/personal/question/pageOwn` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，3/3，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/myQuestion/chain.json` |
| `platform.ActivityList` | 活动列表 | **PASS** | list-functional-verified | `POST /api/activity/queryActivityPage` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/activityList/chain.json` |
| `platform.AutoOutcome` | 分公司自主成果 | **PASS** | list-functional-verified | `POST /api/branchOutcomeApply/page` | 200 / 0 | 10 / 10 | 无查询区 | PASS（1/0/已恢复） | PASS（page=2，10/10，首行变化） | PASS | `reports/site/wp4a-list/wp4a-list-20261215-final/autoOutcome/chain.json` |

## 十、WP4-B 详情页逐页功能结论

- 运行：`wp4b-detail-20261215-final`；覆盖 23 个详情页；PASS 21 / FAIL 0 / BLOCKED 2 / N/A 0；业务写请求 0。
- 范围：10 个优先补齐页（真实父级入口）+ 13 个已有 WP2/WP3 业务链页（继承 finalUrl，深化字段/附件）；FlowTrack、Flowconfig、BusinessFinish、DetailsBusiness 归业务流程页，不在本阶段 23 页范围。

| routeId | 页面 | 入口 | 父级 | 详情 URL | 详情接口 | HTTP/code | 字段一致 | 附件（页面/接口） | Tab | 结论 | 原因码 | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `web.achievementFairDetail` | 成果集市详情 | inherited | `/achievementFair` | `http://192.168.100.153:8861/achievementFair/detail/2058799281393848321` | `GET http://192.168.100.153:8861/api/outcome/detail/2058799281393848321` | 200 / 0 | 2/2 | 4/4 | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/achievementFairDetail/chain.json` |
| `web.SpecialAreaDetail` | 专区详情 | inherited | `/SpecialArea` | `http://192.168.100.153:8861/SpecialArea/detail/1983066512110284801?areaName=%E4%B8%AD%E5%9B%BD%E7%A7%BB%E5%8A%A8%E7%B4%AB%E9%87%91%EF%BC%88%E6%B1%9F%E8%8B%8F%EF%BC%89%E5%88%9B%E6%96%B0%E7%A0%94%E7%A9%B6%E9%99%A2%EF%BC%88%E5%85%A8%E7%A7%B0%EF%BC%89%E4%B8%93%E5%8C%BA&areaType=dept&areaIntroduction=%E9%83%A8%E9%97%A8%E6%88%90%E6%9E%9C%E4%B8%93%E5%8C%BA%E8%81%9A%E7%84%A6%E6%9C%AC%E9%83%A8%E9%97%A8%E7%A7%91%E5%88%9B%E6%88%90%E6%9E%9C%EF%BC%8C%E6%95%B4%E5%90%88%E6%8A%80%E6%9C%AF%E4%BA%AE%E7%82%B9%E4%B8%8E%E5%BA%94%E7%94%A8%E6%A1%88%E4%BE%8B%EF%BC%8C%E6%94%AF%E6%8C%81%E5%BF%AB%E9%80%9F%E6%A3%80%E7%B4%A2%E4%B8%8E%E8%AF%A6%E6%83%85%E6%9F%A5%E7%9C%8B%EF%BC%8C%E5%8A%A9%E5%8A%9B%E6%88%90%E6%9E%9C%E9%AB%98%E6%95%88%E6%8E%A8%E5%B9%BF%E3%80%81%E5%86%85%E9%83%A8%E5%A4%8D%E7%94%A8%EF%BC%8C%E5%8A%A0%E9%80%9F%E8%BD%AC%E5%8C%96%E8%90%BD%E5%9C%B0%E3%80%82` | `POST http://192.168.100.153:8861/api/sys/market/outcome/search` | 200 / 0 | 1/1 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/specialAreaDetail/chain.json` |
| `web.NoticeDetailWeb` | 详情（NoticeDetailWeb） | row | `/infoManage?type=2` | `http://192.168.100.153:8861/noticeDetailWeb?id=2130210474185994241&type=2` | `GET http://192.168.100.153:8861/api/sys/systemnotice/detail?id=2130210474185994241` | 200 / 0 | 3/3 | 1/1 | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/noticeDetailWeb/chain.json` |
| `web.activityDetail` | 成果推广详情 | row | `/activityList` | `http://192.168.100.153:8861/promotionManage/detail?recordId=2130216675941294080` | `GET http://192.168.100.153:8861/api/activity/queryActivityDetail/2130216675941294080` | 200 / 0 | 2/2 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/activityDetail/chain.json` |
| `web.NewsSectionDetail` | 资讯专区详情 | card | `/newsSection` | `http://192.168.100.153:8861/newsSection/detail?newsId=2071492695677960192` | `GET http://192.168.100.153:8861/api/news/portalDetail/2071492695677960192` | 200 / 0 | 3/3 | 1/1 | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/newsSectionDetail/chain.json` |
| `platform.DetailInfoManage` | 资讯详情 | row-title | `/informationManage` | `http://192.168.100.153:8861/detailInfoManage?newsId=2130604847921635328` | `POST http://192.168.100.153:8861/api/news/queryNewsDetail` | 200 / 0 | 3/3 | 1/1 | 2/2 | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/detailInfoManage/chain.json` |
| `platform.DetailOutcome` | 成果详情 | inherited | `/myoutcome` | `http://192.168.100.153:8861/detailOutcome/2130216676584337410` | `GET http://192.168.100.153:8861/api/outcome/detail/2130216676584337410` | 200 / 0 | 3/3 | 5/5 | 10/10 | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/detailOutcome/chain.json` |
| `platform.ProjectInputs` | 项目导入 | nested-project | `/myoutcome` | `-` | `-` | - / - | - | - | - | **BLOCKED** | no-project-data | `reports/site/wp4b-detail/wp4b-detail-20261215-final/projectInputs/chain.json` |
| `platform.BenefitOverview` | 效益详情 | row | `/businessManage` | `http://192.168.100.153:8861/benefitOverview?id=1983779096488710146&businessId=2130498892325466114&outcomeName=%E6%B5%8B%E8%AF%95%E4%B8%89%E9%A6%96%E5%B1%95%E7%A4%BA` | `GET http://192.168.100.153:8861/api/sys/application/benefit/list?applicationId=1983779096488710146&businessOppId=2130498892325466114` | 200 / 0 | - | - | 3/3 | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/benefitOverview/chain.json` |
| `platform.PatentDetail` | 专利详情 | inherited | `/patentManage` | `http://192.168.100.153:8861/patentManage/detail/2130216675523178498` | `POST http://192.168.100.153:8861/api/sys/outcomemanage/patent/detail` | 200 / 0 | 6/6 | 1/1 | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/patentDetail/chain.json` |
| `platform.PaperDetail` | 论文详情 | inherited | `/paperManage` | `http://192.168.100.153:8861/paperManage/detail/2130216676005523458` | `POST http://192.168.100.153:8861/api/sys/outcomemanage/thesis/detail` | 200 / 0 | 3/3 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/paperDetail/chain.json` |
| `platform.StandardDetail` | 标准详情 | inherited | `/standardManage` | `http://192.168.100.153:8861/standardManage/detail/2130216676328484866` | `POST http://192.168.100.153:8861/api/sys/outcomemanage/standard/detail` | 200 / 0 | 1/1 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/standardDetail/chain.json` |
| `platform.CopyrightDetail` | 软著详情 | inherited | `/copyrightManage` | `http://192.168.100.153:8861/copyrightManage/detail/2130216676743720961` | `POST http://192.168.100.153:8861/api/sys/outcomemanage/softwareright/detail` | 200 / 0 | 4/4 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/copyrightDetail/chain.json` |
| `platform.AwardDetail` | 奖项详情 | inherited | `/awardManage` | `http://192.168.100.153:8861/awardManage/detail/2103032045795909634` | `POST http://192.168.100.153:8861/api/sys/outcomemanage/award/detail` | 200 / 0 | 3/3 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/awardDetail/chain.json` |
| `platform.ThreeTopDetail` | 三首详情 | inherited | `/threeTopManage` | `http://192.168.100.153:8861/threeTopManage/detail/2018596785031704577` | `POST http://192.168.100.153:8861/api/sys/outcomemanage/threefirst/detail` | 200 / 0 | 2/2 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/threeTopDetail/chain.json` |
| `platform.ListDetail` | 成果转化清单详情 | inherited | `/listManage` | `http://192.168.100.153:8861/listManage/detail/1983489870362828801` | `POST http://192.168.100.153:8861/api/sys/outcomemanage/achivementconversion/detail` | 200 / 0 | 7/7 | 4/4 | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/listDetail/chain.json` |
| `platform.ResearchDetail` | 研发项目详情 | inherited | `/researchManage` | `http://192.168.100.153:8861/researchManage/detail/2057713110874017794` | `POST http://192.168.100.153:8861/api/sys/outcomemanage/project/detail` | 200 / 0 | 4/4 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/researchDetail/chain.json` |
| `platform.ProductDetail` | 产品详情 | inherited | `/productManage` | `http://192.168.100.153:8861/productManage/detail/2112505534810472449?productId=51050001` | `GET http://192.168.100.153:8861/api/sys/product/productInfoImportDetail/2112505534810472449` | 200 / 0 | 2/2 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/productDetail/chain.json` |
| `platform.revolutionDetail` | 在岗革新详情 | inherited | `/revolutionManage` | `http://192.168.100.153:8861/revolutionManage/detail/20260326102` | `GET http://192.168.100.153:8861/api/sys/innovation/onTheJobInnovationImportDetail/20260326102` | 200 / 0 | 2/2 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/revolutionDetail/chain.json` |
| `platform.QuestionView` | 问题详情 | row | `/questionFeedback` | `http://192.168.100.153:8861/questionView?id=1983904777742790658` | `GET http://192.168.100.153:8861/api/sys/personal/questionfeedback/detail?id=1983904777742790658` | 200 / 0 | 2/2 | - | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/questionView/chain.json` |
| `platform.NoticeDetail` | 详情（NoticeDetail） | direct-no-entry | `/messageManage` | `http://192.168.100.153:8861/noticeDetail?id=2100874489451302913` | `GET http://192.168.100.153:8861/api/sys/infohelp/detail?id=2100874489451302913` | 200 / 0 | 2/2 | 1/1 | - | **BLOCKED** | no-parent-entry | `reports/site/wp4b-detail/wp4b-detail-20261215-final/noticeDetail/chain.json` |
| `platform.HelpDetail` | 详情（HelpDetail） | row-title | `/messageManage` | `http://192.168.100.153:8861/helpDetail?id=2100874489451302913` | `GET http://192.168.100.153:8861/api/sys/infohelp/detail?id=2100874489451302913` | 200 / 0 | 3/3 | 1/1 | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/helpDetail/chain.json` |
| `platform.AutoOutcomeDetail` | 详情（AutoOutcomeDetail） | row | `/autoOutcome` | `http://192.168.100.153:8861/autoOutcomeDetail?id=2122966115271143425` | `GET http://192.168.100.153:8861/api/branchOutcomeApply/detail/2122966115271143425` | 200 / 0 | 6/6 | 1/1 | - | **PASS** | detail-verified | `reports/site/wp4b-detail/wp4b-detail-20261215-final/autoOutcomeDetail/chain.json` |

## 十二、WP4-C 表单页逐页功能结论

- 运行：`wp4c-form-20261215-final`；覆盖 32 个表单页；PASS 28 / FAIL 2 / BLOCKED 2 / N/A 0；业务写请求 0。
- 验证深度：编辑页走真实列表行入口 + 真实 ID + 详情接口 + 回填比对；新增页只做结构验证，不提交；属性配置/用户画像/活动投稿为自定义结构页，按核心区块与只读操作验证。

| routeId | 页面 | 模式 | 入口 | 父级 | 最终 URL | 字段（配置/必填/缺失） | 详情接口 | HTTP/code | 回填一致 | 写请求 | 结论 | 原因码 | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `platform.AddUser` | 新增用户 | el-form | button | `/userManage` | `http://192.168.100.153:8861/addUser` | 12/10/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/addUser/chain.json` |
| `platform.UpdateUser` | 编辑用户 | el-form | row | `/userManage` | `http://192.168.100.153:8861/updateUser?id=2130941532594515969&isEdit=1` | 10/8/0 | `GET http://192.168.100.153:8861/api/sys/user/detail/2130941532594515969` | 200 / 0 | 4/4 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/updateUser/chain.json` |
| `platform.Configuration` | 属性配置 | custom | direct | `-` | `http://192.168.100.153:8861/configuration` | 0/0/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/configuration/chain.json` |
| `platform.AddInfoManage` | 新增资讯 | el-form | button | `/informationManage` | `http://192.168.100.153:8861/addInfoManage` | 12/9/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/addInfoManage/chain.json` |
| `platform.EditInfoManage` | 编辑资讯 | el-form | row | `/informationManage` | `http://192.168.100.153:8861/editInfoManage?newsId=2071905927446016000` | 12/9/0 | `POST http://192.168.100.153:8861/api/news/queryNewsDetail` | 200 / 0 | 1/1 | 0 | **FAIL** | page-js-error | `reports/site/wp4c-form/wp4c-form-20261215-final/editInfoManage/chain.json` |
| `platform.AddOutcome` | 新建成果 | el-form | role-check | `-` | `-` | 0/0/0 | `-` | - / - | - | 0 | **BLOCKED** | role-restricted | `reports/site/wp4c-form/wp4c-form-20261215-final/addOutcome/chain.json` |
| `platform.EditOutcome` | 编辑成果 | dynamic-form | row | `/myoutcome` | `http://192.168.100.153:8861/editOutcome?id=2130216676584337410` | 0/0/0 | `GET http://192.168.100.153:8861/api/outcome/detail/2130216676584337410` | 200 / 0 | 1/1 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/editOutcome/chain.json` |
| `platform.OutcomeSetting` | 属性配置 | custom | direct | `-` | `http://192.168.100.153:8861/outcomeSetting` | 0/0/0 | `-` | - / - | - | 0 | **FAIL** | page-content-missing | `reports/site/wp4c-form/wp4c-form-20261215-final/outcomeSetting/chain.json` |
| `platform.PatentAdd` | 新增专利 | el-form | direct | `-` | `http://192.168.100.153:8861/patentManage/add` | 12/4/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/patentAdd/chain.json` |
| `platform.PatentEdit` | 编辑专利 | el-form | row | `/patentManage` | `-` | 0/0/0 | `-` | - / - | - | 0 | **BLOCKED** | no-editable-record | `reports/site/wp4c-form/wp4c-form-20261215-final/patentEdit/chain.json` |
| `platform.PaperAdd` | 新增论文 | el-form | direct | `-` | `http://192.168.100.153:8861/paperManage/add` | 7/6/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/paperAdd/chain.json` |
| `platform.PaperEdit` | 编辑论文 | el-form | row | `/paperManage` | `http://192.168.100.153:8861/paperManage/edit/2061997123964923906` | 7/6/0 | `POST http://192.168.100.153:8861/api/sys/outcomemanage/thesis/detail` | 200 / 0 | 3/3 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/paperEdit/chain.json` |
| `platform.StandardAdd` | 新增标准 | el-form | direct | `-` | `http://192.168.100.153:8861/standardManage/add` | 7/2/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/standardAdd/chain.json` |
| `platform.StandardEdit` | 编辑标准 | el-form | row | `/standardManage` | `http://192.168.100.153:8861/standardManage/edit/2061684392749678594` | 7/2/0 | `POST http://192.168.100.153:8861/api/sys/outcomemanage/standard/detail` | 200 / 0 | 2/2 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/standardEdit/chain.json` |
| `platform.CopyrightAdd` | 新增软著 | el-form | direct | `-` | `http://192.168.100.153:8861/copyrightManage/add` | 6/3/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/copyrightAdd/chain.json` |
| `platform.CopyrightEdit` | 编辑软著 | el-form | row | `/copyrightManage` | `http://192.168.100.153:8861/copyrightManage/edit/1986330369503158274` | 6/3/0 | `POST http://192.168.100.153:8861/api/sys/outcomemanage/softwareright/detail` | 200 / 0 | 4/4 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/copyrightEdit/chain.json` |
| `platform.AwardAdd` | 新增奖项 | el-form | direct | `-` | `http://192.168.100.153:8861/awardManage/add` | 7/0/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/awardAdd/chain.json` |
| `platform.AwardEdit` | 编辑奖项 | el-form | row | `/awardManage` | `http://192.168.100.153:8861/awardManage/edit/2088149824358400001` | 7/0/0 | `POST http://192.168.100.153:8861/api/sys/outcomemanage/award/detail` | 200 / 0 | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/awardEdit/chain.json` |
| `platform.ThreeTopAdd` | 新增三首 | el-form | direct | `-` | `http://192.168.100.153:8861/threeTopManage/add` | 6/5/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/threeTopAdd/chain.json` |
| `platform.ThreeTopEdit` | 编辑三首 | el-form | row | `/threeTopManage` | `http://192.168.100.153:8861/threeTopManage/edit/2018156669716885506` | 6/5/0 | `POST http://192.168.100.153:8861/api/sys/outcomemanage/threefirst/detail` | 200 / 0 | 2/2 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/threeTopEdit/chain.json` |
| `platform.ListAdd` | 新增成果转化清单 | el-form | direct | `-` | `http://192.168.100.153:8861/listManage/add` | 11/7/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/listAdd/chain.json` |
| `platform.ListEdit` | 编辑成果转化清单 | el-form | row | `/listManage` | `http://192.168.100.153:8861/listManage/edit/1986059346753064962` | 11/7/0 | `POST http://192.168.100.153:8861/api/sys/outcomemanage/achivementconversion/detail` | 200 / 0 | 4/4 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/listEdit/chain.json` |
| `platform.ResearchAdd` | 新增研发项目 | el-form | direct | `-` | `http://192.168.100.153:8861/researchManage/add` | 8/7/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/researchAdd/chain.json` |
| `platform.ResearchEdit` | 编辑研发项目 | el-form | row | `/researchManage` | `http://192.168.100.153:8861/researchManage/edit/2057708484305047553` | 8/7/0 | `POST http://192.168.100.153:8861/api/sys/outcomemanage/project/detail` | 200 / 0 | 3/3 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/researchEdit/chain.json` |
| `platform.BasicSetting` | 用户画像 | custom | direct | `-` | `http://192.168.100.153:8861/basicSetting` | 0/0/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/basicSetting/chain.json` |
| `platform.ActivityListAdd` | 新增活动 | el-form | button | `/activityList` | `http://192.168.100.153:8861/activityListAdd` | 21/13/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/activityListAdd/chain.json` |
| `platform.ActivityListEdit` | 编辑活动 | el-form | row | `/activityList` | `http://192.168.100.153:8861/activityListEdit/2130216675941294080` | 17/10/0 | `GET http://192.168.100.153:8861/api/activity/queryActivityDetail/2130216675941294080` | 200 / 0 | 1/1 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/activityListEdit/chain.json` |
| `platform.ActivitySubmit` | 活动投稿 | list-form | direct | `-` | `http://192.168.100.153:8861/activitySubmit` | 0/0/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/activitySubmit/chain.json` |
| `platform.AddBusiness` | 新建商机 | el-form | button | `/businessManage` | `http://192.168.100.153:8861/addBusiness?opportunityType=1` | 12/8/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/addBusiness/chain.json` |
| `platform.EditBusiness` | 编辑商机 | el-form | row | `/businessManage` | `http://192.168.100.153:8861/editBusiness?id=2130864448052408321&opportunityType=1` | 12/8/0 | `GET http://192.168.100.153:8861/api/businessOpportunity/queryBusinessOpportunity/2130864448052408321` | 200 / 0 | 1/1 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/editBusiness/chain.json` |
| `platform.AddAutoOutcome` | 新增申报 | el-form | direct | `-` | `http://192.168.100.153:8861/addAutoOutcome` | 5/3/0 | `-` | - / - | - | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/addAutoOutcome/chain.json` |
| `platform.EditAutoOutcome` | 编辑申报 | el-form | row | `/autoOutcome` | `http://192.168.100.153:8861/editAutoOutcome?id=2122966115271143425` | 6/3/0 | `GET http://192.168.100.153:8861/api/branchOutcomeApply/detail/2122966115271143425` | 200 / 0 | 1/1 | 0 | **PASS** | form-verified | `reports/site/wp4c-form/wp4c-form-20261215-final/editAutoOutcome/chain.json` |

非 PASS 明细：

- `platform.EditInfoManage` FAIL / page-js-error：Cannot resolve a DOM node from Slate node: {"text":"21"}
- `platform.AddOutcome` BLOCKED / role-restricted：admin 打开 /addOutcome 后被重定向到 /main，页面提示“当前角色不支持此功能”；源码 canAddOutcome() 要求 hasPermission(addOutcome) 且 !whetherAdmin，按设计不对管理员开放；非产品缺陷
- `platform.OutcomeSetting` FAIL / page-content-missing：页面缺少核心内容：成果属性；页面正文仅 94 字，低于 300 字
- `platform.PatentEdit` BLOCKED / no-editable-record：检查 60 行（10 行/页），“编辑”入口全部不可用或不存在

## 十三、WP4-D 特殊页面逐页功能结论

- 运行：`wp4d-special-20261215-final`；覆盖 21 个特殊页面；PASS 17 / FAIL 0 / BLOCKED 4 / N/A 0；业务写请求 0。

| routeId | 页面 | 类型 | 核心接口 | HTTP/code | 可视化/组件 | 流程状态 | 结论 | 原因码 | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `web.AIAssitant` | AI助手 | custom | `GET /api/sys/aichat/capabilities` | 200 / 0 | 2 项 | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/aiassitant/chain.json` |
| `web.Main` | 首页 | custom | `GET /api/sys/homepage/queryNumber` | 200 / 0 | 2 项 | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/main/chain.json` |
| `web.achievementfair` | 成果集市 | custom | `POST /api/sys/market/recommend` | 200 / 0 | 1 项 | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/achievementfair/chain.json` |
| `web.achievementFairFirstlevel` | 成果集市一级筛选 | custom | `POST /api/sys/market/outcome/search` | 200 / 0 | 1 项 | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/achievementfairFirstlevel/chain.json` |
| `web.SpecialArea` | 专区 | custom | `POST /api/sys/specialarea/page` | 200 / 0 | 1 项 | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/specialArea/chain.json` |
| `web.PromotionManage` | 成果推广 | custom | `GET /api/sys/achievementpromotion/queryActivityNavigationTree` | 200 / 0 | - | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/promotionManage/chain.json` |
| `web.NewsSection` | 资讯专区 | custom | `POST /api/news/portalPage` | 200 / 0 | 1 项 | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/newsSection/chain.json` |
| `web.DataGovernance` | 数据治理 | dashboard | `POST /api/sys/data-governance/dashboard/core` | 200 / 0 | 10 图 / 10 渲染 | - | **PASS** | dashboard-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/dataGovernance/chain.json` |
| `web.DataSolute` | 成果溯源 | dashboard | `-` | - / - | 3 项 | - | **PASS** | dashboard-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/dataSolute/chain.json` |
| `platform.UserInfo` | 个人中心 | custom | `GET /api/sys/user/queryUserPortrait` | 200 / 0 | - | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/userInfo/chain.json` |
| `platform.ProfitMaintenance` | 效益维护 | custom | `-` | - / - | - | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/profitMaintenance/chain.json` |
| `platform.FlowTrack` | 流程跟踪 | business | `-` | - / - | - | - | **BLOCKED** | no-flow-record | `reports/site/wp4d-special/wp4d-special-20261215-final/flowTrack/chain.json` |
| `platform.Flowconfig` | 流程配置 | business | `POST /api/flow/design/page` | 200 / 0 | - | 8 节点 / 0 动作 | **PASS** | business-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/flowconfig/chain.json` |
| `platform.DataBoard` | 数据看板 | dashboard | `POST /api/datadashboard/outcome/relation-rate` | 200 / 0 | 6 图 / 6 渲染 | - | **PASS** | dashboard-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/dataBoard/chain.json` |
| `platform.MyFavorite` | 我的收藏 | custom | `POST /api/sys/personal/collection/page` | 200 / 0 | 1 项 | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/myFavorite/chain.json` |
| `platform.BusinessManage` | 商机管理 | custom | `POST /api/businessOpportunity/queryBusinessOpportunityPage` | 200 / 0 | - | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/businessManage/chain.json` |
| `platform.AutoOutcomeProcess` | 分公司自主成果转化进展 | custom | `POST /api/businessOpportunity/queryBusinessOpportunityPage` | 200 / 0 | - | - | **PASS** | custom-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/autoOutcomeProcess/chain.json` |
| `platform.PlanConfrimBusiness` | 分润计划制定 | business | `-` | - / - | - | - | **BLOCKED** | no-flow-record | `reports/site/wp4d-special/wp4d-special-20261215-final/planConfrimBusiness/chain.json` |
| `platform.ProfitShareAudit` | 分润审核 | business | `-` | - / - | - | - | **BLOCKED** | no-flow-record | `reports/site/wp4d-special/wp4d-special-20261215-final/profitShareAudit/chain.json` |
| `platform.BusinessFinish` | 结项收入确认 | business | `-` | - / - | - | - | **BLOCKED** | no-eligible-record | `reports/site/wp4d-special/wp4d-special-20261215-final/businessFinish/chain.json` |
| `platform.DetailsBusiness` | 商机详情 | business | `GET /api/businessOpportunity/queryBusinessOpportunity/` | 200 / 0 | - | 0 节点 / 2 动作 | **PASS** | business-verified | `reports/site/wp4d-special/wp4d-special-20261215-final/detailsBusiness/chain.json` |

非 PASS 明细：

- `platform.FlowTrack` BLOCKED / no-flow-record：已从我的应用进入效益维护（第 1 条成果），页面数据行 0 行，没有可用的“流程跟踪”入口；该成果暂无效益记录/流程实例，无法读取流程节点；不伪造记录
- `platform.PlanConfrimBusiness` BLOCKED / no-flow-record：调度中心待办/已办前两页未找到类型包含“分润计划”的工单；缺少该业务流程的真实记录，无法读取流程节点与审批动作；不构造参数、不伪造流程
- `platform.ProfitShareAudit` BLOCKED / no-flow-record：调度中心待办/已办前两页未找到类型包含“分润审核”的工单；缺少该业务流程的真实记录，无法读取流程节点与审批动作；不构造参数、不伪造流程
- `platform.BusinessFinish` BLOCKED / no-eligible-record：检查 10 行，“结项”入口均被禁用；当前商机状态不满足“结项”条件，缺少可执行的真实记录

## 十四、WP4-E 角色权限观测

- 运行：`wp4e-role-20261215-final`；覆盖 12 条代表路由 × admin/viewer，共 24 组观测。
- 说明：只记录真实菜单与直接访问的一致/差异，不把观测结果当作权限正确性验收；缺少角色预期矩阵的差异标 BLOCKED。

| routeId | 页面 | admin 菜单/访问 | viewer 菜单/访问 | 一致性 | 结论 | 原因码 | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `web.DataGovernance` | 数据治理 | 无/可访问 | 无/登录重定向 | admin:menu-unmapped；viewer:identity-unavailable | **BLOCKED** | admin:menu-unmapped；viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/dataGovernance.admin/chain.json` |
| `platform.RoleManage` | 角色管理 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/roleManage.admin/chain.json` |
| `platform.UserManage` | 用户管理 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/userManage.admin/chain.json` |
| `platform.OrgManage` | 组织管理 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/orgManage.admin/chain.json` |
| `platform.MyOutcome` | 我的成果 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/myOutcome.admin/chain.json` |
| `platform.FlowTrack` | 流程跟踪 | 有/可访问 | 无/可访问 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/flowTrack.admin/chain.json` |
| `platform.MyManage` | 我的管理 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/myManage.admin/chain.json` |
| `platform.PatentManage` | 专利管理 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/patentManage.admin/chain.json` |
| `platform.MenuManage` | 菜单管理 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/menuManage.admin/chain.json` |
| `platform.ActivityList` | 活动列表 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/activityList.admin/chain.json` |
| `platform.BusinessManage` | 商机管理 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/businessManage.admin/chain.json` |
| `platform.ProfitShareAudit` | 分润审核 | 有/可访问 | 无/登录重定向 | admin:menu-route-consistent；viewer:identity-unavailable | **BLOCKED** | viewer:identity-unavailable | `reports/site/wp4e-role/wp4e-role-20261215-final/profitShareAudit.admin/chain.json` |

非一致明细：

- `web.DataGovernance` BLOCKED / admin:menu-unmapped；viewer:identity-unavailable：
- `platform.RoleManage` BLOCKED / viewer:identity-unavailable：
- `platform.UserManage` BLOCKED / viewer:identity-unavailable：
- `platform.OrgManage` BLOCKED / viewer:identity-unavailable：
- `platform.MyOutcome` BLOCKED / viewer:identity-unavailable：
- `platform.FlowTrack` BLOCKED / viewer:identity-unavailable：
- `platform.MyManage` BLOCKED / viewer:identity-unavailable：
- `platform.PatentManage` BLOCKED / viewer:identity-unavailable：
- `platform.MenuManage` BLOCKED / viewer:identity-unavailable：
- `platform.ActivityList` BLOCKED / viewer:identity-unavailable：
- `platform.BusinessManage` BLOCKED / viewer:identity-unavailable：
- `platform.ProfitShareAudit` BLOCKED / viewer:identity-unavailable：

## 十五、复现

```powershell
cd <qa-automation 仓库根目录>
npm run site:matrix
```

