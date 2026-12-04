/**
 * 用「带 openpyxl 的 Python」执行用例表脚本。
 *
 * 为什么需要这个壳：npm 脚本里的 `python` 在 Windows 上可能是精简运行时，
 * 直接写 `python scripts/case-table/build_xlsx.py` 会 ModuleNotFoundError。
 * 这里统一探测解释器，和 qa:check 用同一套规则。
 *
 * 用法：node scripts/py-run.mjs scripts/case-table/build_xlsx.py [args...]
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runPython } from './lib/python.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [script, ...args] = process.argv.slice(2)
if (!script) {
  console.error('用法：node scripts/py-run.mjs <python脚本> [args...]')
  process.exit(2)
}
try {
  process.exit(runPython(path.resolve(ROOT, script), args))
} catch (e) {
  console.error(String(e.message || e))
  process.exit(2)
}
