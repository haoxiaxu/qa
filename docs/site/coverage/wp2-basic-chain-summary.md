# WP2 基础资料模块批量接入报告

- 执行日期：2026-12-15
- 分支：`feat/site-inventory`
- 范围：Patent、Paper、Standard、Copyright、Award、ThreeTop、List、Research 共 8 个基础资料模块
- 方式：复用既有 `chain-kit` / `dynamic-chain-kit` 与 Patent 业务链，新增一个批量执行器，不为单个模块做独立概念验证

## 一、结论

8 个模块的列表、详情、编辑三条链路均已接入并真实执行。7 个新模块共 21 条页面中，**20 条完成核心功能验证，1 条编辑链因缺少可搜索的合格数据 BLOCKED**；Patent 复用既有链并复跑 PASS。

覆盖矩阵已回填 WP2 证据：**106 条页面中实际访问 96 条，只读业务链验证 25 条，仍 BLOCKED 10 条**（WP1 时分别为 83 / 5 / 23）。

| 模块 | 列表总数 | 详情样本 | 编辑样本 | 详情链 | 编辑链 | 证据 |
| --- | ---: | --- | --- | --- | --- | --- |
| 论文 Paper | 104 | `2130216676005523458` / xin新建论文名称10602 | `1986056579376451585` / 测试论文1（草稿） | PASS | PASS | `reports/site/basic-chain/wp2-basic-20261215-final/paper/chain.json` |
| 标准 Standard | 100 | `2130216676328484866` / xin新建标准51442 | `1986057750359019522` / 测试标准1（已退回） | PASS | PASS | `.../standard/chain.json` |
| 软著 Copyright | 87 | `2130216676743720961` / 软件名称962 | `1986058195060101122` / 软件名称1（草稿） | PASS | PASS | `.../copyright/chain.json` |
| 获奖 Award | 161 | `2103032045795909634` / 云 | — | PASS | **BLOCKED** | `.../award/chain.json` |
| 三首 ThreeTop | 45 | `2018596785031704577` / ga-验证三首审批和待办名称及驳回 | `1986058966845591553` / 测试产品（草稿） | PASS | PASS | `.../threeTop/chain.json` |
| 转化清单 List | 72 | `1983489870362828801` / 121 | `1988493481035632642` / 333（草稿） | PASS | PASS | `.../list/chain.json` |
| 研发项目 Research | 116 | `2057713110874017794` / 导入-重点级项目1 | `2057708484305047553` / 重大级项目02（草稿） | PASS | PASS | `.../research/chain.json` |
| 专利 Patent（既有链复跑） | 13398 | `2130216675523178498` / 新建专利18387 | `1989694618535346177` / 121（草稿） | PASS | PASS | `reports/site/patent-chain/wp2-patent-20261215-01/chain.json` |

## 二、批量接入的公共能力

7 个模块的页面结构同构：`index.vue` 列表 + `detail.vue` 详情 + `addEdit.vue` 新增/编辑 + `hooks/useTable.ts`。列表接口统一为 `POST /api/sys/outcomemanage/{apiKey}/page`，详情与编辑回填统一为 `POST /api/sys/outcomemanage/{apiKey}/detail`，请求体 `{id}`；列表 `data` 直接是数组，总数取 `totalRecords`；可编辑状态均为 `draft` / `rejected`。

因此只提取一层公共执行器，模块差异收敛到配置表：

| 模块 | 路由 | apiKey | 名称字段 | 详情比对字段 | 编辑比对字段 |
| --- | --- | --- | --- | --- | --- |
| 论文 | `/paperManage` | `thesis` | 论文名称 | 论文编号、论文名称、主要完成人 | 同详情 |
| 标准 | `/standardManage` | `standard` | 标准名称 | 标准名称、所属领域、标准状态 | 另加标准号 |
| 软著 | `/copyrightManage` | `softwareright` | 软件名称 | 登记号、证书号、软件名称、著作权人 | 同详情 |
| 获奖 | `/awardManage` | `award` | 成果名称 | 成果名称、奖项名称、奖项等级、完成单位 | 成果名称、奖项等级 |
| 三首 | `/threeTopManage` | `threefirst` | 产品名称 | 认定部门、产品名称 | 同详情 |
| 转化清单 | `/listManage` | `achivementconversion` | 成果名称 | 所属版本、清单成果ID值、成果名称、销售单位、研发单位、成果分区、星级 | 去掉销售/研发单位 |
| 研发项目 | `/researchManage` | `project` | 项目名称 | 项目名称、项目编号、牵头单位、项目金额(万元) | 去掉牵头单位 |

枚举、日期、附件字段不纳入逐字比对，避免把展示格式差异误判为回填缺陷；标准详情的“标准号”标签实际显示为“标准”，属于页面文案缺陷，单独记录，不纳入字段比对。

## 三、执行策略差异

- **候选扫描**：用 `context.request` 只读请求列表接口，`pageSize=100`，最多扫描 3 页（300 条），按真实 `status` 过滤，不依赖列表接口的 `status` 参数。标准接口对 `status` 过滤疑似不生效，必须扫描后本地过滤。
- **编辑候选**：只取 `draft` / `rejected`；优先标题不超过 60 字、且各比对字段取值不同的记录，避免 500 字长标题在查询框截断，也避免“名称/编号/完成人全是同一个词”导致字段错位无法暴露。没有短标题时才退回全部非空标题。
- **真实入口**：列表 → 详情/编辑都必须先进入真实列表页，通过行内“详情”或“编辑”（必要时展开“更多”）进入；不直接拼接 URL。URL 动态 ID 必须与列表记录一致。
- **写保护**：编辑页只读回填，不点击保存/确定/删除/撤回；守卫统计该模块 `add/edit/delete/revoke` 请求，发现即 FAIL。

## 四、数据缺口与产品问题

### BLOCKED

| 页面 | 原因码 | 事实 | 解除条件 |
| --- | --- | --- | --- |
| `platform.AwardEdit` | `eligible-without-title` | 161 条获奖记录中仅 1 条可编辑状态，且该记录无 `achievementName`，无法在真实名称查询框中定位 | 新增或导入一条有“成果名称”的 `draft` / `rejected` 获奖记录，重新执行 `npm run site:basic-chain` |

### 产品问题

| 页面 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| `platform.StandardDetail` | 详情描述列表把“标准号”显示为“标准” | 字段语义不清，用户无法区分标准号与标准名称；自动化无法按“标准号”标签稳定定位 | 前端把 label 改为“标准号”，并补一条 UI 断言 |

### 证据强度

最终运行中 7 个详情链、6 个编辑链的比对字段均有至少 2 个不同取值，未触发弱证据标记。报告中的 `evidence.distinctCount` 可直接复核字段区分度。

## 五、安全与证据

- 8 个模块业务写请求均为 **0**；7 个新模块单次运行非 GET 请求 2–5 个（菜单、列表、详情及只读权限/字典请求），全部命中请求策略白名单。
- 每个模块独立报告：`chain.json`、`chain.md`、`request-decisions.json`、`shots/{module}-list|detail|edit.png`。
- 一个模块 FAIL 不阻断后续模块；BLOCKED 的编辑链只跳过该模块断言，详情链结果仍保留。
- 运行命令：

```powershell
cd D:\KEC1.8.2\qa-automation
npm run site:basic-chain:test
$env:BASIC_CHAIN_RUN_ID="wp2-basic-20261215-final"
npm run site:basic-chain
npm run site:matrix
```

## 六、产物

- 执行器：`site/lib/basic-chain.ts`、`scripts/site/lib/basic-chain.mjs`
- 用例：`site/tests/basic-chain.spec.ts`
- 单测：`scripts/tests/basic-chain.test.mjs`（8 条）
- 覆盖矩阵：`docs/site/coverage/coverage-matrix.md|json|csv`
- 运行证据：`reports/site/basic-chain/wp2-basic-20261215-final/`（`reports/` 不入库，可按上述命令复现）
- 专利证据：`reports/site/patent-chain/wp2-patent-20261215-01/`