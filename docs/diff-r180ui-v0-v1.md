# 1.8.0 需求用例 @r180ui · V0 与 V1 逐条对照

- 基线（V0（1.8.0 本地））：`reports/runs/20261201-021639/results.json`，30 条
- 对照（V1（8861））：`reports/runs/20261130-094003/results.json`，30 条

## 判定口径

- **回归**：V0 通过、V1 未通过——这是唯一需要按缺陷推进的组合；
- V1 已修复/改进：V0 未通过、V1 通过——1.8.1 修好了 1.8.0 的问题，不算回归；
- 一致失败：两版都失败——既有缺口，需产品裁决而非回归单；
- 有跳过：任一版本跳过即不判。

## 结论

**未发现「V0 通过 → V1 未通过」的回归项。**

| 判定 | 条数 |
|---|---|
| 一致失败（既有缺口，非本版引入） | 11 |
| 一致通过 | 8 |
| 环境不可判（V0 缺依赖，不计回归） | 6 |
| 未判（有跳过） | 3 |
| 1.8.1 新增能力（V0 无此项） | 2 |

## 明细

| 用例 | V0（1.8.0 本地） | V1（8861） | 判定 |
|---|---|---|---|
| AIA-B01 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B02 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B03 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B04 | 失败 | 通过 | 环境不可判（V0 缺依赖，不计回归） |
| AIA-B05 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B06 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B07 | 失败 | 通过 | 环境不可判（V0 缺依赖，不计回归） |
| AIA-B08 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B09 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B10 | 失败 | 通过 | 环境不可判（V0 缺依赖，不计回归） |
| AIA-B11 | 失败 | 通过 | 环境不可判（V0 缺依赖，不计回归） |
| AIA-B12 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B13 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B14 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| AIA-B15 | 失败 | 通过 | 环境不可判（V0 缺依赖，不计回归） |
| AIA-B16 | 失败 | 通过 | 环境不可判（V0 缺依赖，不计回归） |
| AIA-B17 | 已知失败 | 已知失败 | 一致失败（既有缺口，非本版引入） |
| MKT-01 | 通过 | 通过 | 一致通过 |
| MKT-02 | 失败 | 通过 | 1.8.1 新增能力（V0 无此项） |
| MKT-03 | 失败 | 跳过 | 未判（有跳过） |
| MKT-04 | 失败 | 跳过 | 未判（有跳过） |
| MKT-05 | 通过 | 通过 | 一致通过 |
| MKT-06 | 失败 | 通过 | 1.8.1 新增能力（V0 无此项） |
| MKT-07 | 跳过 | 跳过 | 未判（有跳过） |
| MKT-08 | 通过 | 通过 | 一致通过 |
| PRM-01 | 通过 | 通过 | 一致通过 |
| PRM-02 | 通过 | 通过 | 一致通过 |
| PRM-03 | 通过 | 通过 | 一致通过 |
| PRM-04 | 通过 | 通过 | 一致通过 |
| PRM-05 | 通过 | 通过 | 一致通过 |

## 失败原因（便于定为环境还是产品）

| 用例 | 版本 | 报错首行 |
|---|---|---|
| AIA-B01 | V0 | Error: 输入框上方未见查询模式切换 tab（固定指标 / 自由提问） |
| AIA-B01 | V1 | Error: 输入框上方未见查询模式切换 tab（固定指标 / 自由提问） |
| AIA-B02 | V0 | Error: 固定指标表单缺指标下拉 |
| AIA-B02 | V1 | Error: 固定指标表单缺指标下拉 |
| AIA-B03 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B03 | V1 | Error: 数字卡缺同比 |
| AIA-B04 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B05 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B05 | V1 | Error: 明细表缺分页控件 |
| AIA-B06 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B06 | V1 | Error: 结果下方未渲染追问建议 |
| AIA-B07 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B08 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B08 | V1 | Error: 能力标签文案与需求 L27 不一致 |
| AIA-B09 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B09 | V1 | Error: 下钻后未追加明细消息 |
| AIA-B10 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B11 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B12 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B12 | V1 | Error: 卡片默认条数与需求（4 条）不一致 |
| AIA-B13 | V0 | Error: 首页缺引导语 |
| AIA-B13 | V1 | Error: 引导语文案与需求 L44 不一致 |
| AIA-B14 | V0 | Error: 首页能力卡数量与需求（三项能力）不一致 |
| AIA-B14 | V1 | Error: 首页能力卡缺「常用」标记 |
| AIA-B15 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B16 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B17 | V0 | TimeoutError: locator.fill: Timeout 20000ms exceeded. |
| AIA-B17 | V1 | Error: 无对话摘要抽屉入口 |
| MKT-02 | V0 | Error: 弹窗未提示跨地市转化 |
| MKT-03 | V0 | TimeoutError: page.waitForResponse: Timeout 20000ms exceeded while waiting for event "response" |
| MKT-04 | V0 | TimeoutError: page.waitForResponse: Timeout 20000ms exceeded while waiting for event "response" |
| MKT-06 | V0 | Error: 查看报价弹窗未带跨地市二选一 |
