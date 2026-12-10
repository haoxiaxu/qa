/**
 * 安装官方 Playwright 定义（Planner / Generator / Healer），再追加仓库契约。
 *
 * 定位：这三个 Agent 是**可选的辅助开发工具**，不参与正式测试生产流程。
 * 正式入口是 qa:start / qa:continue / qa:revise，AI 阶段走 DeepSeek 直连，
 * 失败自动修复只走 Diagnosis Engine + directRepair。
 *
 * 用法：
 *   node scripts/agents/install.mjs                    # Planner + Generator（默认，兼容旧行为）
 *   node scripts/agents/install.mjs --with-healer      # 三个都装（兼容旧参数）
 *   node scripts/agents/install.mjs --only healer      # 只装一个角色
 *   node scripts/agents/install.mjs --only planner,generator
 *   node scripts/agents/install.mjs --output <目录>     # 装到工程内指定目录
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ROLES = ['planner', 'generator', 'healer']
const args = process.argv.slice(2)
const outputIndex = args.indexOf('--output')
const outputRoot = outputIndex < 0 ? ROOT : path.resolve(ROOT, args[outputIndex + 1] || '')
const outputRelative = path.relative(ROOT, outputRoot)
if (outputRelative.startsWith('..') || path.isAbsolute(outputRelative)) throw new Error('--output 必须在工程目录内')
fs.mkdirSync(outputRoot, { recursive: true })

function selectedRoles() {
  const picked = new Set()
  const onlyIndex = args.indexOf('--only')
  if (onlyIndex >= 0) {
    const value = String(args[onlyIndex + 1] || '').trim()
    if (!value) throw new Error('--only 需要角色：planner / generator / healer，可逗号分隔')
    for (const role of value.split(',').map((item) => item.trim()).filter(Boolean)) {
      if (!ROLES.includes(role)) throw new Error(`未知角色 ${role}；可选：${ROLES.join(' / ')}`)
      picked.add(role)
    }
  }
  // 旧参数与默认值：不带 --only 时保持原行为，避免既有脚本和文档失效。
  if (args.includes('--with-healer')) ROLES.forEach((role) => picked.add(role))
  else if (!picked.size) ['planner', 'generator'].forEach((role) => picked.add(role))
  return ROLES.filter((role) => picked.has(role))
}

const selected = selectedRoles()
const backup = path.join(ROOT, 'reports/agents/install', new Date().toISOString().replace(/[:.]/g, '-'))
const destination = path.join(outputRoot, '.codex/agents')
const names = ROLES.map((role) => `playwright_test_${role}`)
const preserve = (file, name) => {
  fs.mkdirSync(backup, { recursive: true })
  if (fs.existsSync(file)) fs.renameSync(file, path.join(backup, name))
}
for (const name of names) {
  const file = path.join(destination, name + '.toml')
  if (fs.existsSync(file)) {
    fs.mkdirSync(backup, { recursive: true })
    fs.copyFileSync(file, path.join(backup, name + '.toml'))
  }
}
const result = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/playwright/cli.js'), 'init-agents', '--loop=codex', '--config', path.join(ROOT, 'playwright.agents.config.ts'), '--project', 'agents'], { cwd: outputRoot, stdio: 'inherit', windowsHide: true, env: { ...process.env, PW_STATIC: '1' } })
if (result.status !== 0) process.exit(result.status ?? 1)
for (const name of names) {
  const file = path.join(destination, name + '.toml')
  const role = name.replace('playwright_test_', '')
  if (!selected.includes(role)) {
    // 未选中的角色不激活：把官方生成的原始定义放进备份，需要时用 --only 重新装。
    preserve(file, name + '.generated.toml')
    continue
  }
  let content = fs.readFileSync(file, 'utf8')
  const policy = fs.readFileSync(path.join(ROOT, 'agents/policies', role + '.md'), 'utf8')
  const marker = 'developer_instructions = """'
  if (!content.includes(marker)) throw new Error('Playwright agent TOML 格式发生变化，请更新安装器')
  content = content.replace(marker, marker + '\n' + policy.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '\n\n')
  // Use the installed CLI and absolute config, independent of the agent's current directory.
  content = content.replace(/^command = .*$/m, `command = ${JSON.stringify(process.execPath)}`)
  content = content.replace(/^args = .*$/m, `args = ${JSON.stringify([path.join(ROOT, 'node_modules/playwright/cli.js'), 'run-test-mcp-server', '--config', path.join(ROOT, 'playwright.agents.config.ts')])}`)
  content += `\nenv = { DOTENV_CONFIG_PATH = ${JSON.stringify(path.join(ROOT, '.env'))} }\n`
  fs.writeFileSync(file, content, 'utf8')
}
const labels = selected.map((role) => role[0].toUpperCase() + role.slice(1)).join(' / ')
console.log(`已安装 ${labels}（可选辅助开发工具）；新增定义需要重新载入项目。`)
if (!selected.includes('healer')) console.log('Healer 未安装：它默认不参与正式流程，需要时用 --only healer 单独安装。')
console.log('正式流程只走 npm run qa:start / qa:continue / qa:revise，不会启动这些 Agent。')
console.log('辅助开发任务包：npm run agents:plan -- --task <工作流任务号>')
