/**
 * 选择带 openpyxl 的 Python。
 *
 * Windows 上 PATH 里的 python 可能是精简运行时（没有 openpyxl），而 pip 属于
 * 另一个解释器——「装过依赖」和「能跑脚本」是两件事。这里按候选顺序探测，
 * 找到第一个能 `import openpyxl` 的；找不到就明确报错，不静默跳过。
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'

export function resolvePython() {
  const win = process.platform === 'win32'
  const candidates = []
  if (process.env.PYTHON_BIN) candidates.push({ cmd: process.env.PYTHON_BIN, pre: [] })
  if (win) {
    candidates.push({ cmd: 'python', pre: [] }, { cmd: 'py', pre: ['-3'] })
    for (const home of [
      process.env.CONDA_PREFIX,
      process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'anaconda3'),
      'D:\\anaconda3',
      'C:\\ProgramData\\Anaconda3'
    ]) {
      if (home) candidates.push({ cmd: path.join(home, 'python.exe'), pre: [] })
    }
  } else {
    candidates.push({ cmd: 'python3', pre: [] }, { cmd: 'python', pre: [] })
  }
  for (const c of candidates) {
    const r = spawnSync(c.cmd, [...c.pre, '-c', 'import openpyxl'], { stdio: 'ignore', windowsHide: true })
    if (r.status === 0) return c
  }
  return null
}

/** 直接执行一个 Python 脚本；返回退出码。找不到解释器时抛错。 */
export function runPython(scriptAbs, args = [], opts = {}) {
  const py = resolvePython()
  if (!py) throw new Error('找不到带 openpyxl 的 Python：请设置 PYTHON_BIN 或 pip install openpyxl')
  const r = spawnSync(py.cmd, [...py.pre, scriptAbs, ...args], { stdio: 'inherit', windowsHide: true, ...opts })
  if (r.status === null) throw new Error(`无法启动 Python（${r.error?.code || 'UNKNOWN'}）`)
  return r.status
}
