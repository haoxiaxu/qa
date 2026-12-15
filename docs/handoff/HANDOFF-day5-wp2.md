# HANDOFF · 全站测试 Day 5 / WP2 基础资料模块批量接入

- 分支：`feat/site-inventory`
- 基线提交：`8605ab3 feat(site): 建立全站页面覆盖矩阵（Day5 WP1）`
- 执行时间：2026-12-15
- 当前状态：WP2 代码、用例、单测、真实运行证据与矩阵回填已完成，待提交。
- 结论：**8 个基础资料模块已批量接入；7 个新模块 21 条页面中 20 条完成核心功能验证，`platform.AwardEdit` 因唯一可编辑记录无名称 BLOCKED；Patent 复用既有链复跑 PASS。覆盖矩阵更新为实际访问 96/106、只读业务链 25/106、仍 BLOCKED 10 条。**

## 一、WP2 基线数字

```
运行：wp2-basic-20261215-final（7 模块，7 passed，约 1.0 min）
Patent：wp2-patent-20261215-01（PASS，9.9 s）

Paper     104 条：详情 PASS，编辑 PASS（draft / 测试论文1）
Standard  100 条：详情 PASS，编辑 PASS（rejected / 测试标准1）
Copyright  87 条：详情 PASS，编辑 PASS（draft / 软件名称1）
Award     161 条：详情 PASS，编辑 BLOCKED（eligible-without-title）
ThreeTop   45 条：详情 PASS，编辑 PASS（draft / 测试产品）
List       72 条：详情 PASS，编辑 PASS（draft / 333）
Research  116 条：详情 PASS，编辑 PASS（draft / 重大级项目02）
Patent  13398 条：详情 PASS，编辑 PASS（draft / 121）

写请求：8 个模块合计 0；未点击保存/确定/删除/撤回。
```

矩阵回填后：

```
pages 106 / dynamic 26 / visited 96 / chainVerified 25 / blocked 10 / unclassified 0
业务链构成：Activity 2 + Patent 3 + WP2 20
动态路由：26 条中 16 条由业务链补齐，10 条仍缺样本
```

## 二、WP2 产出

| 文件 | 用途 |
| --- | --- |
| `site/lib/basic-chain.ts` | 7 模块批量执行器：列表 → 详情 → 编辑回填；API 扫描候选、真实 UI 搜索、写保护、截图、裁决 |
| `scripts/site/lib/basic-chain.mjs` | 模块差异配置、候选选择、列表/详情/编辑裁决、汇总、Markdown 渲染 |
| `site/tests/basic-chain.spec.ts` | 每个模块独立 Playwright 用例；一个模块失败不阻断后续模块；BLOCKED 编辑链只跳过该段断言 |
| `scripts/tests/basic-chain.test.mjs` | 8 条单测：配置唯一性、列表/详情/编辑裁决、候选选择、汇总、写接口识别 |
| `package.json` | 新增 `site:basic-chain:test`、`site:basic-chain` |
| `docs/site/coverage/wp2-basic-chain-summary.md` | WP2 结果总表、差异处理、数据缺口、产品问题、复现命令 |
| `docs/site/coverage/coverage-matrix.md|json|csv` | 回填 WP2 证据：页面覆盖状态、实测接口、AwardEdit BLOCKED 原因 |

每个模块证据目录包含 `chain.json`、`chain.md`、`request-decisions.json`、`shots/{module}-list|detail|edit.png`：

```
reports/site/basic-chain/wp2-basic-20261215-final/<module>/
reports/site/patent-chain/wp2-patent-20261215-01/
```

`reports/` 被 `.gitignore` 忽略，不随提交入库；按第六节命令可复现。

## 三、批量接入方式

7 个模块页面结构同构，未做逐模块概念验证，也未新建 POM/Agent/流程引擎：

- 列表：`POST /api/sys/outcomemanage/{apiKey}/page`
- 详情与编辑回填：`POST /api/sys/outcomemanage/{apiKey}/detail`，请求体 `{id}`
- 列表 `data` 直接是数组，总数取 `totalRecords`
- 可编辑状态统一为 `draft` / `rejected`
- 差异只在名称字段、详情/表单比对字段、路由与 apiKey，收敛到 `BASIC_MODULES`

字段比对只比页面直出的文本字段；枚举、日期、附件不纳入逐字比对。标准详情“标准号”实际 label 为“标准”，未纳入比对并单独记为页面文案缺陷。

候选选择做了两点硬化：

1. 标题不超过 60 字优先，避免 500 字长标题在查询框截断；没有短标题才退回全部非空标题。
2. 同状态优先选择各比对字段取值不同的记录，避免“名称/编号/完成人全是同一个词”时字段错位无法暴露。最终 7 个详情链、6 个编辑链均未触发弱证据标记。

## 四、阻塞与产品问题

| 页面 | 类型 | 事实 | 处理 |
| --- | --- | --- | --- |
| `platform.AwardEdit` | BLOCKED | 161 条获奖记录仅 1 条 draft/rejected，且无 `achievementName`，无法在真实名称查询框定位 | 新增/导入一条有成果名称的 draft/rejected 记录后重跑；不猜 ID |
| `platform.StandardDetail` | 产品缺陷（低） | `standardManage/detail.vue:202` 把 `standardNumber` 的 label 写成“标准” | 前端改为“标准号”，并补 UI 断言 |

标准列表接口对 `status` 过滤疑似不生效，执行器改为扫描前 3 页 300 条后按真实 status 本地过滤；这是接口行为差异，不是产品缺陷结论。

## 五、已知限制

1. 编辑链只验证“打开编辑页 + 关键字段回填”，未验证保存、必填校验、下拉选项、日期控件和提交后的状态流转；这些属于 WP4 表单测试。
2. 写操作 0 条，因此没有验证保存成功后的数据一致性；写测试必须使用专用可清理数据，不能在现网随意写入。
3. 只跑 admin；viewer/审批人/部门管理员未覆盖。
4. AwardEdit 的 BLOCKED 是测试数据问题，不是页面不可用；不要用放宽请求策略或猜 ID 消除。
5. 覆盖矩阵的“已访问”仍包含 Day2 结构巡检，不等于核心功能验证；核心功能以 `chainVerified` 为准。

## 六、复现与校验

```powershell
cd D:\KEC1.8.2\qa-automation
npm run site:basic-chain:test
npm run site:typecheck
$env:BASIC_CHAIN_RUN_ID="wp2-basic-20261215-final"
npm run site:basic-chain
$env:PATENT_CHAIN_RUN_ID="wp2-patent-20261215-01"
npm run site:patent-chain
npm run site:matrix
```

- 期望：`site:basic-chain` 7 passed；Award 编辑链 BLOCKED 但用例通过；Patent 1 passed。
- `site:matrix` 期望 `pages 106 / dynamic 26 / visited 96 / chainVerified 25 / blocked 10 / unclassified 0`，exit 0。
- 单测 8 条全过；typecheck 无错误。

## 七、下一步（WP3）

WP3 处理剩余动态页面：`achievementFairDetail`、`SpecialAreaDetail`、`DetailOutcome`、`ProductDetail`、`revolutionDetail`、`Flowconfig`、`DetailsBusiness`、`BusinessFinish`、`FlowTrack`。

- 先从真实父级页面操作进入，不拼 URL；FlowTrack 单独确认 `:id` 可选及 `query.taskId/recordId/dealType`。
- BusinessFinish 需商机达到可结项状态，并读 `query.opportunityType`。
- 继续复用 `dynamic-chain-kit` 与现有请求策略；需要新只读接口时先补策略，不放宽守卫。
- WP2 未修改 `pages.json`、`request-policy.json`、`patent-chain.mjs`、`activity-edit-chain.ts`，未执行任何业务写操作。