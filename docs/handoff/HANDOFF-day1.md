# HANDOFF · 全站测试 Day 1 / Day 1.5 整改

- 分支：`feat/site-inventory`
- 基线提交：`018daa7 feat(site): 接通火山方舟并完成 5 条冒烟`
- 整改时间：2026-12-14
- 当前状态：Day 1.5 整改代码与测试已落地，工作区改动尚未提交。
- 结论：**请求安全、巡检准确性、路由注册表、门禁交接四类问题已修复；`site:policy:test`、`site:guard:test`、`site:typecheck`、`site:scan` 全部通过，`site:day1` 门禁通过。Day 2 可以开始，但 26 条动态路由仍缺真实样本，全量巡检中会如实记 BLOCKED。**

## 一、修正后的基线数字

旧版 HANDOFF 中的 `detail 35 / form 23 / custom 14`、`allowPost 83 / denyGet 2 / suspectGet 4`、`5 条冒烟 4 PASS / 1 BLOCKED` 均已过时，以下为当前可复核结果。

```
node scripts/site/scan-routes.mjs
total 108 = 106 业务页面 + 2 布局容器
web 17 = 16 页面 + 1 布局；platform 91 = 90 页面 + 1 布局
distinctComponents 95；dynamic 26
list 32 / detail 26 / form 32 / dashboard 2 / custom 14
CommonTable 36；SearchForm 25；两者都有 23
```

```
node scripts/site/scan-apis.mjs
frontendApis 426；backendEndpoints 503；matched 395；httpMismatch 0
get 97；post 323；dangerGets 4；suspectGets 2；readPosts 102
pagesWithApis 60；pagesWithoutApis 46
```

```
node scripts/site/audit-writes.mjs
allowGet 85；allowPost 94；denyGet 4；suspectGet 2；writePost 227
manualExceptions：get 0 / post 1（/api/approval/todo）
addViewCount：write（不在 allow.get / allow.post）
websocket：found false
```

- 危险 GET 4 条：`cancelTopActivity`、`sso/login`、`deleteProgress`、`emailAccess`。
- 待人工确认 GET 2 条：`/api/sys/market/top`、`/api/sys/market/addOutcomeStatistic`。
- 路由核心基线仍为 **106 / 95 / 26**；`route-baseline.json` 的内部类型分布已同步为本次扫描结果，避免文件自身数字与现状矛盾。

## 二、Day 1.5 逐项修复

| 问题 | 修复 | 对应验证 |
| --- | --- | --- |
| 未知 GET 默认放行 | `classify.mjs` 改为读/写词元分级：URL 尾段命中硬写词直接 danger；动作位是读动词才 read；动作位软写词记 suspect；其余默认 suspect | `site-policy.test.mjs` 未知 GET 拦截 |
| `addViewCount` 因 `count` 尾词被判只读 | 写语义判断先于只读名词判断，`addViewCount` 明确归 write | 单测 + `site:audit` 输出 `addViewCount: write` |
| 旧策略永久续期 | 新增 `policy-build.mjs`：每次从当前 API 全量重建，不读取旧 allow/deny；`staleEntries` 只用于报告失效授权 | 单测「旧白名单不能残留失效授权」 |
| 同源 `document` / `other` 被当静态资源放行 | 静态资源仅允许 script/stylesheet/image/font/media/manifest/texttrack；document 仅允许 GET/HEAD 顶层导航；iframe document 记 `document-not-navigation`；`other` 记 `unknown-other` | guard-order 拦截 iframe document / other |
| POST 文档导航未拦截 | 写方法的 document 请求一律记 `post-navigation` 并拦截 | guard-order POST 表单导航拦截 |
| 人工例外分散 | 仅从 `request-policy.override.json` 合并，matcher 标记 `manual-override` | 单测人工例外标记 |
| WebSocket 未审计 | `policy-guard.mjs` 用 `context.routeWebSocket(/.*/)` 关闭全部 WS 并记 `websocket-blocked`；源码扫描 `new WebSocket/socket.io/SockJS/EventSource/text/event-stream` | `site:audit` 源码扫描 found:false；运行期计数 |
| 无运行期请求统计 | 守卫返回 `stats`：allowed / blocked / allowedWrites / blockedWrites / unknown / byReason / byMethod | guard-order 统计断言 |
| 主查询监听晚于 `page.goto` | `inspect-route.ts` 在 `page.goto` 前建立 `waitForResponse` 并立即挂 `.catch` | route-runner「导航期间发出仍能捕获」 |
| 未配置主查询与未观察到混淆 | 新增 `mainQueryState`：`not-configured / observed / not-observed / blocked`；前两者分别 WARN 并给出不同原因 | route-runner 两状态用例 |
| 超时任务污染下一条路由 | 每条路由独立 `context.newPage()`；`finally` 先 `page.off` 再 5s 限时 `page.close()`；DOM 计数与截图均带 deadline | route-runner 超时隔离用例 |
| 未记录最终 URL / 标题 / 登录重定向 | 结果增加 `finalUrl`、`pageTitle`、`loginRedirect`；登录 URL 或 `redirect=` 判 BLOCKED | route-runner 登录重定向用例 |
| 自定义页面仅凭文本长度 PASS | custom 仅有文本、无表格/表单/画布/详情块时 WARN；登录重定向优先 BLOCKED | `site-judge.test.mjs` |
| 动态编辑页误归详情页 | 动态路由名称含 add/edit/create/update 且存在 `elForm` 时归 form；9 条编辑页已归 form | 路由单测断言 9 条 form |
| `meta.title` 提取失败 | `route-parse.mjs` 在原始文本中定位 `meta:` 后的 `{`，解析顶层字段；不再先抹掉对象 | 路由单测断言 title 非空 |
| 生成文件带本机绝对路径 | `scan-routes.mjs` / `scan-apis.mjs` 落盘剥离 `componentFile`，只保留 QA_ROOT 相对 `component` | 路由单测无绝对路径 |
| `site:day1` 不拦失败步骤 | 所有必需步骤退出码写入 `gate.reasons`；新增 `site:typecheck`；校验 106/95/26、admin/viewer 身份、viewer 菜单 count、roleDivergence、BASE_URL | `site:day1` 实跑 exit 0 |
| `site:smoke` 用前五条冒充代表路由 | 改为读取 `config/site/smoke-routes.json` 的人工清单；路由不在 `pages.json` 直接失败 | 本次冒烟按 5 条人工路由执行 |
| 普通用户零菜单被记 null | `env-check.mjs` 的 `countMenu` 把成功响应且 `data` 为空记 0；结构无法识别才返回 null | 新增 `site-env.test.mjs` 5 条 |

## 三、测试与门禁结果

| 命令 | 结果 |
| --- | --- |
| `npm run site:policy:test` | 32 tests / 32 pass / 0 fail，exit 0 |
| `npm run site:guard:test` | 5 tests / 5 pass / 0 fail，exit 0 |
| `npm run site:typecheck` | exit 0 |
| `npm run site:scan` | 106 页面 / 95 组件 / 26 动态，exit 0 |
| `npm run site:audit` | allowGet 85 / allowPost 94 / denyGet 4 / suspectGet 2，exit 0 |
| `npm run site:day1` | 7 个必需步骤全部 exit 0，gate passed，exit 0 |
| `npm run site:smoke` | 采集器 exit 0；5 条人工路由结果 2 PASS / 2 WARN / 1 FAIL |

`site:guard:test` 覆盖 5 条集成用例：站点守卫顺序与纵深、主查询导航期间捕获、登录重定向、超时隔离、未配置/未观察区分。`site:policy:test` 同时覆盖未知 GET/POST、已知只读 POST、POST 表单导航、document 顶层/iframe、other、运行期统计、addViewCount、旧授权不续期、人工例外、路由基线与判定器。

本次冒烟明细：

- PASS：`platform.MyManage`（list，主查询 observed）、`platform.AwardAdd`（form，主查询 observed）。
- WARN：`web.Main`、`web.DataGovernance`，均因未配置主查询，按页面结构判定；这是准确性修正后的预期状态，不是回归。
- FAIL：`platform.DetailInfoManage`，文本过短且无详情块，主查询 `queryNewsList` 未观察到响应。该路由 pageType 为 detail，但页面实际可能无数据或分类需复核，先作为待确认项，不直接认定产品缺陷。

## 四、交付文件清单

修改：

```
package.json
scripts/site/audit-writes.mjs
scripts/site/env-check.mjs
scripts/site/lib/classify.mjs
scripts/site/lib/judge.mjs
scripts/site/lib/policy-guard.mjs
scripts/site/lib/request-policy.mjs
scripts/site/lib/route-parse.mjs
scripts/site/scan-apis.mjs
scripts/site/scan-routes.mjs
scripts/site/site-cli.mjs
scripts/tests/site-judge.test.mjs
scripts/tests/site-policy.test.mjs
scripts/tests/site-route-parse.test.mjs
site/lib/judge.ts
site/tests/guard-order.spec.ts
site/tests/inventory.spec.ts
config/site/apis.generated.json
config/site/pages.json
config/site/request-policy.json
config/site/route-baseline.json
config/site/routes.generated.json
```

新增：

```
scripts/site/lib/policy-build.mjs
scripts/tests/site-env.test.mjs
site/lib/inspect-route.ts
site/tests/route-runner.spec.ts
config/site/smoke-routes.json
```

未改动 `scripts/workflow/`、`src/fixtures/`、`src/capabilities/`、`specs/`；`git status` 可复核。未新增 POM 基类、Oracle 注册或 Agent 探索能力，`qa:start → review.xlsx → qa:continue` 工作流保持原样。

## 五、尚未解决的问题

1. **26 条动态路由仍无真实样本**：`sample: null`。Day 2 全量巡检会逐条记 BLOCKED，不会猜 ID，也不会伪造 PASS。需要业务方提供测试环境真实 ID，或授权从现有数据中取样。
2. **`PROVIDER_TOKEN` 缺失**：依赖第三方 provider 的页面按计划记 BLOCKED，不作为产品缺陷。
3. **`platform.DetailInfoManage` 冒烟 FAIL 需人工复核**：确认是页面无数据、路由分类错误，还是详情容器/主查询配置问题；在复核前不调整判定阈值。
4. **`route-baseline.json` 的内部类型分布已更新**：核心比较仍是 106/95/26，类型分布用于报告口径，不参与 gate 拦截。
5. 当前整改改动尚未提交；提交时建议单独一个 `fix(site): ...`，不要与 Day 2 功能混在一起。

## 六、Day 2 是否可开始

**可以开始。** 请求安全策略已重新生成，未知请求默认拦截，`addViewCount` 已归写，旧授权不再续期，Service Worker 仍禁用，WebSocket 未发现且已有运行期拦截；巡检执行器已做到监听先行、超时隔离、登录重定向不误判。106 条全量巡检可以启动。

启动前需明确一条验收口径：26 条无样本动态路由会以 BLOCKED 出现，这是“缺测试数据”，不是“页面失败”。若 Day 2 要求 106 条全部有结论，必须先把 26 条样本补齐；否则 Day 2 的通过率分母应剔除这 26 条，或单独列为待补数据项。

## 七、复现命令

```powershell
cd D:\KEC1.8.2\qa-automation
npm run site:policy:test
npm run site:guard:test
npm run site:typecheck
npm run site:scan
npm run site:audit
npm run site:day1
npm run site:smoke
```

## 八、口径提醒

- 106 是路由条数，不是 106 个独立页面；2 条是布局容器，95 个不同组件。
- PASS 只代表页面挂载、类型容器存在、主查询成功，不代表业务正确。
- 主查询被策略拦截、未配置或未观察到，分别记录，不混为一个 FAIL。
- 本轮未执行 106 条全站巡检，未开发 Day 2 功能，未执行任何新增/编辑/删除/审批写操作。