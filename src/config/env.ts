/**
 * 环境配置的**唯一读取入口**。
 *
 * 为什么要收口（审计发现 B 级风险）：
 *   改造前 `BASE_URL` 有三份各自实现的默认值，且默认值都是同一台内网机器的 IP：
 *     playwright.config.ts:4        process.env.BASE_URL || 'http://192.168.100.153:8861'
 *     src/fixtures/api.ts:11        process.env.BASE_URL || 'http://192.168.100.153:8861'
 *     src/fixtures/auto-login.ts:45 options.baseUrl || process.env.BASE_URL || 'http://...8861'
 *   而 `.env` 不入库（.gitignore），换机器后必然丢失。于是三种结局里最坏的那个会发生：
 *     - 旧 IP 可达  → 测试静默打到旧环境，产出一批「全绿」但证明的是另一个环境的结论；
 *     - 旧 IP 不可达 → 满屏 ERR_CONNECTION_REFUSED，看起来像产品全崩；
 *     - 只有极小概率刚好配错又被立刻发现。
 *   前两种都会把错误信息带进发布决策，所以这里的原则是：
 *   **宁可启动时立刻报错，也不给任何内网地址兜底。**
 *
 * 规则：
 *   1. 必填项缺失 → 抛 EnvError，错误信息一次列全所有缺失项，并给出 .env.example 的行号指引；
 *   2. 配置值里出现「像是某台私有设备」的地址（内网 IP / localhost）时只告警不阻断，
 *      因为本地联调确实会用 127.0.0.1，但要让换环境的人一眼看到「你现在连的是哪」；
 *   3. 本文件不 import playwright、不读文件，纯函数 + process.env，便于单测。
 *
 * 用法：
 *   import { BASE_URL, requiredEnv } from '../config/env'
 *   const token = requiredEnv('TOKEN', 'API 用例与登录注入')
 */

/** 配置类错误：与程序 bug 区分开，便于 catch 后给出「请改 .env」而非「请提 issue」 */
export class EnvError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EnvError'
  }
}

/** 已收集的告警：每个进程只打印一次，避免 174 条用例刷屏 */
const WARNED = new Set<string>()

function raw(name: string): string {
  const v = process.env[name]
  return v === undefined ? '' : String(v).trim()
}

/** 是否属于「指向某台具体私有设备」的地址，用于提示而非阻断 */
export function looksLikePrivateHost(url: string): boolean {
  try {
    const u = new URL(url)
    const host = u.hostname
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') return true
    if (/^10\./.test(host)) return true
    if (/^192\.168\./.test(host)) return true
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
    return false
  } catch {
    return false
  }
}

/**
 * 必填项：缺失即抛错，且一次列全。
 *
 * 为什么不返回默认值：默认值会把「配置漏填」变成「静默用了别人的地址」。
 * 一个明确的启动失败只浪费一分钟，一次静默打错环境会毁掉一次发布决策。
 */
export function requiredEnv(name: string, purpose = ''): string {
  const v = raw(name)
  if (v) return v
  throw new EnvError(
    `[环境配置缺失] 必填项 ${name} 未设置${purpose ? `（用于：${purpose}）` : ''}。\n` +
      `  修法：在工程根目录的 .env 中填写 ${name}，可参考 .env.example。\n` +
      `  注意：本工程**不提供任何内网地址默认值**——给默认值会让「换环境时漏配」变成` +
      `「静默打到旧环境」，产出一批看似通过、实际测错目标的结论。`
  )
}

/** 选填项：缺失返回空串，不抛错 */
export function optionalEnv(name: string): string {
  return raw(name)
}

/** 选填项 + 默认值：仅用于「业务默认值」，**不得用于任何地址/路径** */
export function envOr(name: string, fallback: string): string {
  return raw(name) || fallback
}

/** 数值型选填项，非法值直接报错而不是 NaN 静默传播 */
export function numberEnv(name: string, fallback: number): number {
  const v = raw(name)
  if (!v) return fallback
  const n = Number(v)
  if (!Number.isFinite(n)) throw new EnvError(`[环境配置非法] ${name}=${v} 不是合法数字`)
  return n
}

/** 布尔型：只认 '1' / 'true'（大小写不敏感），与既有 ALLOW_WRITE / AUTO_LOGIN 口径一致 */
export function flagEnv(name: string): boolean {
  const v = raw(name).toLowerCase()
  return v === '1' || v === 'true'
}

/**
 * 启动自检：把所有必填项一次性核对完，缺失项合并成一条错误。
 *
 * 为什么不逐个 requiredEnv：逐个抛错时，用户改一个再跑一次、再发现下一个，
 * 五轮才配好；一次性列全可以一轮改完。
 *
 * @param spec  变量名 → 说明（说明会出现在错误里，告诉用户这项是干什么用的）
 * @param opts.require  额外强制必填的变量（例如 AUTO_LOGIN=1 时才需要 REDIS_*）
 */
export function assertRequired(spec: Record<string, string>, opts: { require?: string[] } = {}): void {
  const missing = [...Object.keys(spec), ...(opts.require || [])].filter((k) => !raw(k))
  if (!missing.length) return
  const lines = [...new Set(missing)].map((k) => `  - ${k}${spec[k] ? `：${spec[k]}` : ''}`)
  throw new EnvError(
    `[环境配置缺失] 以下 ${lines.length} 项未设置：\n${lines.join('\n')}\n` +
      `  修法：复制 .env.example 为 .env 后逐项填写（${Object.keys(spec).length} 项必填）。`
  )
}

/** 告警一次：同一 key 在一个进程内只打印一次 */
export function warnOnce(key: string, message: string): void {
  if (WARNED.has(key)) return
  WARNED.add(key)
  console.warn(message)
}

/**
 * 被测系统基址。
 *
 * 用 getter 而不是模块级常量：Playwright 的 config 与 worker 是两个进程，
 * config 里读到的值与 worker 里读到的值可能不同（例如 run-batch 在 spawn 时注入）。
 * 函数式读取保证「谁用谁取」，且错误抛出点就在使用处，栈信息更短。
 */
export function baseURL(): string {
  const url = requiredEnv('BASE_URL', '被测系统地址；UI/API 全部请求都打到这里')
  if (!/^https?:\/\//i.test(url)) {
    throw new EnvError(`[环境配置非法] BASE_URL=${url} 必须以 http:// 或 https:// 开头`)
  }
  if (looksLikePrivateHost(url)) {
    warnOnce(
      `private-url:${url}`,
      `[环境提示] BASE_URL=${url} 指向本机或内网地址。若这不是本次要测的环境，请立即修正 .env —— ` +
        `测试会静默打到该地址，不会自行报错。`
    )
  }
  return url.replace(/\/$/, '')
}

/** 测试身份：埋点链路要求 userInfo.id 与 token 归属用户一致 */
export function userId(): string {
  return envOr('USER_ID', '1')
}

export function testAccount(): string {
  return envOr('TEST_ACCOUNT', 'admin')
}

/** 写操作授权：默认关闭，只有显式置 1 才执行 @write */
export function allowWrite(): boolean {
  return flagEnv('ALLOW_WRITE')
}

/** 自动登录：默认关闭，缺 token 时不会偷偷替换成临时登录 */
export function autoLoginEnabled(): boolean {
  return flagEnv('AUTO_LOGIN')
}
