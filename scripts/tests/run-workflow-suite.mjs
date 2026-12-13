/**
 * check:workflow 的统一入口。
 *
 * 保留原有 workflow.test.mjs；U1～U9 的测试文件按「存在才纳入」处理，
 * 这样任意一个单元尚未合并时入口不会因为文件缺失而失败，也不会删旧测试。
 * 需要额外文件时只用命令行追加，不改这里的约定。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const REQUIRED_FILES = ['scripts/tests/workflow.test.mjs']
export const UNIT_FILES = [
  'scripts/tests/u1-design-matrix.test.mjs',
  'scripts/tests/u2-design-review.test.mjs',
  'scripts/tests/u3-roles.test.mjs',
  'scripts/tests/u4-data-preflight.test.mjs',
  'scripts/tests/u5-attribution.test.mjs',
  'scripts/tests/u6-actual-backfill.test.mjs',
  'scripts/tests/u7-oracles.test.mjs',
  'scripts/tests/u8-mode-router.test.mjs',
  'scripts/tests/u9-metrics.test.mjs'
]

export function suiteFiles(root = ROOT) {
  const required = REQUIRED_FILES.filter((file) => fs.existsSync(path.join(root, file)))
  const optional = UNIT_FILES.filter((file) => fs.existsSync(path.join(root, file)))
  return [...required, ...optional]
}

function main() {
  const files = suiteFiles()
  if (!files.length) {
    console.error('check:workflow 没有找到任何测试文件')
    process.exit(1)
  }
  console.log(`[check:workflow] ${files.length} 个测试文件：${files.map((f) => path.basename(f)).join('、')}`)
  // 串行执行：工作流测试会用 repairBaseline 监视仓库文件变化，并行跑其他测试时
  // openpyxl 等临时文件会落进仓库根目录，被误判成「AI 修改了不允许的文件」。
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files],
    { cwd: ROOT, stdio: 'inherit', windowsHide: true })
  process.exit(result.status ?? 1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
