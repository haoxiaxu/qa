/**
 * 条件等待工具：等一个可观测事实，而不是 sleep 猜时间。
 *
 * 为什么单独抽出来：
 *   `src/fixtures/analytics.ts` 的 Track.poll 早就是正确范式（120ms 轮询、超时抛错、
 *   错误里附「已捕获事件」），但它只服务埋点一处；其余 20 多处仍是 waitForTimeout，
 *   一旦 CI 负载升高就变成随机红。这里把同一套语义抽成通用工具，供埋点、列表刷新、
 *   AI 流式结果等非 DOM 场景复用；DOM 场景优先用 Playwright 的 expect / expect.poll。
 *
 * 设计约束：
 *   - 超时错误必须说明「在等什么」+「当前状态」，否则和 sleep 超时一样不可诊断；
 *   - 探测函数抛错不立即失败，记下最后一次错误继续等（元素暂不存在是常态）；
 *   - 间隔由调用方决定，默认 120ms，与 Track.poll 保持一致。
 */

export interface WaitOptions {
  /** 等待的对象，写进超时错误，例：'停留时长补发' */
  label: string
  timeout?: number
  interval?: number
  /** 超时时输出当前状态，便于判断是「没发生」还是「发生了但取值不对」 */
  describe?: () => string
}

export async function waitUntil<T>(probe: () => Promise<T> | T, opts: WaitOptions): Promise<T> {
  const { label, timeout = 8_000, interval = 120, describe } = opts
  const started = Date.now()
  let lastError: unknown

  while (Date.now() - started < timeout) {
    try {
      const hit = await probe()
      if (hit) return hit
    } catch (e) {
      lastError = e
    }
    await new Promise((resolve) => setTimeout(resolve, interval))
  }

  const state = describe ? `；当前状态：${describe()}` : ''
  const cause = lastError ? `；最后错误：${String(lastError)}` : ''
  throw new Error(`等待【${label}】超时 ${timeout}ms${state}${cause}`)
}

/**
 * 等一个计数「稳定下来」。
 *
 * 用于上报/重试类断言：只等到「数量 > 0」会漏掉稍后重试带来的重复事件，
 * 所以要求连续 quietMs 没有新增，才算这一波结束。
 */
export async function waitForQuiet(
  probe: () => number,
  opts: { label: string; quietMs?: number; timeout?: number; interval?: number; describe?: () => string }
): Promise<number> {
  const { label, quietMs = 800, timeout = 8_000, interval = 120, describe } = opts
  const started = Date.now()
  let last = -1
  let lastChangedAt = Date.now()

  while (Date.now() - started < timeout) {
    const current = probe()
    if (current !== last) {
      last = current
      lastChangedAt = Date.now()
    }
    if (current > 0 && Date.now() - lastChangedAt >= quietMs) return current
    await new Promise((resolve) => setTimeout(resolve, interval))
  }

  const state = describe ? `；当前状态：${describe()}` : ''
  throw new Error(`等待【${label}】稳定超时 ${timeout}ms（最后计数 ${last}，静默门槛 ${quietMs}ms）${state}`)
}
