import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { RUNTIME_ROOT as ROOT, runtimeEnvironment, resolveCodex } from '../lib/qa-runtime.mjs'
import { ensureProjectTrust } from '../lib/qa-ai.mjs'

const env = runtimeEnvironment()
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, env, stdio: 'inherit', windowsHide: true })
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error(`初始化命令失败：${path.basename(cmd)}（${r.status}）`)
}
try {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 18)) throw new Error('需要 Node 22.18+，请先安装 Node，再运行 qa:init')
  fs.mkdirSync(env.CODEX_HOME, { recursive: true })
  if (!process.env.npm_execpath) throw new Error('请通过 npm run qa:init 运行初始化')
  console.log('1/5 安装锁文件中的项目依赖（含 Codex 执行器）')
  run(process.execPath, [process.env.npm_execpath, 'ci'])
  console.log('2/5 准备项目 Python 虚拟环境')
  const python = path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  if (!fs.existsSync(python)) {
    const candidates = process.env.PYTHON_BIN ? [[process.env.PYTHON_BIN]] : [['python3'], ['python'], ['py', '-3']]
    const available = candidates.find(([cmd, ...pre]) => {
      const p = spawnSync(cmd, [...pre, '-c', 'import sys;sys.exit(0 if sys.version_info >= (3,11) else 1)'], { env, windowsHide: true })
      return !p.error && p.status === 0
    })
    if (!available) throw new Error('需要 Python 3.11+；安装 Python 后重新运行 qa:init，或设置 PYTHON_BIN')
    run(available[0], [...available.slice(1), '-m', 'venv', path.join(ROOT, '.venv')])
  }
  run(python, ['-m', 'pip', 'install', '-r', 'requirements-runtime.txt'])
  console.log('3/5 安装项目浏览器')
  run(process.execPath, ['node_modules/playwright/cli.js', 'install', '--with-deps', 'chromium'])
  console.log('4/5 检查执行器；准备环境配置')
  const cli = resolveCodex(env)
  run(cli.cmd, [...cli.pre, '--version'])
  if (!fs.existsSync(path.join(ROOT, '.env'))) fs.copyFileSync(path.join(ROOT, '.env.example'), path.join(ROOT, '.env'))
  console.log('5/5 记录项目信任（让执行器加载浏览器工具；记录写在项目内 .runtime/codex，不改用户全局配置）')
  const trust = ensureProjectTrust({ root: ROOT, executable: cli })
  console.log(trust.recorded ? '已写入项目信任记录' : '项目已受信任，跳过')
  // 沙箱未安装时，AI 阶段能连上模型却执行不了任何命令，表现为「只回复一句话就结束」。
  // 这里显式提示，避免换设备后反复排查。
  // 注意：不能只测 `codex sandbox`，它走的是另一条执行路径，在 exec_command 不可用时仍然成功。
  // 真正的判据是沙箱安装标记：.sandbox-secrets/sandbox_users.json 与 .sandbox-bin。
  if (process.platform === 'win32') {
    const { codexHome } = await import('../lib/qa-runtime.mjs')
    const home = codexHome(ROOT)
    const secrets = path.join(home, '.sandbox-secrets', 'sandbox_users.json')
    const bin = path.join(home, '.sandbox-bin')
    const runnerCount = fs.existsSync(bin) ? fs.readdirSync(bin).filter((f) => f.startsWith('codex-command-runner')).length : 0
    const sandboxReady = fs.existsSync(secrets) && runnerCount > 0
    if (!sandboxReady) {
      console.warn('\n[注意] Windows 沙箱未就绪，AI 执行器将无法运行任何命令（会表现为只回复一句话就结束）。')
      console.warn('请以管理员身份运行一次：npm run qa:sandbox')
      console.warn('（该步骤创建沙箱账户并写入机器级注册项，必须提权；每台设备只需一次）')
    } else console.log('Windows 沙箱已就绪')
  }
  console.log('初始化完成。首次填写 .env 中的被测地址、登录态和 DeepSeek 配置，然后运行 npm run ai:doctor -- --check-api。')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
