# Playwright 三页面测试方案 v1

> 范围：AI助手 / 成果集市 / 成果推广（`http://192.168.100.153:8861`）
> 目标：界面数据正确、接口成功响应、新需求可持续接入、旧用例可回归、维护成本可控
> 依据：`科创成果转化集市研发项目1.8.1.docx` + `fronted` / `backen` 源码 + 环境实测
> 编写：2026-11-26

---

## 一、结论（先看这 5 条）

1. **能做，且环境已通**。站点、接口网段、测试库都可达，Playwright 浏览器已缓存，账号一到位即可开跑。
2. **100 条用例不该全部做成 UI 自动化**。建议改为：接口/DB 层 ≈48 条、UI 触发+网络断言 ≈46 条、视觉/文件 ≈6 条。UI 层只负责"浏览器才能证明的事"。
3. **最大的维护成本风险不是 Playwright，是选择器**：`fronted/src` 666 个源文件里 `data-testid` 为 **0**。当前只能靠文本/CSS 结构定位，前端一次改版就可能大面积失效。
4. **登录强制图形验证码**（`AuthServiceImpl.verifyImageCode`：`imageId`/`imageCode` 为空直接拒），且验证码存 Redis 30 分钟。无人值守回归的前提是先解决取码通道。
5. **成果推广页在 V1.8.1 没有功能需求**（3.4 是成果管理、3.5 是活动管理，推广只出现在 3.7 埋点清单）。这是范围事实，不是遗漏；只能按"埋点 + 可用性"验收。

---

## 二、已核实的现状（实测，非假设）

| 项 | 结论 | 证据 |
|---|---|---|
| 站点 | nginx，SPA 正常 | `/aiassitant`、`/achievementfair`、`/promotionManage` 均 200 |
| 接口网关 | 同源 `/api/**`，后端存活 | `GET /api/sys/analytics/page-view` → 405（说明该路径只接受 POST，路由存在） |
| 测试库 | 可达，本机有客户端 | `192.168.100.63:30306/innovation_achievement_test` 端口通；`mysql 8.0.46` 本机可用 |
| 契约资产 | 已有，可直接复用 | `backen/contracts/ai-query/v1/contract.json`、`skill-agent/v2/*.schema.json` |
| 选择器 | **零测试属性** | 666 个 `.vue/.ts` 文件，`data-testid/data-test/data-cy` 匹配 0 |
| 登录 | 验证码强校验 | `/api/auth/verifyCode/image` → `/api/auth/login`；token 走 `token` 请求头，存 sessionStorage |
| 埋点 | 已实现，事件名与文档不一致 | `utils/analytics/actionTypes.ts` 35 个事件；文档 `market_view` ↔ 代码 page-view 通道 |
| 工具链 | 就绪 | Node v22.23.3 / pnpm 9.15.9 / chromium-1255 已缓存 / Chrome 已装 |

三页面真实接口（从 `fronted/src/apis` 抽取，非猜测）：

- **AI助手** `POST /api/sys/aichat/runs`、`/capabilities`、`/runs/feedback`、`/conversations`、`/image/generate`、`/api/sys/ai-data-query/query`
- **成果集市** `/api/sys/market/top`、`/toggleCollect`、`/toggleLike`、`/evaluation`、`/api/sys/outcomemanage/**`，详情 `/api/sys/market/detail/**`
- **成果推广** `/api/sys/achievementpromotion/queryActivitiesByTheme`、`/queryActivityNavigationTree`、`/comment/getCommentPage`、`/comment/addComment`、`/api/activity/ai/*`
- **埋点** `POST /api/sys/analytics/event`、`/api/sys/analytics/page-view`

---

## 三、分层策略：钱花在哪一层

一句话原则：**数据对不对，别让浏览器去证明；页面能不能用，才让浏览器去证明。**

| 层 | 手段 | 断言什么 | 条数 | 受 UI 改版影响 | 单条维护成本 |
|---|---|---|---|---|---|
| **L1 契约层** | `request` 上下文直连 `/api`，不走浏览器 | HTTP 200 / `code=0` / schema 结构 / 字段类型 / 权限 401、403 | ≈48 | 无 | 低（跟契约走） |
| **L1.5 真值层** | L1 + MySQL 直查 | 总数与列表条数、收藏数 ±1、占比合计 100%、ROI 可复算 | 并入 L1 | 无 | 低（SQL 稳定） |
| **L2 混合层** | Playwright 驱动 UI，`page.on('response')` 旁路抓报文 | 点击后接口是否发出、公共属性是否齐全、跳转 URL 是否正确、状态是否持久 | ≈46 | 中（选择器） | 中 |
| **L3 表现层** | 截图基线 / 下载文件校验 / OCR | 科小创形象与气泡不遮挡、PDF/Excel 可打开、卡片字段视觉完整 | ≈6 | 高 | 高（易抖动） |

为什么不把 100 条全做成 UI：
- 纯 UI 断言同样的业务规则，执行时间 ×3～5、失败噪音 ×3、改版返工率最高；
- 反过来，L1 层能在 3 分钟内把"13 个 AI 能力 + 6 条分流接口"全跑一遍，这是每天都能跑的回归底座。

---

## 四、分工（这一节是本方案的核心）

### 4.1 Playwright 做什么 —— 只做"事实采集"和"真实交互"

| 能力 | 用在哪 |
|---|---|
| 真实登录态（`storageState` 复用，登录一次全量复用） | 所有 L2/L3 用例 |
| 真实交互：点击、输入、滚动、文件上传、下载、弹窗确认 | 埋点触发、分流弹窗、卡片流"查看更多" |
| 网络旁路：`page.on('response')` / `route` 抓 `/api/**` 的请求体、状态码、响应体、耗时 | 埋点断言（28 条的主通道）、接口成功响应 |
| 自动等待、重试、并行 worker | 降低 flaky，缩短 Full 回归时长 |
| trace / video / 截图 / HAR | 失败留证，我据此定性 |
| 报告：json + html + junit | 给你看结论，给 CI 看退出码 |

### 4.2 我做什么 —— 负责"判断对错"和"让脚本可维护"

| 职责 | 具体动作 |
|---|---|
| 需求→用例 | 读 docx 与源码，产出/维护用例表，用例编号 ↔ 需求条款双向绑定（改需求能定位到用例） |
| 断言设计 | 把"数据正确"翻译成可执行断言：契约 schema、计数守恒、关系增减、DB 真值、权限矩阵 |
| 写代码 | Page Object、fixture、造数/清理脚本、契约断言库（复用 `contracts/*.json`） |
| 执行与定性 | 跑 CLI，读 trace/网络日志，把每条失败归为 4 类：**真 bug / 实现缺口 / 用例失效 / 数据缺失** |
| 变更响应 | 新需求来了：需求 diff → 用例 diff（先给你确认）→ 契约 diff → 只改对应断言文件 |
| 出报告 | 通过/失败/跳过 + 失败定性 + 复现步骤 + 报文片段 + trace 链接 |

### 4.3 双方都不做什么（避免职责错配）

- **Playwright 不判断业务对错**：它只提供事实（响应体、DOM 状态、下载文件），判定规则由我写死，不靠模型临场发挥。
- **我不做不可复现的"随手点"**：探索性验证归我一次性做，结论沉淀成脚本交给 Playwright 固化。
- **造数不走 UI**：数据准备走 API/SQL，UI 只验证读路径与写操作的端到端效果。

---

## 五、三页面测试矩阵

| 页面 | 路由 | L1 接口断言 | L2 混合断言 | L3 表现 |
|---|---|---|---|---|
| **AI助手** | `/aiassitant` | 13 个能力码命中/不命中（固定句式整句匹配、120 字上限、归一化）、无入口能力的手工触发、`feedback` 落库、`image/generate` | 卡片流默认 4 条、五种排序顺序可复核、收藏 ±1 持久、气泡带入提示词、`ai_ask_click`/`ai_rec_click` 属性齐全 | 科小创形象与气泡不遮挡输入区 |
| **成果集市** | `/achievementfair`、`/detail/:id` | `market/top` 分页与总数、`toggleCollect/toggleLike` 幂等与计数、`evaluation` 结构 | 我要应用→意向弹窗→分流跳转 URL 带 tradeType、详情 Tab 切换、15 条埋点 | 卡片封面/角标/评分完整 |
| **成果推广** | `/promotionManage`、`/promotionManage/detail` | `queryActivitiesByTheme`、`queryActivityNavigationTree`、`comment/getCommentPage` 结构与分页 | 点赞/点踩状态、评论发表、换一批、申报入口、11 条埋点 | 详情首屏布局 |

数量分配（按现有 100 条口径）：L1 ≈48（AI 能力 38 + 通用触发 10）、L2 ≈46（卡片流 12 + 集市分流 6 + 埋点 28）、L3 ≈6。

---

## 六、回归与新需求：怎么不失控

**用例身份稳定**：`AI-xx` / `FAIR-xx` / `TRK-xx` 编号不变，注释里写需求条款号。需求改了，我按条款号反查受影响用例。

**三档回归（时间可控）**

| 档 | 范围 | 时长目标 | 触发时机 |
|---|---|---|---|
| smoke | 20 条，三页面各 6～7 条关键路径 | ≤10 min | 每次提交 / 每日早会前 |
| p0 | 48 条 P0 | ≤40 min | 每日 |
| full | 100 条 + 视觉基线 | ≤2.5 h | 发版前 / 夜间 |

**新需求接入流程**：需求 diff → 我出"用例 diff 表"给你确认 → 契约/断言 diff → 新增用例（只加不改旧）→ 旧用例全量回归。

**契约漂移即报警**：`contract.json` / `schema.json` 变化时，单独一个 `contract-drift` 用例失败并写明"契约变了"，而不是散落的 20 条用例一起红。

**失败分类固定四类**，报告里强制标注，避免"红了就重跑"掩盖真 bug。

---

## 七、维护成本：能不能控住

量化预期：100 条用例 → 断言文件 ≈15 个（按页面/能力聚合）、Page Object 3 个、造数脚本 4 个。**改一次版预计只动 1～3 个文件，而不是 100 条脚本。**

五个降本杠杆，按投入产出排序：

1. **把 48 条沉到 L1 接口层** —— 这批永不受 UI 改版影响，是成本控制的决定性一招。
2. **前端加 `data-testid`（强烈建议）** —— 三个页面约 40 个锚点，前端半天工作量；选择器失效率从"每次改版必挂"降到"几乎不失效"。这是全案投入产出最高的一件事。
3. **选择器集中到 Page Object** —— 即使没 testid，改版也只改单点。
4. **契约 schema 断言替代逐字段硬编码** —— 字段增删不炸，只在校验处报一条。
5. **数据自造自清** —— 唯一前缀 + `afterAll` 清理，避免脏数据造成偶发失败（偶发失败是自动化最大的隐性成本）。

**结论：可控**，但成立条件是三条底线：① 接受 UI 层只覆盖约 46 条关键路径，不追求全量 UI 化；② 前端配合加 testid；③ 埋点事件名以代码为准（文档名与代码名不一致，需数据侧确认）。

---

## 八、工程结构

```
qa-automation/
  playwright.config.ts        # 3 projects: api(L1) / ui(L2) / visual(L3)
  src/
    api/                      # 接口层封装，request 上下文，不启浏览器
    pages/                    # Page Object × 3（选择器唯一收敛点）
    fixtures/                 # 登录态、造数、清理、网络录制
    assertions/               # 契约断言（读取 backen/contracts/*.json）
    data/                     # 测试数据与唯一前缀
  tests/
    ai/  market/  promotion/  # 按页面组织
    smoke/
  docs/                       # 方案、用例、报告
  reports/                    # json/html/junit + trace（git 忽略）
```

---

## 九、里程碑

| 阶段 | 内容 | 预估 | 产出 |
|---|---|---|---|
| M0 | 工程骨架 + 登录态打通 + 1 条 smoke 跑通 | 0.5 天 | 能跑通的最小闭环 |
| M1 | L1 接口层 48 条 | 1 天 | **第一份"接口是否成功响应"报告** |
| M2 | L2 混合层 46 条（三页面关键路径 + 埋点） | 1.5 天 | UI + 埋点验收报告 |
| M3 | L3 视觉/文件 + 三档回归脚本化 | 1 天 | full 回归可一键执行 |
| M4 | 常驻：smoke 进 CI、日报、缺陷单模板 | 持续 | 可交付给团队的资产 |

---

## 十、待确认（阻塞项）

1. **测试账号密码**：库内已确认 `liuyy`、`1111`、`xhx2`、`admin` 四个账号存在且启用，但密码未知。
2. **验证码通道**（决定能否无人值守）：读测试环境 Redis 取码 / 后端加测试白名单 / 人工登录后复用 token。
3. **成果推广页范围**：按"埋点 + 可用性"验收是否可以。
4. **是否推动前端加 `data-testid`**：直接决定长期维护成本。
