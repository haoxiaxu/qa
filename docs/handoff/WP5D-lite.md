# WP5-D Lite 交接：AI 快速实现核对（WP5.2）

更新时间：2026-12-16（会话 m_0cwrGweqvRN）
分支：`feat/wp5d-lite-implementation-check`（自 `feat/site-inventory-wp4cde-from-wp4b` HEAD 3c6ed4b 切出）
提交：`feat(wp5): add lightweight implementation check`

## 1. 任务定位与完成状态

在「AI 生成用例 → 人工审核 → Playwright 执行 → 回填」之间插入一个轻量环节：
AI 在人工审核前快速核对需求涉及的产品实际实现，把差异写进现有 review.xlsx 的「实现核对」Sheet。
不新建框架、不新建 Excel 引擎、不新建执行器、不改产品代码。

| 阶段 | 状态 |
|---|---|
| D1 调查现有架构 | 完成（见 §2） |
| D2 AI 核对模块 | 完成（三态判断 + 确定性护栏 + 只读探测 + JSON 留痕） |
| D3 review.xlsx 实现核对 Sheet | 完成（保留原 Sheet/人工字段，approved.xlsx 自动携带） |
| D4 执行流程集成 | 完成（AUTO/MANUAL/DEFER 映射现有 BLOCKED 机制） |
| 单元测试 + 既有相关测试 | 全部通过（见 §8） |
| D5 Activity 真实验证 | **被外部前提阻塞**（见 §10）：测试环境不可达 + AI 网关 401 |

## 2. D1 调查结论（真实代码入口）

- 用例生成：`scripts/workflow/engine.mjs generateWorkbook()`（L1033 起）→ `workbook-data.json` → `artifacts.py workbook` → review.xlsx。
- review.xlsx 生成：`scripts/workflow/artifacts.py workbook()`；审核读取：`artifacts.py review()` + `model.mjs inspectReview()`。
- approved.xlsx：`engine.mjs continueWorkflow()` 审批分支 `fs.copyFileSync(review.xlsx → approved.xlsx)`，审批冻结 `task.approval`。
- qa:continue 执行入口：`scripts/workflow/cli.mjs` → `continueWorkflow()` → `execution.mjs executeTask()`（内部 `preflight()` 分流）→ `backfillTask()` → `case-table/backfill_xlsx.py`（回填进 review.xlsx，approved.xlsx 保持冻结快照）。
- 最小插入点：
  1. 新模块 `implementation-check.mjs` 在 AWAITING_REVIEW 状态运行，只读调查 + AI 判断；
  2. `artifacts.py` 新增 `implementation` 动作，在现有工作簿上增/更新「实现核对」Sheet；
  3. 审批时 `inspectImplementation()` 冻结人工决定 → `implementation-decisions.json`；
  4. `preflight.mjs` 读决定文件，把 MANUAL/DEFER 映射到**现有** BLOCKED 机制（不新增执行状态）；
  5. `generateWorkbook()` 重建工作簿时从旧表 carry 回实现核对 Sheet 与人工填写。
- 关键约束：`runtimeHash()`（repair-policy.mjs repairBaseline）覆盖全仓源码。本次代码改动后，
  历史 AWAITING_REVIEW 任务（20261215091644-ba65b3ab）的审批锚点已失效（今晨 3c6ed4b 提交后即已失效，非本次引入），
  批准前必须 qa:revise。新任务在代码冻结后生成即不受影响。

## 3. 修改文件清单

新增：
- `scripts/workflow/implementation-check.mjs` — 核对编排、三态护栏、审批侧决定读取、CLI。
- `site/tests/implementation-probe.spec.ts` — 只读浏览器探测采集器（复用巡检守卫/登录态，非新执行框架）。
- `scripts/tests/implementation-check.test.mjs` — 20 项测试。
- `scripts/tests/implementation-fixture.py` — 测试夹具（改 Sheet 人工/AI 字段）。
- `docs/wp5d-lite/活动管理实现核对1.8.1.txt` — D5 验证任务需求输入（真实 Activity 需求子集 + 1 条基线搜索核对项）。

修改（最小改动）：
- `scripts/workflow/artifacts.py` — `implementation` 动作 + `review()` 返回 implementation 行 + style 宽列。
- `scripts/workflow/engine.mjs` — 导入新模块；重建保留 Sheet；审批冻结决定；执行前产出人工/暂缓清单；report/summary 留痕。
- `scripts/workflow/preflight.mjs` — 读 implementation-decisions.json，MANUAL/DEFER 阻塞并带 category。
- `scripts/workflow/execution.mjs` — normalizeReport 的 BLOCKED 归因优先用 blocked.category（1 行）。
- `package.json` — `implementation:check`、`check:implementation` 两条命令。

未触碰：`playwright.config.ts`、`src/fixtures/api.ts`（他人未提交修改，原样保留）、产品源码、写请求白名单。

## 4. 使用方式

```powershell
# 1) 正常生成待审核用例（原有流程不变）
npm run qa:start -- --doc <需求文档> --modules 活动管理 --url http://192.168.100.153:8861

# 2) AI 快速实现核对（本次新增；只调查当前模块）
npm run implementation:check -- --task <任务号> --module Activity
# 有产品源码时补充源码证据：
npm run implementation:check -- --task <任务号> --module Activity --source-root D:\KEC1.8.2\v1.8.2\web
# 环境不可达/离线时显式跳过浏览器探测：
npm run implementation:check -- --task <任务号> --module Activity --no-probe

# 3) 人工审核 review.xlsx（用例总表 + 实现核对 Sheet），然后原有批准/执行/回填
npm run qa:continue -- --task <任务号> --approved
```

产物：
- `<任务目录>/implementation-check.json` — 机器可读记录（taskId/module/createdAt/sourceAvailable/assessmentResults/evidence/relatedCaseIds/assessmentHash/sheetRows/sheetBaseline）。
- `<任务目录>/implementation-check/probe-spec.json、probe-results.json、probe-decisions.json` — 只读探测留痕。
- review.xlsx「实现核对」Sheet — 人工审核入口；approved.xlsx 自动保留。
- 执行前：`manual-test-list.json/.md`（MANUAL 清单）、`deferred-cases.json`（DEFER 留痕）、`implementation-decisions.json`（供 preflight）。

## 5. 三态判断与确定性护栏

AI 结论只有 `NO_OBVIOUS_GAP / GAP_FOUND / UNKNOWN`。代码侧护栏（validateAssessments）不依赖模型自觉：
1. 只有负面证据（源码检索未命中等）的 GAP_FOUND → 降级 UNKNOWN（检索不到 ≠ 未实现）。
2. 固定数据类 GAP_FOUND 若只有「不同输入响应相同」的探测证据、无源码固定数组/Mock 佐证、无参数未参与证据 → 降级 UNKNOWN。
3. NO_OBVIOUS_GAP 必须有正面观察证据（probe/patrol/source 正面事实）；仅注册表静态登记 → UNKNOWN。
4. 证据引用必须命中真实事实 id，编造引用剔除；无有效证据 → UNKNOWN。
5. 非法枚举 → UNKNOWN。HTTP 200、页面可打开均不构成业务正确的充分证据（Prompt 硬规则 + 正面证据要求）。
6. AI API 失败：implementation-check.json 记 `state:FAILED + error`，不写任何结论、不动 Sheet，命令非零退出。

证据来源（全部复用现有资产）：WP4 注册表（config/site/pages.json）、任务快照（snapshots/）、
WP4 巡检结果（reports/site/*/routes.json 取当前模块最新一条）、只读浏览器探测（不同关键词查询对比）、
可选源码定向摘录（--source-root；目录不存在 → sourceAvailable=false，零证据）。
探测输入复用 docs/datasets/ai-keywords.json 语料（marketKeyword/matchSortKeyword/missingKeyword），不新写业务关键词。
探测复用 config/site/request-policy.json 只读守卫（queryActivityPage 已在只读 POST 白名单），未扩大任何写白名单。

## 6. Excel 合并规则（artifacts.py implementation）

- 14 列：ruleId/caseId/页面模块/需求内容/AI核对结果/发现的问题/已实现范围/未实现范围/证据/可信程度/需求外行为/AI建议/人工决定/人工意见。
- 人工决定默认 **AUTO**，下拉 AUTO/MANUAL/DEFER；**GAP_FOUND 不默认 DEFER**（需求要求而未实现，正是要测出真实 FAIL）。
- 人工决定/人工意见永远沿用已有值；AI 字段与上一次 AI 写入基准（sheetBaseline）不一致 → 视为人工修改，保留现值。
- 本次未再评估的旧行保留；qa:revise 重建工作簿后从 review-rN.xlsx carry 回人工填写。
- 其余 Sheet、用例总表内容、原始需求与预期完全不动；DEFER 必须填人工意见（暂缓原因），否则审批拒绝。

## 7. 执行映射（不新增状态）

| 人工决定 | 执行方式 | 结果表示 |
|---|---|---|
| AUTO | 原用例进现有 Playwright 流程，原始预期不改 | 真实 PASS/FAIL |
| MANUAL | preflight 阻塞，不生成 spec；产出 manual-test-list.json/.md | BLOCKED / failureCategory=MANUAL |
| DEFER | preflight 阻塞，原因留痕（deferred-cases.json + report.md） | BLOCKED / failureCategory=DEFERRED，不计 PASS |

- 决定在审批时冻结进 task.approval.implementationDecisions；无 Sheet/空表 → null，旧任务行为完全不变。
- 同一用例多行决定取最保守（DEFER > MANUAL > AUTO）；引用审批清单外用例 → 审批拒绝。
- 回归兼容：BLOCKED 进入现有 results.cases，recordRegressionRun 正常记账，不算 PASS。

## 8. 测试结果（全部真实运行）

| 套件 | 结果 |
|---|---|
| check:implementation（新增 20 项） | 20/20 通过 |
| check:workflow | 93/93 通过 |
| check:wp5-lifecycle | 9/9 通过 |
| check:case-contract | 28/28 通过 |
| check:regression | 13/13 通过 |
| check:run-manifest | 9/9 通过 |
| check:failure-triage | 9/9 通过 |
| check:baseline | 12/12 通过 |
| check:agent-runtime | 23/23 通过 |
| site:policy:test | 36/36 通过 |
| site:typecheck（含新探测采集器） | 通过 |

新增测试覆盖任务书第十四节全部断言，含全链路集成：真实 engine + 真实 Excel 往返，
GAP_FOUND 保持 AUTO → 真实 FAIL 回填；MANUAL/DEFER → BLOCKED 留痕；旧任务无 Sheet 行为不变。

真实失败路径验证（2026-12-16 11:44，对大任务 20261215091644-ba65b3ab 实跑）：
`npm run implementation:check -- --task 20261215091644-ba65b3ab --module Activity --source-root D:\KEC1.8.2\v1.8.2\web --no-probe`
→ AI 网关 401，命令非零退出；implementation-check.json 记 `state:FAILED`、完整 error、
`assessmentResults:[]`（0 条结论）、92 条真实证据（registry 6 + patrol 6 + source 80，
源码事实命中 src/apis/activityManage/index.ts 的 queryActivityPage 定义等）；
review.xlsx 完全未动（mtime 保持 09:41:02，原 9 个 Sheet 齐全，无实现核对 Sheet）。
证明「AI 失败不产生假结论、不碰审核表」契约在真实任务上成立，且真实源码采集链路可用。

## 9. 样例（单测替身产出，非真实 AI 结论；真实样例待 D5 补）

implementation-check.json assessmentResults 片段：
```json
{
  "ruleId": "RULE-0001", "requirementId": "REQ-181-0001-01", "caseIds": ["ACTIVITY-001"],
  "result": "GAP_FOUND",
  "problem": "关键词B与不存在关键词仍返回相同4条活动（测试替身）",
  "implemented": "页面与查询接口存在", "missing": "动态过滤",
  "evidence": ["PROBE:web.activityDetail:base"], "confidence": "MEDIUM",
  "extraBehavior": "发现自动保存草稿（测试替身）",
  "suggestion": "保留原始搜索用例，用不同输入验证"
}
```
对应「实现核对」Sheet 行：人工决定= AUTO（默认），证据列= `PROBE:... implementation-check/probe-results.json`。

## 10. D5 真实验证：准备就绪，被外部前提阻塞

已准备：
- 需求输入 `docs/wp5d-lite/活动管理实现核对1.8.1.txt`：6 条真实 Activity 需求
  （取自任务 20261215091644-ba65b3ab 的 index.json：活动成效/5G消息/批量导入入口/模板下载/上传解析/边界容错）
  + 1 条**基线功能核对项**（活动列表按标题关键词动态查询；1.8.1 差异文档未重述该基线需求，
  为跑通任务书第十七节「动态搜索」验收链而由人工显式加入，已在文档内标注，非 AI 改动需求基线）。
- 源码目录可用：`D:\KEC1.8.2\v1.8.2\web`（activityManage/activityList/index.vue 已确认存在，
  搜索框 placeholder「请输入活动标题」，查询函数把 activityTitle 传入 queryActivityPage）。

阻塞（2026-12-16 实测，11:35 / 11:41 / 11:44 / 11:48 / 11:52 五轮复核均失败；已向用户提问，120s 未获回复）：
1. 测试环境 `http://192.168.100.153:8861` 不可达（TCP 8861 与 ping 均失败）→ 无法实时探测与真实执行。
2. AI 网关 `http://36.155.92.159:33301/v1` 返回 401 Invalid token（deepseek/ark 两个别名同一网关同一密钥均失败）
   → 无法生成用例与 AI 核对。今晨 09:41 该网关曾成功生成大任务，密钥疑似其后失效/轮换。

恢复后续跑步骤（新会话按本文件即可接续）：
```powershell
cd D:\KEC1.8.2\qa-automation
# 前提：.env 密钥恢复有效；192.168.100.153:8861 可达（Test-NetConnection 验证）
npm run qa:start -- --doc docs/wp5d-lite/活动管理实现核对1.8.1.txt --version 1.8.1 --modules 活动管理 --url http://192.168.100.153:8861
npm run implementation:check -- --task <新任务号> --module Activity --source-root D:\KEC1.8.2\v1.8.2\web
# 人工审核 review.xlsx：搜索用例保持 AUTO；另挑 1 条 MANUAL、1 条 DEFER（填原因）；签署范围排除与规则结论
npm run qa:continue -- --task <新任务号> --approved
# 验收：搜索用例真实执行；若产品固定返回 → 真实 FAIL + 证据；MANUAL 清单/DEFER 留痕；结果回填
```
注意：代码若再变动，runtimeHash 会使该任务审批锚点失效，需 qa:revise；续跑前尽量冻结代码。

## 11. 已知限制

- 模块→页面候选按 token/标签匹配，可能带入少量相邻页面（如 web.activityDetail）；探测只覆盖有主查询的候选页，不影响聚焦。
- 源码摘录是定向检索（模块 token + 组件 basename + API 名），不是全量函数映射；检索不到只产生负面事实。
- 固定数据判定需要多证据组合；仅响应相同一律 UNKNOWN，可能漏报个别隐蔽 stub（宁可 UNKNOWN 不冤枉）。
- openpyxl 往返对其它 Sheet 的极个别富样式可能有保真损失（与现有回填机制同口径）；数据验证/公式保留。
- 探测只读：表单填写不提交；写请求被现有守卫拦截，未扩大白名单。
- D5 真实环境报告、真实 AI 样例、真实 AUTO/MANUAL/DEFER 执行验证待环境恢复后补（§10）。

## 12. 下一阶段建议

1. 恢复网关密钥与测试环境后先跑 D5（§10 步骤），把真实样例与验证报告补进本文件。
2. 大任务 20261215091644-ba65b3ab 如需继续：qa:revise 会重建工作簿并自动 carry 实现核对 Sheet（若先跑过核对）。
3. 视 D5 结果再决定是否把核对扩展到 Market（成果集市搜索是任务书固定数据示例的原型场景）。
4. 不建议现在做：全平台扫描、函数级映射、额外功能治理系统（任务书明确禁止）。