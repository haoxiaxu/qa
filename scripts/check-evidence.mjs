/**
 * 校验一份 Playwright JSON 报告里的附件是否都存在。
 *
 * 用法：
 *   node scripts/check-evidence.mjs                         # 默认取 reports/runs 下最新批次
 *   node scripts/check-evidence.mjs reports/runs/<id>/results.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function expectedTests() {
  try {
    const known = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'known-failures.json'), 'utf8'))
    return Number(known.expectedTests || 0)
  } catch {
    return 0
  }
}

function latestBatchReport() {
  const runsDir = path.join(ROOT, 'reports', 'runs')
  if (!fs.existsSync(runsDir)) return null
  const ids = fs
    .readdirSync(runsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{8}-\d{6}$/.test(d.name))
    .map((d) => d.name)
    .sort()
    .reverse()
  const min = expectedTests()
  if (min) {
    for (const id of ids) {
      const manifestPath = path.join(runsDir, id, 'manifest.json')
      if (!fs.existsSync(manifestPath)) continue
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
        if (Number(manifest.discovered || 0) >= min) return path.join(runsDir, id, 'results.json')
      } catch {
        /* 跳过损坏的批次 */
      }
    }
  }
  return ids.length ? path.join(runsDir, ids[0], 'results.json') : null
}

const target =
  process.argv[2] ||
  latestBatchReport() ||
  path.join(ROOT, 'reports', 'results.json')

if (!fs.existsSync(target)) {
  console.error(`结果文件不存在：${target}`)
  process.exit(1)
}

const data = JSON.parse(fs.readFileSync(target, 'utf8'))
const attachments = []

function walk(suites) {
  for (const suite of suites || []) {
    for (const spec of suite.specs || []) {
      for (const test of spec.tests || []) {
        for (const result of test.results || []) {
          for (const a of result.attachments || []) if (a.path) attachments.push(a.path)
        }
      }
    }
    walk(suite.suites)
  }
}

walk(data.suites)
const missing = attachments.filter((p) => !fs.existsSync(path.isAbsolute(p) ? p : path.join(ROOT, p)))

console.log(`结果文件：${target}`)
console.log(`附件：${attachments.length} 个，缺失：${missing.length} 个`)
for (const p of missing) console.error(`  - ${p}`)
process.exit(missing.length ? 1 : 0)
