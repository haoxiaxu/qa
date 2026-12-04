import crypto from 'node:crypto'
import { MiniRedis } from '../clients/miniredis'
import {
  autoLoginEnabled,
  baseURL,
  flagEnv,
  numberEnv,
  optionalEnv,
  requiredEnv,
  testAccount
} from '../config/env'

/**
 * 全自动登录：验证码(Redis 取明文) → SHA256 → /auth/login → token。
 *
 * 为什么需要它（移植自 kec-e2e/src/lib/auth.mjs）：
 *   在本模块之前，本工程的 token 只能靠人工在浏览器登录后贴进 `.env` 的 TOKEN。
 *   这带来三个问题：
 *     1) 无法进 CI——CI 里没有人能贴 token；
 *     2) token 会过期，过期后整批用例表现为满屏 401，看起来像产品崩了；
 *     3) 每次换环境都要人工重新取，交接成本高。
 *
 * 与既有逻辑的关系（不改变任何既有行为）：
 *   - `session.ts` / `roles.ts` 仍然优先使用 `.env` 里**显式配置**的 TOKEN；
 *   - 只有当对应角色的 token 缺失、且设了 `AUTO_LOGIN=1` 时，才走本模块实时换取；
 *   - 因此默认行为与移植前完全一致，开启自动登录属于显式选择。
 *
 * 为什么需要 Redis：1.8.x 的登录接口强制校验图形验证码，而验证码明文由后端以纯字符串
 * 写在 `innovation:verify:code:image:<imageId>` 键下。不读 Redis 就无法在无人干预下完成登录。
 * 这也是本能力唯一的「越过 UI」之处，仅用于获取登录态，不参与任何业务断言。
 */

const CAPTCHA_KEY_PREFIX = 'innovation:verify:code:image:'

/** 进程内缓存：同一进程只登录一次，避免 169 条用例各登录一遍把后端踢下线 */
let cached: { token: string; account: string; at: number } | null = null
const CACHE_TTL_MS = 20 * 60 * 1000

export interface AutoLoginOptions {
  /** 覆盖 BASE_URL */
  baseUrl?: string
  /** 覆盖 TEST_ACCOUNT */
  account?: string
  /** 覆盖 TEST_PASSWORD */
  password?: string
}

export interface AutoLoginResult {
  token: string
  account: string
}

/**
 * 基址：显式参数优先，否则走 src/config/env.ts 的唯一实现。
 * 原来这里是 `options.baseUrl || process.env.BASE_URL || 'http://192.168.100.153:8861'`，
 * 第三份内网默认值；换环境漏配时会静默登录到旧环境。
 */
function baseUrl(options: AutoLoginOptions): string {
  return (options.baseUrl || baseURL()).replace(/\/$/, '')
}

/** 前端在提交前先对明文口令做 SHA256 小写 hex，后端再 sha512 + BCrypt 校验 */
export function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * 实时登录并返回 token。
 *
 * 失败一律抛出带指引的错误，而不是静默返回空串——空 token 会让全部用例变成 401，
 * 失败原因被误读为功能缺陷，是最难排查的一类问题。
 */
export async function autoLogin(options: AutoLoginOptions = {}): Promise<AutoLoginResult> {
  const base = baseUrl(options)
  // 账号走 env.ts 的 testAccount()（与 identity.ts 同一来源），避免两处各自兜底 admin。
  const account = options.account || testAccount()
  const password = options.password || optionalEnv('TEST_PASSWORD')

  if (!password) {
    throw new Error(
      '[自动登录失败] 未配置 TEST_PASSWORD。启用 AUTO_LOGIN=1 时必须在 .env 提供 TEST_PASSWORD（见 .env.example）。'
    )
  }

  const redisPassword = process.env.REDIS_PASSWORD || ''
  if (!redisPassword) {
    throw new Error(
      '[自动登录失败] 未配置 REDIS_PASSWORD。登录需从 Redis 读取图形验证码明文；' +
        '口令不得写入源码。若当前环境不开放 Redis，请改为在 .env 配置既有的 TOKEN。'
    )
  }

  // 1) 取验证码 imageId
  const capResp = await fetch(`${base}/api/auth/verifyCode/image`)
  if (!capResp.ok) {
    throw new Error(`[自动登录失败] 验证码接口 HTTP ${capResp.status}（${base}）`)
  }
  const cap = (await capResp.json()) as { code?: number; data?: { imageId?: string } }
  if (cap.code !== 0 || !cap.data?.imageId) {
    throw new Error(`[自动登录失败] 验证码接口返回异常：${JSON.stringify(cap).slice(0, 200)}`)
  }
  const imageId = cap.data.imageId

  // 2) 从 Redis 取验证码明文
  //    REDIS_HOST 原来兜底 '127.0.0.1'：换到「Redis 在另一台机器」的环境时会连本机
  //    （本机可能真的跑着一个 Redis），然后在「取不到验证码」那一步报错，
  //    把「地址配错」伪装成「验证码过期」，排查方向全错。现在缺就直接说是缺。
  const redisHost = requiredEnv('REDIS_HOST', 'AUTO_LOGIN=1 时读取图形验证码明文所需')
  const redis = new MiniRedis({
    host: redisHost,
    port: numberEnv('REDIS_PORT', 6379),
    password: redisPassword,
    db: numberEnv('REDIS_DB', 0)
  })
  let imageCode: string | null
  try {
    await redis.init()
    imageCode = await redis.get(CAPTCHA_KEY_PREFIX + imageId)
  } finally {
    redis.close()
  }
  if (!imageCode) {
    throw new Error(
      `[自动登录失败] Redis 中未取到验证码明文（key=${CAPTCHA_KEY_PREFIX}${imageId}）。` +
        '请核对 REDIS_HOST/PORT/DB 是否与被测实例一致。'
    )
  }

  // 3) 登录换 token
  const resp = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      account,
      password: sha256Hex(password),
      imageId,
      imageCode
    })
  })
  const body = (await resp.json()) as { code?: number; msg?: string; data?: unknown }
  if (body.code !== 0) {
    throw new Error(`[自动登录失败] 登录被拒：code=${body.code} msg=${body.msg}`)
  }

  // 后端各版本返回形态不一：可能是裸 token 字符串，也可能是 { token } / { access_token }
  const data = body.data as unknown
  const token =
    typeof data === 'string'
      ? data
      : ((data as Record<string, unknown>)?.token as string) ||
        ((data as Record<string, unknown>)?.access_token as string) ||
        ''
  if (!token) {
    throw new Error(`[自动登录失败] 登录成功但未能识别 token 字段：${JSON.stringify(body.data).slice(0, 200)}`)
  }

  return { token, account }
}

/** AUTO_LOGIN=1 时才启用；其余情况一律返回 false，由既有逻辑回退到 .env 的 TOKEN */
export function isAutoLoginEnabled(): boolean {
  return autoLoginEnabled()
}

/**
 * 取得 admin token：显式配置优先，其次（且仅在开启 AUTO_LOGIN 时）实时登录。
 * 带进程内缓存，重复调用不会重复登录。
 */
export async function resolveAdminToken(): Promise<string> {
  const explicit = process.env.STORAGE_TOKEN || process.env.TOKEN || ''
  if (explicit) return explicit

  if (!isAutoLoginEnabled()) {
    // 保持原有语义：缺 token 由调用方（session.ts）抛出标准指引错误
    return ''
  }
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.token

  const result = await autoLogin()
  cached = { token: result.token, account: result.account, at: Date.now() }
  return result.token
}
