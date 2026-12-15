# WP3 剩余动态路由只读验证报告

- 执行日期：2026-12-15
- 分支：`feat/site-inventory`
- 基线：`86da0f3 feat(site): 批量接入基础资料模块业务链（Day5 WP2）`
- 范围：`achievementFairDetail`、`SpecialAreaDetail`、`DetailOutcome`、`ProductDetail`、`revolutionDetail`、`Flowconfig`、`DetailsBusiness`、`BusinessFinish`、`FlowTrack`

## 一、结论

9 条动态路由均先从真实父级页面操作进入，未拼接猜测 URL。**8 条 PASS，1 条 BLOCKED，0 条 FAIL**；全部业务写请求为 0。

覆盖矩阵已回填：**106 条页面中实际访问 104 条，只读业务链验证 33 条，仍 BLOCKED 2 条**（WP2 结束时为 96 / 25 / 10）。剩余 2 条为 `platform.AwardEdit`（缺有名称的可编辑获奖记录）和 `platform.FlowTrack`（缺效益记录）。

| 路由 | 父级入口 | 最终 URL / ID | 只读接口 | 关键值回显 | 结果 |
| --- | --- | --- | --- | --- | --- |
| `web.achievementFairDetail` | 成果集市首页轮播 | `/achievementFair/detail/2058799281393848321` | `GET /api/outcome/detail/{id}` | 【0525】测试成果集市1 | PASS |
| `web.SpecialAreaDetail` | 专区首页卡片 | `/SpecialArea/detail/1983066512110284801?areaName=…&areaType=dept` | `POST /api/sys/market/outcome/search` | 新建研发项目333 | PASS |
| `platform.DetailOutcome` | 我的成果行内“查看” | `/detailOutcome/2130216676584337410` | `GET /api/outcome/detail/{id}` | 【xin】创建成果248 | PASS |
| `platform.ProductDetail` | 产品管理行内“详情” | `/productManage/detail/2112505534810472449?productId=51050001` | `GET /api/sys/product/productInfoImportDetail/{id}` | 5G新通话-DC基础功能 | PASS |
| `platform.revolutionDetail` | 在岗革新管理行内“详情” | `/revolutionManage/detail/20260326102` | `GET /api/sys/innovation/onTheJobInnovationImportDetail/{id}` | 优化电子商务产品升级机制 | PASS |
| `platform.Flowconfig` | 流程管理行内“配置” | `/flowconfig/2122156559259521026?categoryId=22` | `GET /api/flow/design/detail/{id}` | 测试111-分公司成果入库 | PASS |
| `platform.DetailsBusiness` | 商机管理行内“详情” | `/DetailsBusiness/2130864448052408321?id=…&opportunityType=1` | `GET /api/businessOpportunity/queryBusinessOpportunity/{id}` | xhx1对于【接口】服务定价+成果标签的引用商机 | PASS |
| `platform.BusinessFinish` | 商机管理搜索后“更多 → 结项” | `/businessFinish/2094234436222386177?id=…&opportunityType=1` | `GET /api/businessOpportunity/queryBusinessOpportunity/{id}` | 超管123对于【0525】验证手册下载的引用商机 | PASS |
| `platform.FlowTrack` | 我的应用 → 效益维护 → 跟踪 | — | `GET /api/sys/application/{type}/detail` | — | **BLOCKED** |

## 二、各路由的参数与前置条件

- **成果集市详情**：首页轮播标题可点击，进入 `/achievementFair/detail/:id`；`GET /api/outcome/detail/{id}` 返回 `baseInfo.outcomeName`，页面头部展示该名称。
- **专区详情**：首页卡片携带 `id`、`areaName`、`areaType`、`areaIntroduction` 四个参数进入；详情页通过 `POST /api/sys/market/outcome/search` 拉取专区成果，页面展示“共找到 61 条结果”。
- **我的成果详情**：走行内“查看”，进入 `/detailOutcome/:id`。单元格外层点击只带 query id，但页面只读 `route.params.id`，因此必须走行内按钮，不能点成果名称单元格。
- **产品详情**：父级行操作同时带路径 `:id` 和 `query.productId`；页面主信息读路径 ID，子产品表读 `query.productId`。本次验证了两者都存在且子产品表有 1 行真实数据。
- **在岗革新详情**：路径 ID 是 `resultCode`（如 `20260326102`），不是列表 `id`；页面详情接口按 `resultCode` 查询。
- **流程配置**：流程管理行内“配置”进入 `/flowconfig/:id?categoryId=…`；页面加载 `GET /api/flow/design/detail/{id}` 并渲染流程节点（开始节点、部门审核、创新管理员审批、省公司各部门会签）。只读，不点保存/发布。
- **商机详情**：行内“详情”进入 `/DetailsBusiness/:id?id=…&opportunityType=1`；同时加载详情和转化进展。
- **商机结项**：不是所有行都可结项，必须 `canProjectCompletion=true`。本次用转化编号 `KCSJ20260831001` 搜索，命中 `2094234436222386177`（FOLLOWING），从“更多 → 结项”进入；页面展示“基础信息 / 转化进展 / 结项信息 / 结项证明材料”。未点“结项”提交。
- **流程跟踪**：入口是“我的应用 → 效益维护 → 经济效益/市场效益/其他效益 → 跟踪”，依赖效益记录且 `status !== draft`。本次 API 预检当前账号 39 个应用，三个页签均为 0 条效益记录，UI 无“跟踪”按钮，因此 BLOCKED；没有用 `recordId` 猜 URL。

## 三、安全与证据

- 8 条 PASS 路由的业务写请求均为 **0**；未点击保存、发布、结项提交、取消、删除。
- 非 GET 请求只包含列表查询、详情查询、菜单/字典/埋点等只读请求；`/api/sys/analytics/page-view` 按埋点处理，不计业务写。
- 每条路由独立报告：`chain.json`、`chain.md`、`request-decisions.json`、`shots/{route}-detail.png`。
- 运行命令：

```powershell
cd D:\KEC1.8.2\qa-automation
npm run site:wp3-chain:test
$env:WP3_CHAIN_RUN_ID="wp3-chain-20261215-final4"
npm run site:wp3-chain
npm run site:matrix
```

期望：8 passed、1 skipped（FlowTrack BLOCKED）、0 failed；矩阵 `visited 104 / chainVerified 33 / blocked 2`。

## 四、产物

- 执行器：`site/lib/wp3-chain.ts`
- 配置与裁决：`scripts/site/lib/wp3-chain.mjs`
- 用例：`site/tests/wp3-chain.spec.ts`
- 单测：`scripts/tests/wp3-chain.test.mjs`（7 条）
- 运行证据：`reports/site/wp3-chain/wp3-chain-20261215-final4/`（`reports/` 不入库，可按上述命令复现）
- 覆盖矩阵：`docs/site/coverage/coverage-matrix.md|json|csv`

## 五、遗留

1. `platform.FlowTrack` 需在“我的应用”下构造或导入至少一条 `status !== draft` 的经济/市场/其他效益记录；补齐后重跑 WP3，预计可转为 PASS。
2. WP3 仍只验证 admin；viewer、审批人、部门管理员未覆盖。
3. BusinessFinish 只验证“可结项记录能进入结项页并正确回显”，未验证结项提交、材料上传和提交后的状态流转；写操作属于后续独立写测试范围。
4. 本轮新增只读白名单 `/api/businessOpportunity/queryBusinessOpportunity/${id}`；其余请求策略未放宽。