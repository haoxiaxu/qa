# KEC QA 自动化测试工程

Playwright + TypeScript。覆盖 AI 助手 / 成果集市 / 成果推广 三页面，含接口层、界面层与埋点校验。

> **只有一个入口**：`npm run qa:run`。
> 下面「日常使用」一节够用；其余脚本都是它的下层零件，正常情况下不需要直接调用。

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
| `BASE_URL_180` / `BASE_URL_181` | 按版本区分环境时使用 |
| `TOKEN` | 接口鉴权 token |
| `TEST_ACCOUNT` / `TEST_PASSWORD` | 登录账号（写用例与界面用例需要） |
| `ALLOW_WRITE` | 置 `1` 才允许执行 `@write` 用例（默认禁止） |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASS` / `DB_NAME` | 仅数据核对类脚本使用 |

`.env` **不入库**。不要把真实 token / 密码写进任何被 git 跟踪的文件。

---

## 2. 日常使用

```bash
# 跑一次发版验证（1.8.1 既有面回归，全量，只读）
npm run qa:run -- start --version 1.8.1 --grep "@181" --scope full

# 1.8.0 重写版需求验证（界面层 + 接口层，共 46 条）
npm run qa:run -- start --version 1.8.0-r --grep "(?:@r180ui|@r180api)" --scope full

# 只验证某几条用例
npm run qa:run -- start --version 1.8.1 --grep "MKT-0[12]"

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
| 快速看用例清单 | `npm run test:list` |
| 只跑冒烟 | `npm run test:smoke` |
| 只跑 P0 | `npm run test:p0` |
| 代码健康自检 | `npm run qa:check` |
| 完整自检（含维护性） | `npm run qa:check:full` |
| 看 HTML 报告 | `npm run report` |
| 维护性评分 | `npm run audit:maintainability` |

---

## 4. 新增需求的正确做法

1. **先登记编号**，再写用例。编号规则 `<前缀>-<两位数字>[小写后缀]`，唯一解析实现是 `scripts/lib/case-id.mjs`。
2. **用例只能从 `src/fixtures/*` 导入 `test`/`expect`**，不能直接 `import from '@playwright/test'`——否则会丢掉失败自动取证。`qa:check` 会拦住这种情况。
3. **断言复用 `src/capabilities/`**，不要在 spec 里重写一套领域断言。
4. **已知缺口用 `blocked.knownDefect(id, 原因, 复查期限)` 表达**，同时登进 `docs/known-failures-<version>.json`。只写代码不登台账，门禁会判「预期失败未登记」。
5. 跑 `npm run qa:check`，必须通过。
6. **重新导出用例表**：`python scripts/case-table/build_xlsx.py`（已导出过某个版本时加 `--version 1.8.1`）。

新增版本时，需要在 `scripts/lib/required-set.mjs` 的 `VERSION_TAG` 登记一行，并在 `config/project.mjs` 登记版本档案。

### 用例表怎么来的

`docs/case-registry.json` 是唯一数据源，表是**派生产物**——`python scripts/case-table/build_xlsx.py` 生成，不要手改 xlsx：

- **一个版本一个文件**：`docs/测试用例表-<版本>-<YYYYMMDD>.xlsx`。
- 文件内**按模块分组**，每组前有一行合并的分组标题，组内用例按编号排序。
- 版本由 spec 的 `describe` 标签（`@170` / `@r180api` / `@181` …）推导，不靠手写。加版本只需在 `VERSION_TAG` 加一行，表自动多一个版本。
- `--list` 只看各版本条数，不写文件。
- `qa:check` 的 `case-table` 步会核对「表 ↔ 登记表」逐条一致；新增用例后忘了导出，这一步直接红。

---

## 5. 目录结构

```
specs/            用例（api / ui / analytics / smoke / visual）
src/
  config/         环境与配置的唯一入口
  fixtures/       测试夹具（session / status / samples / evidence …）
  capabilities/   领域断言与协议封装
  clients/        接口客户端
  pages/          页面对象
scripts/          质量检查、门禁、批次编排
  lib/            纯函数核心（门禁判定、用例集合、编号解析）
docs/             台账、基线、审计报告、运维手册
config/           版本档案（版本 → 台账/必测集合/环境）
reports/runs/     批次产物（不入库）
```

---

## 6. 出问题先看哪里

| 现象 | 先看 |
|---|---|
| preflight 失败 | `reports/runs/<RUN_ID>/preflight.json`，它写明是哪一项没过 |
| 用例红了一片 | 是否 `ECONNREFUSED`——多半是环境不通，不是产品缺陷 |
| 门禁 BLOCK 说「必测用例未执行」 | `--grep` 与版本标签不匹配，用 `npm run test:list` 核对 |
| 门禁 BLOCK 说「新增失败」 | 真回归；确认后在 `docs/known-failures-*.json` 登记并给出复查期限 |
| 换了环境后什么都失败 | 检查 `.env` 的 `BASE_URL` / `TOKEN`；**不要**拿旧台账 + `--gate` 跑第一批 |

---

## 7. 平台说明

- Windows / macOS / Linux 均可运行。
- 脚本一律通过 `process.execPath` 直接执行 JS 入口，不依赖 shell、不写死任何绝对路径。
- Linux 下 `npm run setup` 会顺带安装浏览器所需的系统依赖；Windows 上该参数自动降级。
- 中文报告需要中文字体，Linux 服务器建议安装 `fonts-noto-cjk`。
