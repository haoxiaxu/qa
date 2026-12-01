/**
 * 用例编号的唯一解析实现。
 *
 * 为什么单独成文件：编号正则在 release-gate、check-traceability、注册表导出三处各写一份，
 * 上一轮已经因此漂移——`PC-04b` / `RG-18c` 带小写后缀，旧正则 `-\d{2}` 匹配成空串，
 * 门禁把它们塞进 noId、追溯脚本把它们误并成 `PC-04` / `RG-18` 并报「编号重复」。
 *
 * 规则：`<前缀>-<两位数字>[可选小写后缀]`，例如 RG-07、PC-04b、RG-18c。
 * 前缀用大写字母/数字，中间可用 `-` 分段（如 KB2-01）。
 * 末段允许带一个段字母（如 AIA-B01、AIA-B17），用于「同一特性按 A/B 分层编号」，
 * 段字母必须紧贴两位数字、不另加连字符；无段字母时行为与旧规则完全一致。
 */

/** 整条用例标题的行首编号（标题必须以编号开头） */
export const CASE_ID_AT_START = /^([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[A-Z]?\d{2}[a-z]?)\b/

/** 标题内任意位置的编号（用于扫源码里的 id: 字面量） */
export const CASE_ID_ANYWHERE = /\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[A-Z]?\d{2}[a-z]?)\b/g

/** spec 源码里 test[...]('编号 ...') 的声明 */
export const TEST_DECL = /test(?:\.(?:only|fail|skip|fixme))?\(\s*['"`]([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[A-Z]?\d{2}[a-z]?)/g

/** 从用例标题取编号；取不到返回空串。传纯标题，不要传整条 test(...) 语句 */
export function idOf(title) {
  const m = CASE_ID_AT_START.exec(String(title || ''))
  return m ? m[1] : ''
}

/**
 * 编号是否合法（整串匹配，不是「包含」）。
 * 台账校验用：条目 id 必须整体符合规则，`PC-04bb` / `RG-7` / `AIA-A1` 一律判非法。
 * 单独提供一个函数，是为了让「合法」这件事只有一处定义——
 * 上一轮各脚本各自 findall，结果同一个编号在不同报告里合法/非法不一致。
 */
export function isValidCaseId(id) {
  const s = String(id || '')
  if (!s) return false
  const re = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[A-Z]?\d{2}[a-z]?$/
  return re.test(s)
}

/**
 * 从 spec 源码取所有声明的编号（保留重复，便于查重）。
 * 传**整份源码**；若只有纯标题，请用 idOf。
 */
export function declaredIds(source) {
  return [...String(source).matchAll(TEST_DECL)].map((m) => m[1])
}

/**
 * 编号比较用的稳定排序键：PC-04 排在 PC-04a 前，PC-04b 排在 PC-05 前。
 * 直接字符串比较会把 PC-04b 排到 PC-04 后面、PC-05 前面，看起来对，
 * 但 RG-18 / RG-18b / RG-18c 与 RG-18a 这种混合情况需要显式处理。
 */
export function compareCaseId(a, b) {
  const split = (id) => {
    const m = /^(.*-)(\d{2})([a-z]?)$/.exec(id) || []
    return { prefix: m[1] || id, num: Number(m[2] || 0), suffix: m[3] || '' }
  }
  const x = split(a)
  const y = split(b)
  if (x.prefix !== y.prefix) return x.prefix < y.prefix ? -1 : 1
  if (x.num !== y.num) return x.num - y.num
  // 无后缀视为最小
  if (x.suffix === y.suffix) return 0
  return x.suffix < y.suffix ? -1 : 1
}
