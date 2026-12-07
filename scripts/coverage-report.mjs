/**
 * 覆盖口径报告：把「设计关联 / 实现 / 执行 / 通过」四个率分开打印。
 *
 * 用法：
 *   node scripts/coverage-report.mjs                    # 打印到终端
 *   node scripts/coverage-report.mjs --version 1.8.1
 *   node scripts/coverage-report.mjs --write            # 另存 docs/coverage-<version>.md
 *   node scripts/coverage-report.mjs --json             # 机器可读
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeCoverage, formatCoverage, coverageMarkdown } from './lib/coverage.mjs'
import { DEFAULT_VERSION, VERSIONS } from '../config/project.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const out = { version: DEFAULT_VERSION, write: false, json: false, quiet: false }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--version') out.version = argv[++i]
    else if (k.startsWith('--version=')) out.version = k.slice('--version='.length)
    else if (k === '--write') out.write = true
    else if (k === '--json') out.json = true
    else if (k === '--quiet') out.quiet = true
    else if (k === '--help' || k === '-h') out.help = true
    else throw new Error(`未知参数：${k}`)
  }
  return out
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('用法: node scripts/coverage-report.mjs [--version x.y.z] [--write] [--json] [--quiet]')
    return 0
  }
  if (!VERSIONS[args.version]) throw new Error(`版本 ${args.version} 未在 config/project.mjs 登记`)
  const cov = computeCoverage({ root: ROOT, version: args.version })

  if (args.json) {
    console.log(JSON.stringify(cov, null, 2))
  } else if (!args.quiet) {
    console.log(formatCoverage(cov))
  }
  if (args.write) {
    const file = path.join(ROOT, 'docs', `coverage-${args.version}.md`)
    fs.writeFileSync(file, coverageMarkdown(cov), 'utf8')
    console.log(`\n已写入 ${path.relative(ROOT, file)}`)
  }
  return 0
}

try {
  process.exit(main())
} catch (err) {
  console.error(`覆盖报告生成失败：${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
