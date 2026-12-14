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
 * 子进程的临时目录：先探测，再决定，不再假定「系统临时目录一定可写」。
 *
 * 背景：openpyxl / zipfile 写 xlsx 时会用 `tempfile` 落中间文件。Windows 上若拿不到
 * 可写的 TEMP，Python 会退回到**当前工作目录**，于是仓库根目录累积几百个
 * `openpyxl.xxxxxxxx` 和 8 位随机名文件（每个 4 字节，内容是 `blat`——
 * 那是 CPython `tempfile` 的写权限探针，不是业务数据）。
 *
 * 为什么不能直接写死系统临时目录：本机沙箱里的 .venv Python 对
 * `%TEMP%\kec-qa-python` 与 `%LOCALAPPDATA%\kec-qa-python` 都没有写权限，
 * 实测 `tempfile.gettempdir()` 仍回落到仓库根。写死等于继续制造残留。
 *
 * 为什么不能只写死工程内目录：部分宿主（沙箱/EDR）会拦截工作区内的大批量删除，
 * openpyxl 清理中间文件时被判失败，python 进程以 1 退出——回写明明成功，工作流却按失败处理。
 *
 * 因此按顺序探测，**用 Python 自己**验证「能建、能写、能删」：
 *   1. `QA_PY_TEMP`（显式指定优先）；
 *   2. `<系统临时目录>/kec-qa-python`（保持原有默认，绝大多数机器走到这里）；
 *   3. `<工程根>/_tmp/python`（仅当前两者都不可用时的本机兜底；`_tmp/` 已在 .gitignore）。
 * 探测结果按进程缓存，只多花一次 python 启动。
 */
const TEMP_PROBE = [
  'import os,sys',
  'for cand in sys.argv[1:]:',
  '    try:',
  '        os.makedirs(cand, exist_ok=True)',
  "        probe = os.path.join(cand, 'probe-writable.tmp')",
  "        handle = open(probe, 'wb')",
  "        handle.write(b'blat')",
  '        handle.close()',
  '        os.remove(probe)',
  '        print(cand)',
  '        sys.exit(0)',
  '    except Exception:',
  '        pass',
  'sys.exit(1)'
].join('\n')

let cachedTemp

function tempCandidates() {
  const override = String(process.env.QA_PY_TEMP || '').trim()
  if (override) return [override]
  return [path.join(os.tmpdir(), 'kec-qa-python'), path.join(ROOT, '_tmp', 'python')]
}

function pythonTemp(python) {
  if (cachedTemp) return cachedTemp
  const candidates = tempCandidates()
  const probe = spawnSync(python.cmd, [...python.pre, '-c', TEMP_PROBE, ...candidates], {
    encoding: 'utf8',
    windowsHide: true,
    cwd: ROOT
  })
  const picked = probe.status === 0 ? String(probe.stdout || '').trim() : ''
  if (picked) {
    cachedTemp = picked
  } else {
    // 全部探测失败时仍落到工程内目录：至少不让残留散在仓库根；
    // 同时明确告警，避免把「临时目录不可写」误判成业务脚本失败。
    cachedTemp = candidates[candidates.length - 1]
    console.warn(`[python] 临时目录均不可写，回退到 ${cachedTemp}；建议设置 QA_PY_TEMP 指向可写目录`)
  }
  return cachedTemp
}

/** 工程内兜底目录里的历史临时文件：本机 Python 的删除是「假成功」，需要 Node 侧定期清扫。 */
function sweepOldTemp(dir) {
  try {
    const cutoff = Date.now() - 6 * 60 * 60 * 1000
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      const file = path.join(dir, entry.name)
      try {
        if (fs.statSync(file).mtimeMs < cutoff) fs.rmSync(file, { force: true })
      } catch { /* 占用中或宿主拦截删除，跳过即可，不影响本次执行 */ }
    }
  } catch { /* 目录还不存在时忽略 */ }
}

function pythonEnv(python) {
  const tmp = pythonTemp(python)
  fs.mkdirSync(tmp, { recursive: true })
  if (tmp.startsWith(path.join(ROOT, '_tmp'))) sweepOldTemp(tmp)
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
    env: { ...pythonEnv(p), ...(opts.env || {}) },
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
    env: { ...pythonEnv(p), ...(opts.env || {}) },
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
