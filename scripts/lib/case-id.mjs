/**
 * 用例编号的唯一解析实现。
 *
 * 规则：`<模块前缀>-<两位序号>`，例如 AI-07、MK-03、AN-12。
 * 模块前缀由 config/modules.mjs 的 MODULES 注册，全局唯一、2-6 个大写字母。
 *
 * 与旧规则（`<前缀>-<两位数字>[小写后缀]`，前缀按页面/端层切）的区别：
 *   1) **不再有段字母**。旧体系用 `AIA-A01` / `AIA-B01` 区分接口层与界面层，
 *      副作用是「同一特性的两层」被编号强行隔开，新增第三层（如埋点层 C）就没编号可用了。
 *      现在层次由标签 @api / @ui / @track 表达，编号只表达「哪个模块的第几条」。
 *   2) **不再有多个页面缩写**。旧体系里 11 个分析类输出各占一个前缀（EC/PC/PO/FU/SE/UR/IB/RB/DU/KB），
 *      本质是同一个「输出分析」模块被切碎。现在合并为 AN。
 *   3) 序号仍是两位，超过 99 条时用三位（`AI-100`），**不靠小写后缀续命**——
 *      小写后缀（PC-04b）是旧体系里「事后插入一条」的补丁，排序与查重都容易出错。
 *
 * 为什么单独成文件：编号正则在 release-gate、check-traceability、注册表导出等多处各写一份，
 * 上一轮已经因此漂移——`PC-04b` / `RG-18c` 带小写后缀，旧正则 `-\d{2}` 匹配成空串，
 * 门禁把它们塞进 noId、追溯脚本把它们误并成 `PC-04` / `RG-18` 并报「编号重复」。
 */
import { MODULE_PREFIXES } from '../../config/modules.mjs'

/** 模块前缀的替代表达式片段（从注册表生成，新增模块不用改正则） */
const PREFIX_ALT = MODULE_PREFIXES.join('|')

/** 编号本体：`AI-07`、`MK-03`、`AN-100`（两位或三位序号） */
const BODY = `(?:${PREFIX_ALT})-\\d{2,3}`

/** 整条用例标题的行首编号（标题必须以编号开头） */
export const CASE_ID_AT_START = new RegExp(`^(${BODY})(?![A-Za-z0-9])`)

/** 标题内任意位置的编号（用于扫源码里的 id: 字面量） */
export const CASE_ID_ANYWHERE = new RegExp(`\\b(${BODY})\\b`, 'g')

/** spec 源码里 test[...]('编号 ...') 的声明 */
export const TEST_DECL = new RegExp(`test(?:\\.(?:only|fail|skip|fixme))?\\(\\s*['"\`](${BODY})`, 'g')

/** 从用例标题取编号；取不到返回空串。传纯标题，不要传整条 test(...) 语句 */
export function idOf(title) {
  const m = CASE_ID_AT_START.exec(String(title || ''))
  return m ? m[1] : ''
}

/**
 * 从「运行期标题」取编号：证据目录用它做目录名，因此必须容忍编号出现在标题中间。
 *
 * 与 idOf 的区别只有两点，且都是运行期才有的情况：
 *   1) 模板字符串已插值：`AI-05 ${code} 可查询…` 运行后是 `AI-05 <值> 可查询…`，
 *      编号不一定在行首，所以不锚定 `^`，而要求前面是行首或空白，抑制把
 *      `INDEX05`、`需求L22` 这类描述词误认成编号；
 *   2) 收尾用「后面不能再接编号字符」而不是 `\b`：源码里编号后紧跟的是 `$`，
 *      `\b` 会因 `A`→`$` 的边界判断不一致而漏匹配。
 *
 * **这是标题编号解析的唯一实现**：src/fixtures/evidence-auto.ts 直接 import 本函数，
 * 不再自己复刻一份正则；scripts/evidence-unit.mjs 也用它做自测的期望来源。
 */
export function caseIdOfTitle(title) {
  const m = String(title || '').match(new RegExp(`(?:^|\\s)(${BODY})(?![A-Za-z0-9])`))
  return m ? m[1] : ''
}

/**
 * 编号是否合法（整串匹配，不是「包含」）。
 * 台账校验用：条目 id 必须整体符合规则，`AI-7` / `AI-007` / `AIA-A01` / `PC-04b` 一律判非法。
 * 单独提供一个函数，是为了让「合法」这件事只有一处定义。
 */
export function isValidCaseId(id) {
  const s = String(id || '')
  if (!s) return false
  return new RegExp(`^(?:${PREFIX_ALT})-\\d{2,3}$`).test(s)
}

/** 从 spec 源码取所有声明的编号（保留重复，便于查重）。传**整份源码**；纯标题请用 idOf */
export function declaredIds(source) {
  return [...String(source).matchAll(TEST_DECL)].map((m) => m[1])
}

/**
 * 编号比较用的稳定排序键：先按模块前缀（注册表顺序，保证同模块相邻），再按序号。
 * 直接字符串比较会让 `AI-100` 排在 `AI-20` 前面，三位序号就靠这个函数兜住。
 */
export function compareCaseId(a, b) {
  const split = (id) => {
    const m = /^([A-Z]+)-(\d+)$/.exec(String(id)) || []
    const prefix = m[1] || String(id)
    const order = MODULE_PREFIXES.indexOf(prefix)
    return { prefix, order: order === -1 ? MODULE_PREFIXES.length : order, num: Number(m[2] || 0) }
  }
  const x = split(a)
  const y = split(b)
  if (x.order !== y.order) return x.order - y.order
  if (x.prefix !== y.prefix) return x.prefix < y.prefix ? -1 : 1
  return x.num - y.num
}
