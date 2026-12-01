/**
 * 登记表取值域一次性迁移（M-02 的前置动作）。
 *
 * 背景：case-registry.json 的 result / execution 三个字段长期手工维护，取值混杂：
 *   result:    PASS 74 / FAIL 16 / 挂起 15 / 未执行 51 / N/A 3
 *   execution: 已执行 89 / 未执行 18 / 已执行（红）1 / 已实现待执行 51
 * 门禁与报告无法对这些中文状态做任何机器判断，也无法与批次结果对齐。
 *
 * 本脚本只做「词表归一」，不改变任何一条用例的实际结论：
 *   挂起 → SKIP，未执行 / 已实现待执行 → NOT_RUN（结论由 result 字段表达）
 *   已执行 / 已执行（红） → manual-legacy（曾经手工执行过，但没有批次号可考；
 *     写成 NOT_RUN 等于谎称「没跑过」，写成假批次号又不可追溯，故用显式标记）
 *
 * 之后这三个字段的唯一写入者是 scripts/sync-registry.mjs（批次跑完自动回填）。
 * 迁移前文件备份到 archive/migrations/，可重跑（幂等）。
 *
 * 用法：node scripts/migrations/registry-result-domain.mjs [--dry-run]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const REGISTRY = path.join(ROOT, 'docs', 'case-registry.json')
const BACKUP_DIR = path.join(ROOT, 'archive', 'migrations')

/** result 旧值 → 语义值 */
const RESULT_MAP = {
  挂起: 'SKIP',
  未执行: 'NOT_RUN',
  已实现待执行: 'NOT_RUN',
  'N/A': 'N/A'
}
const VALID_RESULT = new Set(['PASS', 'FAIL', 'SKIP', 'NOT_RUN', 'N/A'])
/** execution 旧值 → 统一值：手工执行过的标 manual-legacy，没跑过的标 NOT_RUN */
const EXEC_MAP = {
  已执行: 'manual-legacy',
  '已执行（红）': 'manual-legacy',
  未执行: 'NOT_RUN',
  已实现待执行: 'NOT_RUN'
}

const dryRun = process.argv.includes('--dry-run')

const registry = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'))
const cases = registry.cases || []
const stats = { result: {}, execution: {} }

for (const c of cases) {
  const r = String(c.result || '').trim()
  if (!VALID_RESULT.has(r) && RESULT_MAP[r]) {
    stats.result[`${r} → ${RESULT_MAP[r]}`] = (stats.result[`${r} → ${RESULT_MAP[r]}`] || 0) + 1
    c.result = RESULT_MAP[r]
  }
  const e = String(c.execution || '').trim()
  if (EXEC_MAP[e] && e !== EXEC_MAP[e]) {
    stats.execution[`${e} → ${EXEC_MAP[e]}`] = (stats.execution[`${e} → ${EXEC_MAP[e]}`] || 0) + 1
    c.execution = EXEC_MAP[e]
  }
}

console.log(`登记表 ${cases.length} 条`)
for (const [k, v] of Object.entries(stats.result)) console.log(`  result  ${k}：${v} 条`)
for (const [k, v] of Object.entries(stats.execution)) console.log(`  execution  ${k}：${v} 条`)

const changed = Object.keys(stats.result).length + Object.keys(stats.execution).length
if (!changed) {
  console.log('✓ 无需迁移')
  process.exit(0)
}
if (dryRun) {
  console.log('（--dry-run：未写入）')
  process.exit(0)
}

fs.mkdirSync(BACKUP_DIR, { recursive: true })
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')
const backup = path.join(BACKUP_DIR, `registry-before-domain-${stamp}.json`)
fs.writeFileSync(backup, JSON.stringify({ cases }, null, 2) + '\n', 'utf8')
fs.writeFileSync(REGISTRY, JSON.stringify(registry, null, 2) + '\n', 'utf8')
console.log(`✓ 已写入 ${path.relative(ROOT, REGISTRY)}（备份 ${path.relative(ROOT, backup)}）`)
