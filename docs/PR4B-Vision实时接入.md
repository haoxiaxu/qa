# 第四阶段遗留关闭：实时 Vision 接入

## 结论

PR 4B 建的证据层此前**只有录制态**：`directEvidenceExtraction` 读 `image-analyses.json`
作为解析结果，从不给 `buildEvidence` 传 `analyze`；没有录制结果时图片一律 `unresolved`，
依赖图片的规则停在 `toConfirm`。本次补上真实视觉模型调用路径，遗留项明确关闭。

## 实现

| 文件 | 作用 |
| --- | --- |
| `scripts/workflow/evidence/vision-client.mjs` | 实时视觉适配器：`visionSettings` / `liveVisionDecision` / `createVisionAnalyze` |
| `scripts/workflow/engine.mjs` | `directEvidenceExtraction` 按开关注入 `analyze`，把实时状态写进 `evidence.json` 的 `vision` 段 |
| `.env.example` | 六个 `QA_VISION_*` 占位项 |
| `scripts/tests/vision-live.test.mjs` | 6 项离线验收（注入 fetch 替身，不触网） |

链路：`image-analyses.json` 有录制结果 → 优先用录制结果；没有 → 若开关开启且能力/密钥/模型齐备，
发起 `chat/completions` 的多模态请求（`image_url` 为 `data:image/...;base64,...`）→
`normalizeImageAnalysis` 校验内容 → `analyzeImage` 最多重试 2 次 → 成功 `analyzed`，
失败/空返回/超时一律 `unresolved` 并写原因。这与 4B「不支持就不发起调用、空返回不算成功」口径一致。

## 开关与安全

- `QA_VISION_LIVE=1` 才开启，**默认关闭**；CI 与离线复现继续走录制态，完全不触网。
- `QA_VISION_MODEL` 必填；能力仍由 `detectImageCapability` 判定，纯文本模型（deepseek-flash 等）
  直接拒绝。未登记但确实支持图片输入的模型可用 `QA_VISION_IMAGE_INPUT=1` 显式声明，
  `=0` 显式拒绝。
- `QA_VISION_BASE_URL` / `QA_VISION_API_KEY` 不填时复用 `DEEPSEEK_BASE_URL` / `DEEPSEEK_API_KEY`；
  URL 不允许带凭据或查询参数。
- 审计文件 `vision-calls.json` 只记 callId、模型、图片 SHA-256、耗时、状态与失败原因，
  **不含 API Key、Token、Cookie 或图片二进制**。测试对审计文件做了字面检查。
- 实时结果仍要经过 `validateEvidenceDocument`、`imageDependencyOf` 与人工证据签署，
  不会绕过 4B 的图片依赖收紧和审批哈希。

## 命令

```bash
# 默认（推荐 CI）：录制态，不触网
npm run qa:start -- --doc <需求.docx>

# 需要实时解析时显式开启（.env 或环境变量）
QA_VISION_LIVE=1 QA_VISION_MODEL=gpt-4o QA_VISION_API_KEY=<key> npm run qa:start -- --doc <需求.docx>
npm run check:vision-live
```

## 验收（6 项，全部离线）

默认关闭 / 缺模型·密钥·能力不调用 / 有视觉模型时真的发起带图片请求且证据 analyzed /
失败退化为 unresolved 且审计留原因 / 工作流证据阶段无录制结果也能 analyzed /
关闭时不发起网络且图片保持 unresolved。

## 边界

实时视觉调用依赖外部模型可用性；模型返回内容仍可能出错，因此 `evidenceRefs.claim`
必须逐字来自解析内容、人工证据签署不能省。本项不替代人工复核，
也不改变「图片依赖规则不能自动 confirmed」的既有约束。
