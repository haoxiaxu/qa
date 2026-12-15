# HANDOFF · Day 5 / WP4-A 全站列表页功能测试

- 分支：`feat/site-inventory`
- 执行时间：2026-12-15
- 运行：`wp4a-list-20261215-final`
- 范围：`config/site/pages.json` 中 30 条真实列表页
- 结论：**30 条均有独立执行结论；29 PASS、1 FAIL、0 BLOCKED、0 NOT_APPLICABLE；业务写请求 0。**
- 失败：`platform.MessageManage` 重置被后端“请勿重复提交”拦截（HTTP 200 / code 10013），查询条件已清空但列表仍停留在 5 条查询结果；保留 FAIL，不修改测试代码强制 PASS。
- 非列表：`platform.ProjectInputs` 源码是“项目投入”详情页，必须带 row 参数，已移出列表页配置并转入 WP4-B。
- 稳定性说明：`platform.InformationManage` 在最终全量首轮出现一次首屏空壳（URL 正确、body 为空、主查询未发出），执行器已增加“等待正文出现 + 无响应时重进一次”的兜底；同一 run 内重跑该页 PASS，最终结果采用重跑后的证据。

## 一、执行口径

每个列表页独立执行以下步骤，单页失败不中断其他页面：

1. 用真实 `/api/auth/menu` 初始化菜单，确认页面入口与权限有效。
2. 打开列表页，等待主查询接口，检查 HTTP 与业务码。
3. 检查 `.el-table` 表头与真实数据行，表头必须包含配置字段。
4. 从第一条真实记录提取查询值，填入查询框并点击“查询”。
5. 检查查询请求参数、HTTP/业务码、结果数量，并逐条校验结果字段包含查询值。
6. 点击“重置”，检查查询框清空、主查询恢复基线列表。
7. 总数大于一页时点击下一页，检查请求页码、第二页数据量和首行变化。
8. 检查只读行操作（查看/详情），只允许跳转或打开弹窗，不提交写操作。
9. 保存 `chain.json`、`chain.md`、`request-decisions.json`、列表/查询/重置/翻页/行操作截图。

状态语义：

| 状态 | 含义 |
| --- | --- |
| PASS | 页面打开、主查询成功、表格有数据，且已配置的查询/重置/分页/行操作真实执行并通过 |
| FAIL | 页面打不开、接口失败、查询结果不匹配、重置/分页/行操作执行后不符合预期，或出现业务写请求 |
| BLOCKED | 没有真实数据、没有权限、策略拦截，无法证明通过 |
| NOT_APPLICABLE | 页面本身没有该能力（无查询区、无第二页、非列表页） |

## 二、30 条列表页结论

| 页面 | routeId | 结论 | 主查询 | HTTP/业务码 | 查询值 | 结果数 | 分页 | 行操作 |
| --- | --- | --- | --- | --- | --- | ---: | --- | --- |
| 调度中心 | `web.DispatchingCenter` | PASS | POST /api/approval/todo | 200/0 | 【驳回】关于测试提交校验的成果下架申请 | 1 | N/A | PASS |
| 公告管理 | `web.InfoManage` | PASS | POST /api/sys/systemnotice/page | 200/0 | 测试公告525 | 1 | PASS | N/A |
| 角色管理 | `platform.RoleManage` | PASS | GET /api/sys/role/page | 200/0 | - | - | PASS | N/A |
| 用户管理 | `platform.UserManage` | PASS | POST /api/sys/user/page | 200/0 | Jmeter编辑用户202612101623 | 1 | PASS | N/A |
| 组织管理 | `platform.OrgManage` | PASS | GET /api/sys/dept/tree | 200/0 | - | - | N/A | N/A |
| 标签管理 | `platform.TagManage` | PASS | GET /api/sys/tag/tree | 200/0 | - | - | N/A | N/A |
| 流程管理 | `platform.LineManage` | PASS | POST /api/flow/design/page | 200/0 | 测试111-分公司成果入库 | 1 | PASS | N/A |
| 信息帮助 | `platform.MessageManage` | **FAIL** | POST /api/sys/infohelp/page | 200/0 | 文档 | 5 | BLOCKED | N/A |
| 系统公告 | `platform.TabletManage` | PASS | POST /api/sys/systemnotice/page | 200/0 | 测试公告525 | 1 | PASS | N/A |
| 资讯管理 | `platform.InformationManage` | PASS | POST /api/news/queryNewsPage | 200/0 | Jmeter自动化编辑资讯20261210143037 | 1 | PASS | N/A |
| 我的成果 | `platform.MyOutcome` | PASS | POST /api/outcome/page | 200/0 | 【xin】创建成果248 | 1 | PASS | PASS |
| 我的应用 | `platform.MyApplication` | PASS | POST /api/sys/application/page | 200/0 | 【0731新成果】绿色转型新机遇：政企携手共促碳达峰 | 1 | PASS | N/A |
| 我的管理 | `platform.MyManage` | PASS | POST /api/outcome/manage/page | 200/0 | 【xin】创建成果248 | 1 | PASS | PASS |
| 专利管理 | `platform.PatentManage` | PASS | POST /api/sys/outcomemanage/patent/page | 200/0 | 新建专利18387 | 1 | PASS | PASS |
| 论文管理 | `platform.PaperManage` | PASS | POST /api/sys/outcomemanage/thesis/page | 200/0 | xin新建论文名称10602 | 1 | PASS | PASS |
| 标准管理 | `platform.StandardManage` | PASS | POST /api/sys/outcomemanage/standard/page | 200/0 | xin新建标准51442 | 1 | PASS | PASS |
| 软著管理 | `platform.CopyrightManage` | PASS | POST /api/sys/outcomemanage/softwareright/page | 200/0 | 软件名称962 | 1 | PASS | PASS |
| 奖项管理 | `platform.AwardManage` | PASS | POST /api/sys/outcomemanage/award/page | 200/0 | 云 | 3 | PASS | PASS |
| 三首管理 | `platform.ThreeTopManage` | PASS | POST /api/sys/outcomemanage/threefirst/page | 200/0 | ga-验证三首审批和待办名称及驳回 | 1 | PASS | PASS |
| 成果转化清单管理 | `platform.ListManage` | PASS | POST /api/sys/outcomemanage/achivementconversion/page | 200/0 | 121 | 6 | PASS | PASS |
| 研发项目管理 | `platform.ResearchManage` | PASS | POST /api/sys/outcomemanage/project/page | 200/0 | 导入-重点级项目1 | 1 | PASS | PASS |
| 产品管理 | `platform.ProductManage` | PASS | POST /api/sys/product/productInfoPage | 200/0 | 5G新通话-DC基础功能 | 1 | PASS | PASS |
| 在岗革新管理 | `platform.RevolutionManage` | PASS | POST /api/sys/innovation/onTheJobInnovationPage | 200/0 | 优化电子商务产品升级机制 | 1 | PASS | PASS |
| 问题反馈 | `platform.QuestionFeedback` | PASS | POST /api/sys/market/questionFeedback/page | 200/0 | zqq测试1 | 1 | PASS | PASS |
| 任务中心 | `platform.TaskCenter` | PASS | POST /api/tasks/list | 200/0 | Jmeter新建资讯184资讯邮件推送 | 1 | PASS | N/A |
| 菜单管理 | `platform.MenuManage` | PASS | GET /api//sys/menu/tree | 200/0 | - | - | N/A | N/A |
| 我的评价 | `platform.MyComment` | PASS | POST /api/sys/personal/evaluation/page | 200/0 | - | - | PASS | N/A |
| 我的提问 | `platform.MyQuestion` | PASS | POST /api/sys/personal/question/pageOwn | 200/0 | 111 | 2 | PASS | PASS |
| 活动列表 | `platform.ActivityList` | PASS | POST /api/activity/queryActivityPage | 200/0 | xin创建活动210 | 1 | PASS | PASS |
| 分公司自主成果 | `platform.AutoOutcome` | PASS | POST /api/branchOutcomeApply/page | 200/0 | ZZCG-2026-11-18-001 | 1 | PASS | PASS |

## 三、FAIL 详情：信息帮助重置

- 页面：`platform.MessageManage` `/messageManage`
- 主查询：`POST /api/sys/infohelp/page`，初始 HTTP 200 / code 0，10 条，total 42。
- 查询：`docTitle=文档`，请求 `{pageSize:10,pageNumber:1,docTitle:"文档",docType:null,isPublic:0}`，HTTP 200 / code 0，5 条，全部匹配。
- 重置：查询框已清空，但主查询返回 HTTP 200 / **code 10013（请勿重复提交）**；页面 toast 显示“请勿重复提交”，列表仍停留在 5 条，total 仍为 5。
- 分页：因重置未恢复基线列表，记 BLOCKED，不把级联失败算成独立分页缺陷。
- 截图：`reports/site/wp4a-list/wp4a-list-20261215-final/messageManage/shots/messageManage-reset.png`。

这是产品侧真实功能缺陷：重置请求与初始查询请求体相同，被防重复提交守卫拦截，重置没有真正刷新列表。需要产品或后端确认防重复提交是否应排除只读分页查询。

## 四、架构与安全

- 复用 `dynamic-chain-kit`：菜单初始化、API 等待、表格等待、截图、写请求统计。
- 纯判定层 `scripts/site/lib/wp4a-list.mjs`：`classifyListPage` 按 FAIL > BLOCKED > PASS 汇总；全部能力 N/A 才是整页 N/A；结构巡检不能直接产生 PASS。
- 页面配置 `config/site/wp4a-list-pages.json`：30 条独立配置，包含 routeId、URL、主查询、查询字段、表格字段、分页、只读行操作、角色。
- 执行器 `site/lib/wp4a-list.ts`：每页独立 `BrowserContext`，单页异常不影响其他页。
- 请求守卫：沿用 `config/site/request-policy.json`，未新增或扩大白名单；业务写请求统计复用 `isWp3BusinessWritePath`，埋点单独排除。
- 安全结果：30 页业务写请求均为 0；行操作只点击“查看/详情”，只允许跳转或弹窗。
- 未开发新 POM、未重写 basic-chain、未新建 Agent 或通用流程引擎。

## 五、产出

| 文件 | 用途 |
| --- | --- |
| `config/site/wp4a-list-pages.json` | 30 条列表页测试配置 |
| `scripts/site/lib/wp4a-list.mjs` | 纯判定、查询值提取、结果匹配、Markdown 渲染 |
| `site/lib/wp4a-list.ts` | 浏览器执行器 |
| `site/tests/wp4a-list.spec.ts` | 30 条独立用例与汇总 |
| `scripts/tests/wp4a-list.test.mjs` | 24 条纯判定单测 |
| `scripts/site/update-wp4a-coverage.mjs` | 将逐页结论回填覆盖矩阵 |
| `docs/site/coverage/coverage-matrix.json/md/csv` | 增加 `coverage.wp4a*` 与 30 条汇总 |

运行证据：

```
reports/site/wp4a-list/wp4a-list-20261215-final/
  summary.json
  summary.md
  <key>/chain.json
  <key>/chain.md
  <key>/request-decisions.json
  <key>/shots/<key>-list.png
  <key>/shots/<key>-query.png
  <key>/shots/<key>-reset.png
  <key>/shots/<key>-page2.png
  <key>/shots/<key>-row-action.png
```

## 六、复现

```powershell
cd D:\KEC1.8.2\qa-automation
npm run site:wp4a-list:test
npm run site:typecheck
$env:WP4A_RUN_ID="wp4a-list-20261215-final"
npm run site:wp4a-list
$env:WP4A_RUN_ID="wp4a-list-20261215-final"
npm run site:wp4a-coverage
npm run site:matrix
```

- 期望：29 passed / 1 failed（MessageManage 重置）/ 0 skipped。
- 汇总：`reports/site/wp4a-list/wp4a-list-20261215-final/summary.json`，aggregate 为 FAIL，`failedPages=["platform.MessageManage"]`。
- 覆盖矩阵：`inputs.wp4a` 与 `totals.wp4a` 记录 30/29/1/0/0。

## 七、已知限制

1. 只验证 admin；viewer、审批人、部门管理员未覆盖。
2. 查询只用一个真实值验证包含匹配，未穷举全部查询字段组合。
3. 行操作只验证“查看/详情”能跳转或打开弹窗，不验证详情页内容（WP4-B 再做）。
4. 分页只验证第二页，不验证尾页、跳页和每页条数切换。
5. 没有测试新增、编辑、删除、撤回、审批等写操作，符合本轮只读约束。
6. `platform.ProjectInputs` 已转 WP4-B 详情页范围；WP4-B 运行显示当前 3 个成果的研发项目信息均为空，记 BLOCKED/no-project-data。

## 八、提交与远程状态

- 代码提交：`53c2fdb`（`fix(site): harden WP4-A list verdicts and evidence`）。
- 文档修订：本 HANDOFF 修正为 30 条口径，随本次 docs 提交进入同一分支。
- 远程：`origin/feat/site-inventory`；已 push。WP4-A 代码提交 `53c2fdb` 与本次 HANDOFF 修正均在远程分支。
- 推送方式：本机 Git 直连 GitHub 会超时，使用本地代理 `127.0.0.1:7897` 完成 push。
- 说明：工作区中 `playwright.config.ts`、`src/fixtures/api.ts` 有来源不明的既有未提交改动，未纳入 WP4-A/WP4-B 提交。