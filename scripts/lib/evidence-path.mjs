/**
 * 证据根目录的唯一判定（供 src/fixtures/evidence-auto.ts 使用，纯函数便于单测）。
 *
 * 为什么单独抽出来：
 *   直接 `npx playwright test` 时，如果 shell 里残留 `PW_RUN_ID_OFFICIAL=1`，
 *   而 PW_RUN_ID 是本地的 `local-<时间戳>`，旧逻辑会把证据写进
 *   `reports/runs/local-20261203-085313/`——与正式批次目录混在一起，
 *   `check-evidence.mjs` 挑「最新批次」和 gate 扫描都会被污染。
 *
 * 规则：只有「官方标记=1」且「批次号符合 8 位日期-6 位时间」才进 reports/runs/，
 * 其余一律进 reports/local/。批次号里的路径分隔符统一替换为下划线，防止目录穿越。
 */
export const FORMAL_RUN_ID_RE = /^\d{8}-\d{6}$/

export function resolveEvidenceRoot(runId, officialFlag) {
  const raw = String(runId || '').trim() || 'local-unattributed'
  const safe = raw.replace(/[^A-Za-z0-9._-]/g, '_')
  const formal = String(officialFlag || '') === '1' && FORMAL_RUN_ID_RE.test(safe)
  return formal ? `reports/runs/${safe}/evidence` : `reports/local/${safe}/evidence`
}
