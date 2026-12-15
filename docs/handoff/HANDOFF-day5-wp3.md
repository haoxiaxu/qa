# HANDOFF · 全站测试 Day 5 / WP3 剩余动态路由

- 分支：`feat/site-inventory`
- 基线提交：`86da0f3 feat(site): 批量接入基础资料模块业务链（Day5 WP2）`
- 执行时间：2026-12-15
- 当前状态：WP3 代码、用例、单测、真实运行证据、覆盖矩阵回填与报告已完成，待提交并推送远程。
- 结论：**9 条剩余动态路由均从真实父级入口进入；8 条 PASS，`platform.FlowTrack` 因无效益记录 BLOCKED，0 条 FAIL。覆盖矩阵更新为实际访问 104/106、只读业务链 33/106、仍 BLOCKED 2 条。**

## 一、WP3 基线数字

```
运行：wp3-chain-20261215-final4
8 passed / 1 skipped(BLOCKED) / 0 failed，约 58 s
业务写请求：0

web.achievementFairDetail  PASS  2058799281393848321
web.SpecialAreaDetail      PASS  1983066512110284801
platform.DetailOutcome     PASS  2130216676584337410
platform.ProductDetail     PASS  2112505534810472449
platform.revolutionDetail  PASS  20260326102
platform.Flowconfig        PASS  2122156559259521026
platform.DetailsBusiness   PASS  2130864448052408321
platform.BusinessFinish    PASS  2094234436222386177
platform.FlowTrack         BLOCKED no-benefit-record

矩阵：pages 106 / dynamic 26 / visited 104 / chainVerified 33 / blocked 2 / unclassified 0
业务链：Activity 2 + Patent 3 + WP2 20 + WP3 8 = 33
```

## 二、WP3 产出

| 文件 | 用途 |
| --- | --- |
| `site/lib/wp3-chain.ts` | 9 条动态路由执行器：真实入口、行/卡片/搜索/效益维护四种入口编排、URL 与接口 ID 校验、关键值回显、写保护、截图 |
| `scripts/site/lib/wp3-chain.mjs` | 路由配置、统一裁决、汇总、Markdown 渲染 |
| `site/tests/wp3-chain.spec.ts` | 每条路由独立 Playwright 用例；BLOCKED 只跳过该路由；afterAll 汇总 |
| `scripts/tests/wp3-chain.test.mjs` | 7 条单测：路由唯一性、PASS/FAIL/BLOCKED、ID/接口/关键值、产品子表、汇总 |
| `docs/site/coverage/wp3-dynamic-chain-summary.md` | WP3 总表、参数与前置条件、阻塞、安全、复现 |
| `docs/site/coverage/coverage-matrix.md|json|csv` | 回填 WP3 证据：8 条 chain-verified，FlowTrack BLOCKED |
| `config/site/request-policy.json` | 新增只读白名单 `GET /api/businessOpportunity/queryBusinessOpportunity/${id}` |

运行证据（`reports/` 被 `.gitignore` 忽略，可按命令复现）：

```
reports/site/wp3-chain/wp3-chain-20261215-final4/<route>/
  chain.json / chain.md / request-decisions.json / shots/<route>-detail.png
```

## 三、关键实现决定

1. **不拼 URL**：9 条路由全部从父级列表/卡片/搜索行操作进入；FlowTrack 没有数据就不进入，不用 `recordId` 拼 URL。
2. **ID 双向校验**：URL 动态段 ID 必须等于详情接口 URL 中的 ID（专区详情无详情接口 ID，校验路径 ID 与 areaName/areaType 两个 query）。
3. **关键值回显**：每条详情路由从接口取一个业务名称（`baseInfo.outcomeName`、`productName`、`resultName`、`flowName`、`opportunityName` 等），要求在页面文本或表单控件值中出现，避免“只看到 label、没有数据”被误判 PASS。
4. **BusinessFinish 的前置条件**：必须搜索到 `canProjectCompletion=true` 的商机，走“更多 → 结项”；本轮使用 `KCSJ20260831001`（2094234436222386177）。
5. **FlowTrack 的前置条件**：从“我的应用 → 效益维护 → 跟踪”进入，要求效益记录 `status !== draft`。当前账号 39 个应用三个页签均 0 条，故 BLOCKED。
6. **只读边界**：`analytics/page-view` 是埋点，不算业务写；其余非 GET、且不在只读列表内的请求一律计业务写。本轮 0 条。

## 四、产品问题与数据缺口

| 页面 | 类型 | 事实 | 处理 |
| --- | --- | --- | --- |
| `platform.FlowTrack` | BLOCKED | 当前账号 39 个应用在“经济效益/市场效益/其他效益”均无效益记录，UI 无“跟踪”按钮 | 构造/导入一条非 draft 效益记录后重跑；不要猜 recordId |
| `platform.ProductDetail` | 已规避的入口风险 | 页面主信息读路径 `:id`，子产品表读 `query.productId`；父级已同时传两个参数 | WP3 已校验 `productId` query 存在且子产品表有真实行，后续改动需保留该参数 |
| `platform.DetailOutcome` | 已规避的入口风险 | 成果名称单元格只带 query id，页面只读 `route.params.id` | WP3 只走行内“查看”；不要点名称单元格进入 |

本轮未发现新的页面功能缺陷。WP2 已确认的 `platform.StandardDetail`“标准号”label 文案问题仍保留。

## 五、已知限制

1. 只验证 admin；viewer、审批人、部门管理员未覆盖。
2. BusinessFinish 只验证进入与回显，未验证结项提交、附件上传、提交后状态流转。
3. Flowconfig 只验证设计器加载和节点渲染，未验证保存/发布。
4. 关键值回显只取一个名称字段，不是全字段逐项比对；WP4 再按页面类型扩展字段与交互测试。
5. WP3 新增的只读接口仅 `queryBusinessOpportunity/${id}`；没有放宽其他请求策略。

## 六、复现与校验

```powershell
cd D:\KEC1.8.2\qa-automation
npm run site:wp3-chain:test
npm run site:typecheck
$env:WP3_CHAIN_RUN_ID="wp3-chain-20261215-final4"
npm run site:wp3-chain
npm run site:matrix
```

- 期望：WP3 8 passed / 1 skipped(BLOCKED) / 0 failed。
- 矩阵期望：`pages 106 / dynamic 26 / visited 104 / chainVerified 33 / blocked 2 / unclassified 0`，exit 0。
- 单测 7 条全过。

## 七、下一步（WP4）

WP4 进入全站静态页面功能测试，按页面类型分别执行：

- 列表：查询、重置、分页、展示、行操作；
- 详情：加载、核心字段、附件与关联信息；
- 表单：加载、字段存在、必填、下拉/日期、编辑回填；
- 看板：图表、指标、筛选；
- 自定义/流程：关键操作、业务状态、权限与异常。

不要用统一表格判定标准套所有页面。WP3 的 8 条详情链可作为详情页基线；FlowTrack 与 AwardEdit 继续保留 BLOCKED，不猜 ID、不放宽策略。