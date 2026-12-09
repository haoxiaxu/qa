import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const RUNTIME_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** Resolve the npm-managed launcher, including its native optional dependency on each OS. */
export function resolveCodex(env = process.env, root = RUNTIME_ROOT) {
  if (String(env.CODEX_BIN || '').trim()) return { cmd: env.CODEX_BIN, pre: [], source: 'override' }
  const launcher = path.join(root, 'node_modules/@openai/codex/bin/codex.js')
  if (!fs.existsSync(launcher)) throw new Error('缺少项目 AI 执行器；请先运行 npm run qa:init（不需要全局安装 Codex CLI）')
  return { cmd: process.execPath, pre: [launcher], source: 'project', home: path.join(root, '.runtime/codex') }
}

/**
 * Codex refuses to load project-provided configuration (our MCP server and model
 * provider) until the project is trusted. `codex exec --trust` records that decision
 * inside CODEX_HOME — which this project keeps under `.runtime/codex`, so the user's
 * own `~/.codex/config.toml` is never touched and the record travels with the project.
 *
 * `--ignore-user-config` cannot be used at run time: it discards this very file,
 * including the trust record and the provider, so the MCP server would silently
 * never load. Trust is granted once by `qa:init`; runs only read it.
 */
export function codexHome(root = RUNTIME_ROOT) {
  return path.join(root, '.runtime/codex')
}

export function trustRecordFile(root = RUNTIME_ROOT) {
  return path.join(codexHome(root), 'config.toml')
}

export function isProjectTrusted(root = RUNTIME_ROOT) {
  const file = trustRecordFile(root)
  if (!fs.existsSync(file)) return false
  const key = `[projects.'${root.toLowerCase()}']`
  const text = fs.readFileSync(file, 'utf8')
  const block = text.split(/\r?\n(?=\[)/).find((section) => section.trim().toLowerCase().startsWith(key))
  return Boolean(block && /trust_level\s*=\s*"trusted"/.test(block))
}

export function runtimeEnvironment(env = process.env, root = RUNTIME_ROOT) {
  return { ...env,
    CODEX_HOME: codexHome(root),
    PLAYWRIGHT_BROWSERS_PATH: env.PLAYWRIGHT_BROWSERS_PATH || path.join(root, '.runtime/browsers'),
    npm_config_cache: path.join(root, '.npm-cache'), PIP_CACHE_DIR: path.join(root, '.runtime/pip-cache'),
    PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1'
  }
}
