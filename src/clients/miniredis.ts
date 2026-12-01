import net from 'node:net'

/**
 * 极简 Redis 客户端（RESP2 协议），零依赖，**只读**。
 *
 * 移植自 kec-e2e/src/lib/miniredis.mjs。存在理由：1.8.x 的 /auth/login 强制校验图形验证码，
 * 验证码明文落在 Redis 的 `innovation:verify:code:image:<imageId>` 键下（StringRedisTemplate，纯字符串）。
 * 因此「无人工、无浏览器」地换取 token 的唯一路径就是读一次 Redis。
 *
 * 约束：只开放 GET / PING 两个只读命令，不提供写接口——测试框架不应具备写业务缓存的能力。
 */
export interface MiniRedisOptions {
  host: string
  port: number
  password?: string
  db?: number
  timeoutMs?: number
}

export class MiniRedis {
  private sock?: net.Socket
  private buf = Buffer.alloc(0)
  private pending: { cb: (err: Error | null, value?: unknown) => void }[] = []
  private readonly opts: Required<MiniRedisOptions>

  constructor(options: MiniRedisOptions) {
    this.opts = {
      host: options.host,
      port: options.port,
      password: options.password || '',
      db: options.db || 0,
      timeoutMs: options.timeoutMs || 5_000
    }
  }

  private connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const sock = net.connect({ host: this.opts.host, port: this.opts.port })
      this.sock = sock
      this.buf = Buffer.alloc(0)
      this.pending = []
      sock.setTimeout(this.opts.timeoutMs)
      sock.on('connect', () => resolve())
      sock.on('data', (d: Buffer) => {
        // 显式标注 Buffer：@types/node 的 'data' 事件签名是 string | Buffer，
        // 不标注会让 Buffer.concat 报 TS2322（string 不能并入 Uint8Array）
        this.buf = Buffer.concat([this.buf, d])
        this.drain()
      })
      // 连接失败/超时必须 reject，否则用例会挂到全局超时才失败，看不出是 Redis 不可达
      sock.on('timeout', () => reject(new Error(`[Redis] ${this.opts.host}:${this.opts.port} 连接超时`)))
      sock.on('error', reject)
    })
  }

  private drain() {
    while (this.pending.length) {
      const res = this.parse(this.buf, 0)
      // parse 返回 null 表示「数据还没收全」；返回值的 value 本身可以是 null（GET 空键），不能混用
      if (!res) return
      this.buf = this.buf.subarray(res.end)
      const { cb } = this.pending.shift()!
      if (res.value instanceof Error) cb(res.value)
      else cb(null, res.value)
    }
  }

  private parse(buf: Buffer, pos: number): { value: unknown; end: number } | null {
    if (pos >= buf.length) return null
    const type = String.fromCharCode(buf[pos])
    const nl = buf.indexOf('\r\n', pos)
    if (nl === -1) return null
    const line = buf.subarray(pos + 1, nl).toString()
    const after = nl + 2

    if (type === '+') return { value: line, end: after }
    if (type === '-') return { value: new Error(`[Redis] ${line}`), end: after }
    if (type === ':') return { value: Number(line), end: after }

    if (type === '$') {
      const len = Number(line)
      if (len === -1) return { value: null, end: after }
      if (buf.length < after + len + 2) return null
      return { value: buf.subarray(after, after + len).toString(), end: after + len + 2 }
    }

    if (type === '*') {
      const n = Number(line)
      if (n === -1) return { value: null, end: after }
      const arr: unknown[] = []
      let p = after
      for (let i = 0; i < n; i++) {
        const item = this.parse(buf, p)
        if (!item) return null
        arr.push(item.value)
        p = item.end
      }
      return { value: arr, end: p }
    }
    return { value: new Error(`[Redis] 未知 RESP 类型 ${type}`), end: after }
  }

  private command(...args: (string | number)[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.sock) return reject(new Error('[Redis] 尚未建立连接'))
      const parts = [`*${args.length}\r\n`]
      for (const a of args) {
        const s = String(a)
        parts.push(`$${Buffer.byteLength(s)}\r\n${s}\r\n`)
      }
      this.pending.push({ cb: (err, v) => (err ? reject(err) : resolve(v)) })
      this.sock.write(parts.join(''))
    })
  }

  async init(): Promise<this> {
    await this.connect()
    if (this.opts.password) await this.command('AUTH', this.opts.password)
    if (this.opts.db) await this.command('SELECT', this.opts.db)
    return this
  }

  async get(key: string): Promise<string | null> {
    return (await this.command('GET', key)) as string | null
  }

  async ping(): Promise<string> {
    return String(await this.command('PING'))
  }

  close() {
    try {
      this.sock?.end()
    } catch {
      /* ignore */
    }
  }
}
