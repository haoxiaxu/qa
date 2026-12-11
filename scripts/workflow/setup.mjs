import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { RUNTIME_ROOT as ROOT, runtimeEnvironment } from '../lib/qa-runtime.mjs'

const env = runtimeEnvironment()
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, env, stdio: 'inherit', windowsHide: true })
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error(`初始化命令失败：${path.basename(cmd)}（${r.status}）`)
}
try {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 18)) throw new Error('需要 Node 22.18+，请先安装 Node，再运行 qa:init')
  if (!process.env.npm_execpath) throw new Error('请通过 npm run qa:init 运行初始化')
  console.log('1/4 安装锁文件中的项目依赖')
  run(process.execPath, [process.env.npm_execpath, 'ci'])
  console.log('2/4 准备项目 Python 虚拟环境')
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
  console.log('3/4 安装项目浏览器')
  run(process.execPath, ['node_modules/playwright/cli.js', 'install', '--with-deps', 'chromium'])
  console.log('4/4 准备环境配置')
  if (!fs.existsSync(path.join(ROOT, '.env'))) fs.copyFileSync(path.join(ROOT, '.env.example'), path.join(ROOT, '.env'))
  console.log('初始化完成。首次填写 .env 中的被测地址、登录态和模型 API 配置，然后运行 npm run ai:doctor -- --check-api。')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
