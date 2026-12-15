# HANDOFF Day5：WP4-C / WP4-D / WP4-E 全站功能测试

- 日期：2026-12-15
- 分支：`feat/site-inventory-wp4cde-from-wp4b`
- 基线：WP4-A（30 列表页）+ WP4-B（23 详情页）+ WP1 覆盖矩阵
- 被测环境：`BASE_URL=http://192.168.100.153:8861`（内网）
- 账号角色：admin（真实管理员账号，`whetherAdmin=true`）、viewer（真实普通账号，账号已脱敏为 `11***1`）
- 原则：只读验证；不点击保存/提交/审批/发布/结项/分润/收藏；不构造业务 ID；不伪造 PASS。

## 一、实际完成的功能

### WP4-C：32 个表单页只读验证

- 32 条 `pageType=form` 路由全部有结论：PASS 28、FAIL 2、BLOCKED 2、N/A 0。
- 新增/编辑表单均验证：页面打开、登录重定向、表单容器、字段渲染、Label、必填标识、输入/下拉/日期控件、下拉选项、JS 异常、业务写请求。
- 编辑页通过真实列表入口或真实业务链进入，捕获真实详情接口并比对回填值；新增页只做结构验证，不执行新增。
- 报告中区分验证深度：`structureOnly` 13 条、`editWithRealRecord` 13 条，其余为无字段/自定义表单结构验证。
- 最终运行：`wp4c-form-20261215-final`；业务写请求 0；consistency `ok=true`、mismatch 0。

### WP4-D：21 个特殊页面只读验证

- 21 页全部有结论：PASS 17、FAIL 0、BLOCKED 4、N/A 0。
- 自定义页 12 条全部 PASS：按页面各自重点检查核心区块、组件、查询接口、列表/卡片/Tab；未统一套用同一组 DOM 断言。
- 看板页 3 条全部 PASS：`DataGovernance` 7 个统计接口全部 200/code 0，10 个 Canvas 全部渲染，5 项指标文本与接口值对应；`DataBoard` 6 个配置接口全部命中，6 个 Canvas 全部渲染，9 项指标文本对应；`DataSolute` 无统计接口，只验证结构、面板与溯源入口，不宣称指标正确。
- 业务流程页 6 条：`Flowconfig`、`DetailsBusiness` PASS；`FlowTrack`、`PlanConfrimBusiness`、`ProfitShareAudit`、`BusinessFinish` 因缺少真实流程记录/入口禁用记 BLOCKED，不当产品缺陷。
- 最终运行：`wp4d-special-20261215-final`；业务写请求 0；consistency `ok=true`、mismatch 0。

### WP4-E：12 条代表路由 × admin/viewer 权限观测

- 24 组观测全部有结论：PASS 19、FAIL 0、BLOCKED 5、N/A 0。
- admin：11 PASS、0 FAIL、1 BLOCKED。
- viewer：8 PASS、0 FAIL、4 BLOCKED。
- 每组实时读取 `/api/auth/getUserInfo` 与 `/api/auth/menu`，记录菜单数量、菜单与路由映射、直接访问、登录重定向、受保护接口请求/响应。
- 未使用 admin Token 代替 viewer，未伪造 userInfo/menuList；viewer 身份已于本轮刷新并实时校验有效（菜单 8 个顶层节点）。
- 发现 4 组“菜单无对应节点但直接访问成功、受保护接口 200/code 0”的疑似守卫缺口：viewer 的 `MenuManage`、`MyManage`，以及 admin/viewer 的 `DataGovernance`；因缺少角色预期矩阵，仅标记疑似并保留 BLOCKED，未冒充权限缺陷。
- 最终运行：`wp4e-role-20261215-viewer-final`；业务写请求 0；consistency `ok=true`、mismatch 0。

## 二、修改文件清单

### WP4-C（commit `5c14100`）

- `config/site/wp4c-form-pages.json`
- `scripts/site/lib/wp4c-form.mjs`
- `scripts/tests/wp4c-form.test.mjs`
- `scripts/site/update-wp4c-coverage.mjs`
- `scripts/site/verify-wp4c-consistency.mjs`
- `site/lib/wp4c-form.ts`
- `site/tests/wp4c-form.spec.ts`
- `scripts/site/coverage-matrix.mjs`（新增 wp4c/d/e 保留逻辑、CSV 列、MD 章节）
- `package.json`（`site:wp4c-form`、`site:wp4c-form:test`、`site:wp4c-verify`、`site:wp4c-coverage`）

### WP4-D（commit `e020cd3`，`f99e267` 修正标注）

- `config/site/wp4d-special-pages.json`
- `config/site/request-policy.override.json`（仅新增 `POST /api/datadashboard/outcome/category-proportion`，单接口授权）
- `scripts/site/lib/wp4d-special.mjs`
- `scripts/tests/wp4d-special.test.mjs`
- `scripts/site/update-wp4d-coverage.mjs`
- `scripts/site/verify-wp4d-consistency.mjs`
- `site/lib/wp4d-special.ts`
- `site/tests/wp4d-special.spec.ts`
- `package.json`（`site:wp4d-special`、`site:wp4d-special:test`、`site:wp4d-verify`、`site:wp4d-coverage`）

### WP4-E（commit `352b632`）

- `config/site/wp4e-role-pages.json`
- `scripts/site/lib/wp4e-role.mjs`
- `scripts/tests/wp4e-role.test.mjs`
- `scripts/site/update-wp4e-coverage.mjs`
- `scripts/site/verify-wp4e-consistency.mjs`
- `site/lib/wp4e-role.ts`
- `site/tests/wp4e-role.spec.ts`
- `package.json`（`site:wp4e-role`、`site:wp4e-role:test`、`site:wp4e-verify`、`site:wp4e-coverage`）

### 三阶段共同修改

- `docs/site/coverage/coverage-matrix.json`
- `docs/site/coverage/coverage-matrix.csv`
- `docs/site/coverage/coverage-matrix.md`
- `docs/site/coverage/coverage-summary.md`
- `package.json`（WP4-A/B 原有命令未改动）

未修改：`site/lib/dynamic-chain-kit.ts`、`site/lib/session.ts`、`site/lib/wp4b-detail.ts`、`scripts/site/lib/wp4b-detail.mjs`、`scripts/site/lib/policy-guard.mjs`、`scripts/site/lib/request-policy.mjs`、WP4-A/B 配置与用例。

## 三、实际执行数量与结论

| 模块 | 目标对象 | 有结论 | PASS | FAIL | BLOCKED | N/A | 业务写请求 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| WP4-C 表单页 | 32 | 32 | 28 | 2 | 2 | 0 | 0 |
| WP4-D 特殊页 | 21 | 21 | 17 | 0 | 4 | 0 | 0 |
| WP4-E admin | 12 | 12 | 11 | 0 | 1 | 0 | 0 |
| WP4-E viewer | 12 | 12 | 8 | 0 | 4 | 0 | 0 |
| 合计 | 77 | 77 | 64 | 2 | 11 | 0 | 0 |

WP4-D 分类：自定义 12/12 PASS；看板 3/3 PASS；业务流程 2 PASS + 4 BLOCKED。

## 四、FAIL 明细（均为 WP4-C）

1. `platform.EditInfoManage` — `page-js-error`
   - 真实前端异常：`Cannot resolve a DOM node from Slate node: {"text":"21"}`。
   - 字段渲染 12 项、详情接口 200/code 0、回填 1/1 均通过，异常来自 Slate 编辑器运行时；属真实页面缺陷，未降级为 PASS。
2. `platform.OutcomeSetting` — `page-content-missing`
   - 页面仅渲染 `<template>ddddd</template>`，正文 94 字，缺少核心内容“成果属性”，低于 300 字阈值。
   - 源码确认为占位内容，属真实页面缺陷。

WP4-D、WP4-E 无 FAIL。

## 五、BLOCKED 明细

### WP4-C

1. `platform.AddOutcome` — `role-restricted`
   - admin 打开 `/addOutcome` 后被重定向到 `/main`，页面提示“当前角色不支持此功能”。
   - 源码 `canAddOutcome()` 要求 `hasPermission(addOutcome) && !whetherAdmin`，按设计不对管理员开放；非产品缺陷。
2. `platform.PatentEdit` — `no-editable-record`
   - 扫描 60 行（10 行/页），“编辑”入口全部禁用或不存在，没有真实可编辑专利记录；未构造 ID。

### WP4-D

1. `platform.FlowTrack` — `no-flow-record`
   - 我的应用 → 效益维护（第 1 条成果）成功进入，但效益维护数据 0 行，没有“流程跟踪”入口；该成果无效益记录/流程实例。
2. `platform.PlanConfrimBusiness` — `no-flow-record`
   - 调度中心待办/已办前两页未找到类型包含“分润计划”的工单；不构造参数、不伪造流程。
3. `platform.ProfitShareAudit` — `no-flow-record`
   - 调度中心待办/已办前两页未找到类型包含“分润审核”的工单；无真实流程记录。
4. `platform.BusinessFinish` — `no-eligible-record`
   - 商机管理扫描 10 行，“更多 → 结项”入口均被禁用；当前商机状态不满足结项条件。

### WP4-E

1. viewer 4 组 `menu-unmapped`
   - `platform.RoleManage`：菜单无 `RoleManage` 节点，直接访问重定向 `/login`，受保护接口 HTTP 200/code 403；表现为拒绝访问，但因菜单不可映射记 BLOCKED。
   - `platform.MenuManage`：菜单无 `MenuManage` 节点，直接访问成功（正文 514 字），`/api/sys/menu/tree` 返回 HTTP 200/code 0；疑似菜单-路由守卫不一致。
   - `platform.MyManage`：菜单无 `MyManage` 节点，直接访问成功（正文 191 字），`/api/outcome/manage/page` 返回 HTTP 200/code 0；疑似菜单-路由守卫不一致。
   - `web.DataGovernance` viewer：菜单无 `DataGovernance` 节点，直接访问成功且核心统计接口 200/code 0。
2. `web.DataGovernance` admin — `menu-unmapped`
   - 真实菜单树 9 个顶层节点，没有 `DataGovernance` / “数据治理”节点（只有 `DataBoard` / “数据看板”）。
   - 直接访问 `/dataGovernance` 成功，核心统计接口 `POST /api/sys/data-governance/dashboard/core` 200/code 0；因缺少角色权限预期矩阵，保留观测并记 BLOCKED，未认定为权限缺陷。
3. 疑似菜单-路由守卫缺口汇总（保留观测，未冒充权限缺陷）
   - `platform.MenuManage` / viewer
   - `platform.MyManage` / viewer
   - `web.DataGovernance` / admin
   - `web.DataGovernance` / viewer

## 六、实际业务写请求统计

| 运行 | 业务写请求 |
| --- | ---: |
| `wp4c-form-20261215-final` | 0 |
| `wp4d-special-20261215-final` | 0 |
| `wp4e-role-20261215-viewer-final` | 0 |

- 请求守卫继续启用：Service Worker 禁用、WebSocket 拦截、HTTP 白名单、未登记写接口默认拦截。
- POST 查询接口按路径语义区分，统计/分页/查询类 POST 不计为业务写。
- 唯一新增授权：`POST /api/datadashboard/outcome/category-proportion`，后端 `OutcomeSearchableTagController.getCategoryProportion` 为只读统计查询；单接口授权，非批量开放 POST。

## 七、测试环境与账号

- `BASE_URL`：`http://192.168.100.153:8861`
- admin：真实管理员账号（账号脱敏，`whetherAdmin=true`，菜单 9 个顶层节点）
- viewer：真实普通账号 `11***1`（`whetherAdmin=false`，菜单 8 个顶层节点）；本轮已刷新 Token 并实时校验有效
- 身份文件：`config/site/identity.admin.json`、`config/site/identity.viewer.json`
- Token 来源：`.env` 的 `TOKEN`、`VIEWER_TOKEN`；报告中未写入 Token、Authorization、手机号、邮箱

## 八、报告存放位置（本地，`reports/` 被 .gitignore 忽略）

- WP4-C：`reports/site/wp4c-form/wp4c-form-20261215-final/`
  - `summary.json`、`summary.md`、`consistency.json`、`<routeKey>/{chain.json,chain.md,request-decisions.json,shots/*.png}`
  - Playwright JSON：`reports/site/wp4c-form-20261215-final/playwright.json`
- WP4-D：`reports/site/wp4d-special/wp4d-special-20261215-final/`
  - 同上结构；Playwright JSON：`reports/site/wp4d-special-20261215-final/playwright.json`
- WP4-E：`reports/site/wp4e-role/wp4e-role-20261215-viewer-final/`
  - `<routeKey>.<role>/{chain.json,chain.md,request-decisions.json,shots/*.png}`
  - Playwright JSON：`reports/site/wp4e-role-20261215-viewer-final/playwright.json`

## 九、覆盖矩阵更新

- `docs/site/coverage/coverage-matrix.json`：增量写入 `wp4c` / `wp4d` / `wp4e` 字段与 `inputs/totals`，106 个页面未增减。
- `docs/site/coverage/coverage-matrix.csv`：79 列、106 行、坏行 0。
- `docs/site/coverage/coverage-matrix.md`：保留原有章节，新增/填充“十二 WP4-C”“十三 WP4-D”“十四 WP4-E”“十五 复现”。
- 保留核对：WP4-A 30 条、WP4-B 23 条、WP4-C 32 条、WP4-D 21 条、WP4-E 12 条；每次回填脚本均校验原有数量未变化。
- WP4-C/D/E 的 PASS、FAIL、BLOCKED 原样保留，未把 BLOCKED 改成 PASS。

## 十、代码与一致性验证

- `npm run site:typecheck`：通过。
- 单元测试：84/84 通过（WP4-A 24、WP4-B 11、WP4-C 19、WP4-D 16、WP4-E 14）。
- Playwright 用例收集：WP4-C 32、WP4-D 21、WP4-E 24，共 77 条，全部可正常收集。
- 一致性校验：
  - WP4-C：PASS 28 / FAIL 2 / BLOCKED 2 ↔ passed 28 / failed 2 / skipped 2，mismatch 0。
  - WP4-D：PASS 17 / BLOCKED 4 ↔ passed 17 / skipped 4，mismatch 0。
  - WP4-E：PASS 19 / BLOCKED 5 ↔ passed 19 / skipped 5，mismatch 0。
- FAIL 用例在 Playwright 中同步失败，未通过修改判定规则“洗绿”。

## 十一、未解决的问题

1. **缺少角色权限预期矩阵**：本轮只能观测“菜单 vs 直接访问”是否一致，不能判定 viewer 是否“应该”拥有某权限。`MenuManage`、`MyManage`、`DataGovernance` 的疑似守卫缺口需产品或权限定义确认后再定性。
2. **viewer 菜单不可映射的 4 组**：`RoleManage`（登录重定向 + 403）、`MenuManage`、`MyManage`、`DataGovernance` 均记 BLOCKED；其中后三者直访成功且受保护接口 200/code 0，建议优先核查路由守卫是否按菜单/权限拦截。
3. **WP4-C 两个真实缺陷**：`EditInfoManage` Slate JS 异常、`OutcomeSetting` 占位页 `ddddd`，建议转产品/前端修复。
4. **真实数据缺口**：专利无可编辑记录；分润计划/分润审核无调度任务；商机结项入口全部禁用；效益维护无数据导致流程跟踪不可达。均为环境数据问题，不是产品缺陷。
5. **`platform.UserInfo` 为别名页**：实际重定向到 `/basicSetting`，按别名页记录 PASS，未声称存在独立个人中心页面。
6. **`platform.ProfitMaintenance` 为结构验证**：无查询接口、0 数据行，只验证 Tab、表格容器与“添加”按钮，矩阵 `depth` 已标注“结构与核心组件验证（无查询接口）”。
7. **`web.DataSolute` 无指标接口**：只验证左/中/右面板与“开始流程数据溯源”入口，未宣称业务指标正确。
8. **预存在的未提交改动**：`playwright.config.ts`、`src/fixtures/api.ts` 仅有注释改动（day4 已记录），全程未触碰、未提交。

## 十二、Git 提交与远程推送

- 分支：`feat/site-inventory-wp4cde-from-wp4b`
- 提交：
  - `5c14100` `test(site): WP4-C 32 个表单页只读验证`
  - `e020cd3` `test(site): WP4-D 21 个特殊页面只读验证`
  - `352b632` `test(site): WP4-E 12 路由 × admin/viewer 权限观测`
  - `f99e267` `test(site): 修正 WP4-D 无接口页验证深度标注`
  - `a30778d` `docs(site): WP4-C/D/E 交接文档`
  - `91b0edb` `test(site): WP4-E 刷新 viewer 身份并重跑权限观测`
  - 本次交接文档更新提交（见 `git log` 最新一条）
- 远程：已推送 `origin/feat/site-inventory-wp4cde-from-wp4b`，并设置 upstream；未合并主分支。
- 仓库：`https://github.com/haoxiaxu/qa.git`

## 十三、复现命令

```powershell
# WP4-C
$env:SITE_RUN_ID="wp4c-form-20261215-final"
$env:WP4C_FORM_RUN_ID="wp4c-form-20261215-final"
npm run site:wp4c-form:test
npm run site:wp4c-form
npm run site:wp4c-verify
npm run site:wp4c-coverage
npm run site:matrix

# WP4-D
$env:SITE_RUN_ID="wp4d-special-20261215-final"
$env:WP4D_SPECIAL_RUN_ID="wp4d-special-20261215-final"
npm run site:wp4d-special:test
npm run site:wp4d-special
npm run site:wp4d-verify
npm run site:wp4d-coverage
npm run site:matrix

# WP4-E
$env:SITE_RUN_ID="wp4e-role-20261215-viewer-final"
$env:WP4E_ROLE_RUN_ID="wp4e-role-20261215-viewer-final"
npm run site:wp4e-role:test
npm run site:wp4e-role
npm run site:wp4e-verify
npm run site:wp4e-coverage
npm run site:matrix

# 通用
npm run site:typecheck
```