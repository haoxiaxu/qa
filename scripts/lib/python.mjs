/**
 * 找到「带 openpyxl 的 Python」。
 *
 * 为什么需要探测：npm 脚本里的 `python` 在 Windows 上可能是精简运行时，
 * 直接调用会 ModuleNotFoundError。py-run.mjs 与 case-table 的读写共用这一份探测规则，
 * 避免「生成表能跑、读表却找不到解释器」。
 *
 * 探测顺序：
 *   1. 环境变量 PYTHON / PYTHON_BIN / DSH_PYTHON（显式指定优先，便于 CI 固定版本）；
 *   2. 仓库内 .venv / venv（有独立虚拟环境时用它）；
 *   3. PATH 上的 python3 / python / py -3。
 * 只有 `import openpyxl` 成功才算命中。
 *
 * 对外两个契约：
 *   - `resolvePython()` → `{ cmd, pre } | null`（qa-check 用它拼命令行）；
 *   - `runPython(script, args)` / `runPythonJson(script, args)`（py-run 与读表用它直接跑）。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * 子进程的临时目录固定到**系统临时目录**下的 `kec-qa-python`。
 *
 * 为什么必须显式指定：openpyxl / zipfile 在写 xlsx 时会用 `tempfile` 落中间文件，
 * Windows 上拿不到可写的 TEMP 时会退回到**当前工作目录**，于是仓库根目录会累积
 * 几百个 `openpyxl.xxxxxxxx` 和 8 位随机名文件（每个 4 字节）。
 *
 * 为什么不再放在工程内 `.runtime/tmp`：某些宿主（沙箱/EDR）会拦截工作区内的大批量删除，
 * openpyxl 清理中间文件时被判失败，python 进程以 1 退出——回写明明成功，工作流却按失败处理。
 * 临时文件本来就该落在系统临时目录；要固定到别处时用 QA_PY_TEMP 显式指定。
 */
function pythonEnv() {
  const override = String(process.env.QA_PY_TEMP || '').trim()
  const tmp = override || path.join(os.tmpdir(), 'kec-qa-python')
  fs.mkdirSync(tmp, { recursive: true })
  return { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', TEMP: tmp, TMP: tmp, TMPDIR: tmp }
}

/** 候选解释器：`{ cmd, pre }`，pre 是固定前置参数（如 py -3 的 -3） */
function candidates() {
  const specs = []
  for (const env of ['PYTHON', 'PYTHON_BIN', 'DSH_PYTHON']) {
    const v = String(process.env[env] || '').trim()
    if (v) specs.push({ cmd: v, pre: [] })
  }
  for (const venv of ['.venv', 'venv']) {
    const win = path.join(ROOT, venv, 'Scripts', 'python.exe')
    const posix = path.join(ROOT, venv, 'bin', 'python3')
    if (fs.existsSync(win)) specs.push({ cmd: win, pre: [] })
    if (fs.existsSync(posix)) specs.push({ cmd: posix, pre: [] })
  }
  specs.push({ cmd: 'python3', pre: [] }, { cmd: 'python', pre: [] }, { cmd: 'py', pre: ['-3'] })
  return specs
}

let cached

/**
 * 返回可用的 Python：`{ cmd, pre, version }`；找不到时返回 null。
 * 结果缓存，一个进程只探测一次（探测要起子进程，很贵）。
 */
export function resolvePython() {
  if (cached !== undefined) return cached
  for (const spec of candidates()) {
    const probe = spawnSync(spec.cmd, [...spec.pre, '-c', 'import openpyxl,sys;print(sys.version.split()[0])'], {
      encoding: 'utf8',
      windowsHide: true
    })
    if (probe.error || probe.status !== 0) continue
    cached = { ...spec, version: String(probe.stdout || '').trim() }
    return cached
  }
  cached = null
  return cached
}

/** 兼容旧调用点：只要命令数组 */
export function findPython() {
  const p = resolvePython()
  return p ? [p.cmd, ...p.pre] : null
}

/** 同步执行 Python 脚本，返回退出码（输出直接透传到当前终端） */
export function runPython(script, args = [], opts = {}) {
  const p = resolvePython()
  if (!p) {
    throw new Error(
      '没有找到带 openpyxl 的 Python。修法：先 `python -m pip install openpyxl`，' +
        '或用环境变量 PYTHON / PYTHON_BIN 指定解释器路径（例如 .venv/Scripts/python.exe）。'
    )
  }
  const res = spawnSync(p.cmd, [...p.pre, script, ...args], {
    cwd: ROOT,
    stdio: 'inherit',
    windowsHide: true,
    env: { ...pythonEnv(), ...(opts.env || {}) },
    ...opts
  })
  if (res.error) throw res.error
  return res.status ?? 1
}

/** 执行 Python 并把它写到 stdout 的 JSON 读回来（读表用） */
export function runPythonJson(script, args = [], opts = {}) {
  const p = resolvePython()
  if (!p) {
    throw new Error('没有找到带 openpyxl 的 Python（见 runPython 的修法说明）')
  }
  const res = spawnSync(p.cmd, [...p.pre, script, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...pythonEnv(), ...(opts.env || {}) },
    ...opts
  })
  if (res.error) throw res.error
  if (res.status !== 0) {
    throw new Error(`Python 执行失败（${path.basename(script)}，退出码 ${res.status}）：${String(res.stderr || '').trim().slice(0, 800)}`)
  }
  const text = String(res.stdout || '').trim()
  if (!text) throw new Error(`${path.basename(script)} 没有输出 JSON`)
  try {
    return JSON.parse(text)
  } catch (e) {
    throw new Error(`${path.basename(script)} 输出的不是合法 JSON：${String(e.message || e)}`)
  }
}

export { ROOT }
