import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const QA_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
export const WEB_ROOT = path.resolve(QA_ROOT, '../v1.8.2/web')
export const SERVER_ROOT = path.resolve(QA_ROOT, '../v1.8.2/server')

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

export function writeJson(file, value) {
  ensureDir(path.dirname(file))
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
  return file
}

export function writeText(file, value) {
  ensureDir(path.dirname(file))
  fs.writeFileSync(file, value)
  return file
}

export function exists(target) {
  return fs.existsSync(target)
}

/** 单次运行目录名：本地时间、秒级，便于人读，不参与任何跨机器排序。 */
export function runId(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

export function runDir(id) {
  return path.join(QA_ROOT, 'reports/site', id)
}

/** 站点资产统一落在 config/site；报告落在 reports/site。 */
export function siteConfigDir() {
  return path.join(QA_ROOT, 'config/site')
}

export function argValues(argv = process.argv.slice(2)) {
  const flags = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const next = argv[index + 1]
    const value = next && !next.startsWith('--') ? argv[++index] : true
    flags.set(token.slice(2), value)
  }
  return flags
}

export function loadEnv(env = process.env) {
  const file = path.join(QA_ROOT, '.env')
  if (!fs.existsSync(file)) return { ...env }
  const parsed = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line.trim())
    if (!match) continue
    let value = match[2]
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    parsed[match[1]] = value
  }
  return { ...parsed, ...env }
}

export function requireEnv(env, key) {
  const value = String(env[key] || '').trim()
  if (!value) throw new Error(`.env 缺少 ${key}`)
  return value
}

export function relative(target) {
  return path.relative(QA_ROOT, target).split(path.sep).join('/')
}
