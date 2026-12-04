# KEC QA 自动化测试工程

Playwright + TypeScript。当前只维护 **1.8.1** 一个版本，覆盖 AI 助手 / 数据治理 / 成果集市 /
成果管理 / 活动管理 / 系统管理 / 运营埋点 共 7 个模块，含接口层、界面层与埋点校验。

> **只有一个入口**：`npm run qa:run`（执行）、`npm run qa:check`（静态自检）。
> 编号规则、需求溯源与日常改法见 **[`docs/测试流程说明.md`](docs/测试流程说明.md)**。

---

## 0. 用例从哪来（先读这段，否则会改错文件）

```
需求文档 → (npm run req:index) → docs/requirements/index.json
         → config/case-catalog.mjs（唯一人工维护源）
         → (npm run specs:gen) → specs/*.spec.ts（骨架）
         → (npm run table:build) → docs/测试用例表-1.8.1-<日期>.xlsx
```

**编号 `<模块前缀>-<三位序号>`（如 `AI-007`）由清单顺序自动分配**，spec 和 xlsx 都是派生物。
要加/改用例只改 `config/case-catalog.mjs`，不要手改 spec 的编号与标题。

---

## 1. 第一次使用（换机器 / 换系统都走这几步）

```bash
# 1) Node 20+（版本见 .nvmrc）
node -v

# 2) 安装依赖
npm install

# 3) 安装浏览器（Windows / macOS / Linux 通用，Linux 会自动补系统依赖）
npm run setup

# 4) 准备环境变量：复制模板后填自己的值
cp .env.example .env        # Windows: copy .env.example .env

# 5) 自检（不连被测环境，只验代码自身是否健康）
npm run qa:check
```

`qa:check` 通过就说明代码、台账、用例编号、类型检查都是自洽的。
**注意**：它不代表被测环境可用，环境可用性由下一步的 preflight 检查。

### 环境变量

全部通过 `src/config/env.ts` 读取，**没有任何默认主机地址**——换环境只改 `.env`，不改代码。

| 变量 | 说明 |
|---|---|
| `BASE_URL` | 默认环境地址（必填） |
| `BASE_URL_181` | 1.8.1 专用环境地址（不填则回退 `BASE_URL`） |
| `TOKEN` | 接口鉴权 token |
| `TEST_ACCOUNT` / `TEST_PASSWORD` | 登录账号（写用例与界面用例需要） |
| `ALLOW_WRITE` | 置 `1` 才允许执行 `@write` 用例（默认禁止） |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASS` / `DB_NAME` | 仅数据核对类脚本使用 |

`.env` **不入库**。不要把真实 token / 密码写进任何被 git 跟踪的文件。

---

## 2. 日常使用

```bash
# 跑一次发版验证（1.8.1 全量，只读）
npm run qa:run -- start --version 1.8.1 --grep "@181" --scope full

# 只验证某几条用例（按编号前缀）
npm run qa:run -- start --version 1.8.1 --grep "MARKET-00[12]"

# 只验证某个模块
npm run qa:run -- start --version 1.8.1 --grep "TRACK-"

# 先看计划、不执行
npm run qa:plan -- --version 1.8.1 --grep "@181"

# 看批次状态 / 列出所有批次
npm run qa:status -- <RUN_ID>
npm run qa:list
```

### 批次会停在审批点

含写操作的批次（`--mode write`）不会自动跑完，会停在 `AWAITING_APPROVAL`：

```bash
npm run qa:approve -- <RUN_ID> --gate write --role QA-值班 --note "回归验证，允许写入测试商机"
npm run qa:reject  -- <RUN_ID> --gate write --role QA-值班 --note "样本未就绪"
npm run qa:resume  -- <RUN_ID>
```

这是**设计如此**：写操作必须有人明确点头，审批记录会落盘。

### 结果怎么读

```
reports/runs/<RUN_ID>/
  plan.json      本次计划（跑了什么、什么环境）
  preflight.json 开跑前的 5 项前置检查
  results.json   Playwright 原始结果
  manifest.json  批次元信息（条数、耗时、git commit）
  gate.json      门禁结论
  evidence/      每条失败用例的截图 / 响应体 / 失败摘要
```

**门禁结论 PASS ≠ 全绿**。PASS 的含义是：*只有台账里已登记的问题，没有新增红、没有覆盖倒退*。
看结论请永远看 `gate.json`，不要看 Playwright 的通过率。

---

## 3. 常用速查

| 我想… | 命令 |
|---|---|
| 快速看用例清单（不执行） | `npm run test:list` |
| 只跑 P0 | `npm run test:p0` |
| 代码健康自检 | `npm run qa:check` |
| 完整自检（含维护性） | `npm run qa:check:full` |
| 需求索引重建 | `npm run req:tables && npm run req:index` |
| 校验用例清单 | `npm run catalog:check` |
| 需求 ⇄ 用例溯源 | `npm run check:traceability` |
| 重新生成 spec 骨架 | `npm run specs:gen` |
| 重新导出用例表 | `npm run table:build` |
| 校验用例表与清单一致 | `npm run table:check` |
| 一键跑通需求链路 | `npm run qa:pipeline` |
| 看 HTML 报告 | `npm run report` |
| 维护性评分 | `npm run audit:maintainability` |

---

## 4. 新增需求的正确做法

**完整步骤见 [`docs/测试流程说明.md`](docs/测试流程说明.md) 第四节。** 要点：

1. 需求文档更新后先跑 `npm run req:index`，新的条款会被分配 `REQ-*` 编号。
2. 在 `config/case-catalog.mjs` 对应模块末尾**追加**一行，声明它覆盖哪些需求编号。
3. `npm run catalog:check` → `npm run specs:gen` → `npm run table:build`，三步走完。
4. **用例只能从 `src/fixtures/*` 导入 `test`/`expect`**，不能直接 `import from '@playwright/test'`——否则会丢掉失败自动取证。`qa:check` 会拦住这种情况。
5. **断言复用 `src/capabilities/`**，不要在 spec 里重写一套领域断言。
6. **已知缺口用 `blocked.knownDefect(id, 原因, 复查期限)` 表达**，同时登进 `docs/known-failures-1.8.1.json`。只写代码不登台账，门禁会判「预期失败未登记」。
7. 确实不测的需求，登进 `docs/requirement-waivers.json` 并写明原因（≥8 字），否则溯源检查直接红。
8. 跑 `npm run qa:check`，必须通过。

### 用例表怎么来的

`config/case-catalog.mjs` 是唯一数据源，表是**派生产物**——`npm run table:build` 生成，不要手改 xlsx：

- 文件名：`docs/测试用例表-1.8.1-<YYYYMMDD>.xlsx`（版本号取自 `config/project.mjs` 的 `DEFAULT_VERSION`）。
- 三个工作表：`用例总表`（按模块 → 需求章节两级分组）、`需求覆盖对照`（逐条需求看谁覆盖）、`统计`。
- `用例总表` 里每一行都带**需求摘要原文**，评审时不用翻需求文档。
- 「执行状态」列由执行人跑完后填写，脚本不预设结果；空白 = 未执行。
- `qa:check` 的 `case-table` 步会核对「表 ↔ 清单」逐条一致（含顺序与覆盖缺口）；新增用例后忘了导出，这一步直接红。

---

## 5. 目录结构

```
specs/            用例骨架（按模块分目录：ai/ market/ govern/ outcome/ activity/ org/ track/）
src/
  config/         环境与配置的唯一入口
  fixtures/       测试夹具（session / status / samples / evidence …）
  capabilities/   领域断言与协议封装
  clients/        接口客户端
  pages/          页面对象
scripts/          质量检查、门禁、批次编排
  lib/            纯函数核心（门禁判定、用例编号、清单展开、需求溯源）
  case-table/     用例表生成与校验（Python + openpyxl）
config/
  project.mjs     版本档案（版本 → 标签/台账/基线/环境键）
  modules.mjs     模块注册表（编号前缀 → 中文名 + 承接的需求章节）
  case-catalog.mjs  用例清单（唯一人工维护源）
docs/
  requirements/   需求原文与机器索引
  测试流程说明.md   编号规则与整条链路（最新）
  known-*-1.8.1.json  台账；baseline/1.8.1.json 基线
reports/runs/     批次产物（不入库）
```

---

## 6. 出问题先看哪里

| 现象 | 先看 |
|---|---|
| preflight 失败 | `reports/runs/<RUN_ID>/preflight.json`，它写明是哪一项没过 |
| 用例红了一片 | 是否 `ECONNREFUSED`——多半是环境不通，不是产品缺陷 |
| 门禁 BLOCK 说「必测用例未执行」 | `--grep` 与版本标签不匹配，用 `npm run test:list` 核对 |
| 门禁 BLOCK 说「新增失败」 | 真回归；确认后在 `docs/known-failures-1.8.1.json` 登记并给出复查期限 |
| 溯源检查报「需求单元没有用例覆盖」 | 补用例，或在 `docs/requirement-waivers.json` 登记豁免原因 |
| `specs:gen` 之后编号全变了 | 清单中间插了行；同模块后续编号会整体后移，正常做法是追加 |
| `case-table` 步红 | 改了清单没重新导出表，`npm run table:build` |
| 换了环境后什么都失败 | 检查 `.env` 的 `BASE_URL` / `BASE_URL_181` / `TOKEN`；**不要**拿旧台账 + `--gate` 跑第一批 |

---

## 7. 平台说明

- Windows / macOS / Linux 均可运行。
- 脚本一律通过 `process.execPath` 直接执行 JS 入口，不依赖 shell、不写死任何绝对路径。
- Linux 下 `npm run setup` 会顺带安装浏览器所需的系统依赖；Windows 上该参数自动降级。
- 中文报告需要中文字体，Linux 服务器建议安装 `fonts-noto-cjk`。
