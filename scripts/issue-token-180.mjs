// 为本地 1.8.0 实例签发一个可用 token。
//
// 背景：1.8.0 的 /auth/login 强制校验图形验证码，验证码明文存在 Redis（StringRedisTemplate，
// 纯字符串）的 `innovation:verify:code:image:<imageId>` 键下。本地实例用独立 Redis db，
// 因此这里先往「本地实例自己的 db」写一个一次性验证码，再走真实登录接口换 token。
//
// 只写本地实例的 Redis db，不写业务库、不碰 8861 的 db。
//
// 用法：node scripts/issue-token-180.mjs [--base http://127.0.0.1:8666] [--db 13]
import net from 'node:net'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readEnv() {
  const out = {}
  const file = path.join(ROOT, '.env')
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/)
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1')
  }
  return out
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : fallback
}

// 最小 RESP 客户端：够 AUTH / SELECT / SET 用，不引第三方依赖
function redis(host, port, password, db, commands) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port })
    const all = [['AUTH', password], ['SELECT', String(db)], ...commands, ['QUIT']]
    const encode = (args) => {
      let s = `*${args.length}\r\n`
      for (const a of args) s += `$${Buffer.byteLength(a)}\r\n${a}\r\n`
      return s
    }

    let buf = Buffer.alloc(0)
    const replies = []

    const parse = () => {
      // 只解析简单字符串 / 整数 / 批量字符串 / 错误；解析完当前缓冲区就返回
      while (true) {
        const nl = buf.indexOf('\r\n')
        if (nl === -1) return
        const head = buf.slice(0, nl).toString()
        const type = head[0]
        if (type === '+' || type === '-' || type === ':') {
          replies.push({ type, value: head.slice(1) })
          buf = buf.slice(nl + 2)
        } else if (type === '$') {
          const len = parseInt(head.slice(1), 10)
          if (len === -1) {
            replies.push({ type, value: null })
            buf = buf.slice(nl + 2)
          } else {
            if (buf.length < nl + 2 + len + 2) return
            replies.push({ type, value: buf.slice(nl + 2, nl + 2 + len).toString() })
            buf = buf.slice(nl + 2 + len + 2)
          }
        } else {
          replies.push({ type: '?', value: head })
          buf = buf.slice(nl + 2)
        }
        if (replies.length >= all.length) {
          sock.end()
          return
        }
      }
    }

    sock.setTimeout(8000, () => {
      sock.destroy()
      reject(new Error('redis 连接超时'))
    })
    sock.on('connect', () => sock.write(all.map(encode).join('')))
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      parse()
    })
    sock.on('error', reject)
    sock.on('close', () => {
      const bad = replies.find((r) => r.type === '-')
      if (bad) reject(new Error(`redis 错误: ${bad.value}`))
      else resolve(replies)
    })
  })
}

const env = readEnv()
const base = arg('base', 'http://127.0.0.1:8666')
const apiPrefix = arg('api', '')
const db = arg('db', '13')
const host = env.DB_HOST || '192.168.100.63'
const port = 30000
const password = 'EwZB#12QwbRsO'
const account = env.TEST_ACCOUNT || 'admin'
const pass = env.TEST_PASSWORD || ''
const imageId = `localtest-${Date.now()}`
const imageCode = '1234'
const key = `innovation:verify:code:image:${imageId}`

await redis(host, port, password, db, [
  ['SET', key, imageCode, 'EX', '300']
])

const loginUrl = `${base}${apiPrefix}/auth/login`
// 前端先做 SHA256(明文) 小写 hex 再提交，后端再 sha512 + BCrypt 校验
const passDigest = crypto.createHash('sha256').update(pass).digest('hex')
const res = await fetch(loginUrl, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ account, password: passDigest, imageId, imageCode })
})
const raw = await res.text()
let json = {}
try {
  json = JSON.parse(raw)
} catch {
  console.error(`[issue-token] ${loginUrl} 返回非 JSON（HTTP ${res.status}）：${raw.slice(0, 120).replace(/\s+/g, ' ')}`)
  process.exit(3)
}
const token = typeof json?.data === 'string' ? json.data : json?.data?.token

if (!token) {
  console.error(`[issue-token] ${loginUrl} 登录失败:`, JSON.stringify(json))
  process.exit(1)
}

// 确认 token 真能过鉴权，避免把无效 token 带进用例
const info = await fetch(`${base}${apiPrefix}/auth/getUserInfo`, { headers: { token } })
const infoJson = await info.json().catch(() => ({}))
const ok = info.status === 200 && (infoJson?.code === 200 || infoJson?.code === 0 || infoJson?.success === true)

const outFile = path.join(ROOT, 'logs', `token-180-${db}.txt`)
fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, token, 'utf8')

console.log(`[issue-token] base=${base} redisDb=${db}`)
console.log(`[issue-token] login.code=${json?.code} token=${token.slice(0, 6)}…(${token.length})`)
console.log(`[issue-token] getUserInfo status=${info.status} code=${infoJson?.code} 可用=${ok}`)
console.log(`[issue-token] 已写入 ${outFile}`)
process.exit(ok ? 0 : 2)
