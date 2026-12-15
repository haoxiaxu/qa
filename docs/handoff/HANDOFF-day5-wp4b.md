# HANDOFF · Day 5 / WP4-B 详情页只读功能测试

- 分支：`feat/site-inventory`
- 执行时间：2026-12-15
- 运行：`wp4b-detail-20261215-final`
- 范围：23 个详情页（10 个优先补齐业务链 + 13 个继承 WP2/WP3 业务链）
- 结论：**23 条均有独立执行结论；21 PASS、0 FAIL、2 BLOCKED、0 NOT_APPLICABLE；业务写请求 0。**
- 非范围：`FlowTrack`、`Flowconfig`、`BusinessFinish`、`DetailsBusiness` 在覆盖矩阵中归为 business，不在 23 个详情页内。

## 一、执行口径

每个详情页独立执行，单页失败不中断其他页面：

1. 优先页从真实父级列表/卡片入口进入；已有 WP2/WP3 业务链的页面直接打开链内 `navigation.finalUrl`，入口证据引用原链。
2. 核对最终 URL、query 参数、详情接口请求和响应。
3. 用 URL/query 中的真实 ID 与接口入参、响应主键、页面标题逐项核对。
4. 按配置逐字段比对接口值与页面显示值（先剥离 HTML 标签、压缩空白）。
5. 核对附件名称、数量、文件 ID/下载地址；跨域下载地址只校验存在性，不点击，避免浏览器把下载当导航。
6. 核对 Tab、详情分组、表格行；核对返回行为。
7. 全程只读：不保存、不提交审批、不删除、不撤回、不扩大请求白名单。
8. 保存 `chain.json`、`chain.md`、`request-decisions.json`、截图。

状态语义：

| 状态 | 含义 |
| --- | --- |
| PASS | 真实入口可用，详情接口成功，ID 一致，已配置字段全部一致，附件/Tab/返回符合预期 |
| FAIL | 接口异常、参数/ID 错误、字段缺失或不一致、附件/Tab/返回异常，或出现业务写请求 |
| BLOCKED | 没有可用真实数据、没有权限、缺少必要参数，无法证明通过 |
| NOT_APPLICABLE | 页面本身不具备该能力（如无附件、无 Tab、无父级历史） |

## 二、逐页结论

| 页面 | routeId | 入口 | 父级/原链 | 字段一致 | 附件 | Tab | 结论 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 通知公告详情（门户） | `web.NoticeDetailWeb` | 行“查看” | `/infoManage?type=2` | 3/3 | 1/1 | 0 | PASS |
| 活动详情 | `web.activityDetail` | 行“查看” | `/activityList` | 2/2 | 0/0 | 0 | PASS |
| 资讯专区详情 | `web.NewsSectionDetail` | 卡片 | `/newsSection` | 3/3 | 1/1 | 0 | PASS |
| 资讯详情（后台） | `platform.DetailInfoManage` | 行标题 | `/informationManage` | 3/3 | 1/1 | 2 | PASS |
| 效益总览 | `platform.BenefitOverview` | 行“更多→效益详情” | `/businessManage` | 0/0 | 0/0 | 3 | PASS |
| 问题反馈详情 | `platform.QuestionView` | 行“查看” | `/questionFeedback` | 2/2 | 0/0 | 0 | PASS |
| 通知详情（后台） | `platform.NoticeDetail` | 无真实入口，直开 | `/messageManage` 取真实 id | 2/2 | 1/1 | 0 | **BLOCKED** |
| 帮助详情 | `platform.HelpDetail` | 行标题 | `/messageManage` | 3/3 | 1/1 | 0 | PASS |
| 自动成果详情 | `platform.AutoOutcomeDetail` | 行“详情” | `/autoOutcome` | 6/6 | 1/1 | 0 | PASS |
| 项目投入 | `platform.ProjectInputs` | 成果详情→研发项目信息→项目投入 | `/myoutcome` | 0/0 | 0/0 | 0 | **BLOCKED** |
| 成果集市详情 | `web.achievementFairDetail` | 继承 WP3 | `/achievementFair` | 2/2 | 4/4 | 0 | PASS |
| 专区详情 | `web.SpecialAreaDetail` | 继承 WP3 | `/SpecialArea` | 1/1 | 0/0 | 0 | PASS |
| 成果详情（我的成果） | `platform.DetailOutcome` | 继承 WP3 | `/myoutcome` | 3/3 | 5/5 | 10 | PASS |
| 产品详情 | `platform.ProductDetail` | 继承 WP3 | `/productManage` | 2/2 | 0/0 | 0 | PASS |
| 改革详情 | `platform.revolutionDetail` | 继承 WP3 | `/revolutionManage` | 2/2 | 0/0 | 0 | PASS |
| 专利详情 | `platform.PatentDetail` | 继承专利链 | `/patentManage` | 6/6 | 1/1 | 0 | PASS |
| 论文详情 | `platform.PaperDetail` | 继承 WP2 | `/paperManage` | 3/3 | 0/0 | 0 | PASS |
| 标准详情 | `platform.StandardDetail` | 继承 WP2 | `/standardManage` | 1/1 | 0/0 | 0 | PASS |
| 著作权详情 | `platform.CopyrightDetail` | 继承 WP2 | `/copyrightManage` | 4/4 | 0/0 | 0 | PASS |
| 获奖详情 | `platform.AwardDetail` | 继承 WP2 | `/awardManage` | 3/3 | 0/0 | 0 | PASS |
| 三首详情 | `platform.ThreeTopDetail` | 继承 WP2 | `/threeTopManage` | 2/2 | 0/0 | 0 | PASS |
| 成果转化清单详情 | `platform.ListDetail` | 继承 WP2 | `/listManage` | 7/7 | 4/4 | 0 | PASS |
| 研发项目详情 | `platform.ResearchDetail` | 继承 WP2 | `/researchManage` | 4/4 | 0/0 | 0 | PASS |

字段列“一致/比对”只统计配置中实际有 API 值的字段；接口本来为空的字段不纳入比对，避免把空值误判为页面缺陷。`BenefitOverview` 三张效益表接口和页面均为空，表格能力记 NOT_APPLICABLE，但 3 个 Tab 与详情接口验证 PASS。

## 三、两个 BLOCKED 的准确原因

### platform.NoticeDetail

源码 `helpDetail.vue` 同时服务 `/helpDetail` 与 `/noticeDetail`，但全站源码中没有向 `/noticeDetail` push 的真实业务入口。为保留字段证据，先从 `/messageManage` 的真实记录取得 id，再直接打开 `/noticeDetail?id=...`；接口 200/code 0、2 个字段一致、附件 1/1，但入口不成立，按 `no-parent-entry` 记 BLOCKED，不把直开当 PASS。

### platform.ProjectInputs

页面完全读取 `route.query.row` JSON，没有自己的详情 API。执行器从 `/myoutcome` 进入成果详情，打开“研发项目信息”Tab，再进入“项目投入”，最多尝试 3 个成果；3 个成果的研发项目信息均为 0 行（页面显示“暂无数据 共 0 条”），没有可用 row 参数，按 `no-project-data` 记 BLOCKED，不伪造项目数据。`chain.json` 保留了 `parentPath=/myoutcome`、`checkedOutcomes=3` 和 3 个已扫描的 `detailOutcome` URL，避免 BLOCKED 只剩一句结论。

## 四、关键实现

| 文件 | 作用 |
| --- | --- |
| `config/site/wp4b-detail-pages.json` | 23 条详情页配置：path、entry、detailApi、queryKeys、fields、attachments、tabs、tables、projectTable |
| `scripts/site/lib/wp4b-detail.mjs` | 纯判定：字段比对、附件比对、HTML 剥离、页面分类、聚合、Markdown |
| `site/lib/wp4b-detail.ts` | 浏览器执行器：真实入口、API 捕获、ID 核对、字段读取、附件保护、Tab/表格/返回 |
| `site/tests/wp4b-detail.spec.ts` | 23 条独立用例；BLOCKED/N/A 调 `test.skip()`，保证 Playwright reporter 与 chain/summary 映射一致 |
| `scripts/tests/wp4b-detail.test.mjs` | 11 条纯判定单测 |
| `scripts/site/verify-wp4b-consistency.mjs` | 校验 chain/summary/Playwright 三份结论，写 `consistency.json` |
| `scripts/site/update-wp4b-coverage.mjs` | 回填 `coverage.wp4b*`、`inputs/totals.wp4b` |
| `scripts/site/coverage-matrix.mjs` | Markdown 第十节、CSV 15 个 `wp4b*` 列 |

入口模式：

- `row`：父级列表按行操作按钮进入。
- `row-title`：点击行标题进入。
- `card`：点击卡片进入。
- `direct-no-entry`：源码无入口，用真实记录 id 直开并标 BLOCKED。
- `nested-project`：成果详情→研发项目信息 Tab→项目投入。
- `inherited`：直接打开 WP2/WP3/专利链的 `navigation.finalUrl`；无父级历史，返回行为记 NOT_APPLICABLE，不把 `about:blank` 当页面缺陷。

## 五、运行证据

```
reports/site/wp4b-detail/wp4b-detail-20261215-final/
  summary.json
  summary.md
  consistency.json
  <key>/chain.json
  <key>/chain.md
  <key>/request-decisions.json
  <key>/shots/*.png
```

- Playwright：21 passed / 2 skipped（2 个 BLOCKED 页在 reporter 中按 skipped 映射）；业务写请求 0。
- 汇总：`aggregate.status=BLOCKED`、`counts.PASS=21`、`counts.FAIL=0`、`counts.BLOCKED=2`、`counts.NOT_APPLICABLE=0`、`failedPages=[]`。
- 一致性：`site:wp4b-verify` 输出 `ok=true`、`mismatchCount=0`。

## 六、复现

```powershell
cd D:\KEC1.8.2\qa-automation
npm run site:wp4b-detail:test
npm run site:typecheck
$env:WP4B_DETAIL_RUN_ID="wp4b-detail-20261215-final"
npm run site:wp4b-detail
$env:WP4B_DETAIL_RUN_ID="wp4b-detail-20261215-final"
npm run site:wp4b-verify
$env:WP4B_DETAIL_RUN_ID="wp4b-detail-20261215-final"
npm run site:wp4b-coverage
npm run site:matrix
```

## 七、已知限制

1. 只使用 admin 账号；viewer、审批人、部门管理员未覆盖。
2. 字段比对以配置中的关键字段为准，不是整页所有文本的逐字快照。
3. 附件只校验名称、数量、文件 ID/URL；跨域下载地址不点击，下载内容本身未验证。
4. inherited 页面直接打开既有链地址，没有父级历史，返回行为记 NOT_APPLICABLE；“返回列表后筛选条件是否保留”未覆盖。
5. `BenefitOverview` 当前没有真实效益数据，表格能力 NOT_APPLICABLE；有数据后的列校验待补。
6. `ProjectInputs` 当前 3 个成果均无研发项目行，需等真实项目数据后重跑。
7. 全程未执行保存、提交审批、删除、撤回等写操作。

## 八、下一阶段

- WP4-B 已完成并单独提交、推送。
- 下一阶段为 WP4-C，本轮未启动；不提前开发 WP4-C/D/E。
- 建议 WP4-C 优先补：viewer 角色权限、详情页附件真实下载内容、列表返回筛选保持、动态链剩余页面。

## 九、提交与远程状态

- WP4-B 实现提交：`79f6fe0`（`feat(site): WP4-B detail page functional verification`），包含代码、配置、单测、矩阵与本文档。
- 证据补充提交：`f44d752`（`fix(site): keep ProjectInputs blocked entry evidence`），补齐 ProjectInputs 的父级入口与 3 个扫描详情 URL。
- 远程：`origin/feat/site-inventory`；上述提交均已 push，远程分支已包含 WP4-A `53c2fdb`、WP4-A 文档 `a39ee0c`、WP4-B `79f6fe0` 与本次证据补充提交。
- 本文档的提交状态修订如产生后续 docs 提交，以 `git log` 为准。
- 未纳入提交：`playwright.config.ts`、`src/fixtures/api.ts` 的既有未提交改动（仅注释调整，与本阶段无关）。