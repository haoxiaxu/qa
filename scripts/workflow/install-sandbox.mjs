/**
 * 管理员一次性初始化：安装 Codex Windows 沙箱，让 AI 执行器能够运行命令。
 *
 * 为什么需要提权：Codex 的 Windows 沙箱会创建专用账户（CodexSandboxOffline/Online）、
 * 钱包凭据（.sandbox-secrets）和机器级注册项（HKLM\SOFTWARE\OpenAI\Codex\WindowsSandboxService），
 * 这些都需要管理员权限。没有它，exec_command 会报
 *   sandbox setup marker missing or incompatible -> orchestrator_helper_exit_nonzero。
 *
 * 用法（管理员 PowerShell）：
 *   node scripts/workflow/install-sandbox.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { RUNTIME_ROOT as ROOT, codexHome, trustRecordFile, runtimeEnvironment } from '../lib/qa-runtime.mjs'
import { resolveCodex } from '../lib/qa-runtime.mjs'

const home = codexHome(ROOT)
const cfgFile = path.join(home, 'config.toml')
const WINDOWS_SECTION = '[windows]\nsandbox = "elevated"\n'

const isAdmin = () => {
  const r = spawnSync('net', ['session'], { windowsHide: true, stdio: 'ignore' })
  return r.status === 0
}

function writeConfig() {
  fs.mkdirSync(home, { recursive: true })
  const current = fs.existsSync(cfgFile) ? fs.readFileSync(cfgFile, 'utf8') : ''
  const trust = current.split(/\n(?=\[)/).find((s) => /trust_level/.test(s)) || ''
  const keepTrust = trust.trim() || `[projects.'${ROOT.toLowerCase()}']\ntrust_level = "trusted"\n`
  // 只保留信任记录并写入 windows 段，避免把临时调试配置固化进去。
  fs.writeFileSync(cfgFile, `${keepTrust.trimEnd()}\n\n${WINDOWS_SECTION}`)
  console.log(`已写入 ${cfgFile}`)
  console.log(fs.readFileSync(cfgFile, 'utf8').trim())
}

function main() {
  if (process.platform !== 'win32') {
    console.log('当前不是 Windows，Codex 沙箱无需此步骤。')
    return
  }
  if (!isAdmin()) {
    console.error('需要管理员权限。请以「管理员身份运行」的 PowerShell 重新执行：')
    console.error('  node scripts/workflow/install-sandbox.mjs')
    process.exitCode = 1
    return
  }
  writeConfig()
  const env = runtimeEnvironment(process.env)
  const exe = resolveCodex(env, ROOT)
  console.log('\n正在安装/校验 Windows 沙箱组件（首次会创建沙箱账户，可能需要片刻）…')
  // 这条命令会触发 codex-windows-sandbox-setup 完成安装；echo 只为验证命令真的被执行。
  const r = spawnSync(exe.cmd, [...exe.pre, 'sandbox', '--', 'cmd', '/c', 'echo CODEX_SANDBOX_READY'], {
    cwd: ROOT, env: { ...env, CODEX_HOME: home }, encoding: 'utf8', windowsHide: true, timeout: 600000,
  })
  const out = `${r.stdout || ''}${r.stderr || ''}`
  if (r.status === 0 && out.includes('CODEX_SANDBOX_READY')) {
    console.log('沙箱安装完成，命令执行验证通过。')
    console.log('接下来请运行：npm run ai:doctor')
    return
  }
  console.error('沙箱安装未通过验证。')
  console.error(`退出码：${r.status}`)
  console.error(out.trim().split('\n').slice(-10).join('\n'))
  console.error('\n若提示 Defender 拦截，请为以下程序添加排除项后重试：')
  console.error('  codex.exe   codex-windows-sandbox-setup.exe   codex-command-runner.exe')
  process.exitCode = 1
}

main()
