import type { Page } from '@playwright/test'

export type TrackedItem = {
  kind: 'event' | 'page-view'
  payload: any
  at: number
}

/**
 * 埋点捕获：监听 /api/sys/analytics/event 与 /page-view 的请求体。
 * 埋点为点击即发（outbox 立即 pump），无需等待批量 flush。
 */
export class Track {
  readonly items: TrackedItem[] = []

  constructor(private readonly page: Page) {
    page.on('request', (req) => {
      const url = req.url()
      if (!url.includes('/api/sys/analytics/')) return
      const kind = url.includes('/page-view') ? 'page-view' : 'event'
      try {
        this.items.push({ kind, payload: JSON.parse(req.postData() || '{}'), at: Date.now() })
      } catch {
        /* 非 JSON 请求体忽略 */
      }
    })
  }

  clear() {
    this.items.length = 0
  }

  events(): TrackedItem[] {
    return this.items.filter((i) => i.kind === 'event')
  }

  named(name: string): TrackedItem[] {
    return this.items.filter((i) => i.kind === 'event' && i.payload.event_name === name)
  }

  pageViews(pageKey?: string): TrackedItem[] {
    return this.items.filter((i) => i.kind === 'page-view' && (!pageKey || i.payload.pageKey === pageKey))
  }

  summary(): string {
    return (
      this.items
        .map((i) => (i.kind === 'event' ? i.payload.event_name : `page-view:${i.payload.pageKey}`))
        .join(', ') || '无'
    )
  }

  async waitForEvent(name: string, timeout = 8000): Promise<TrackedItem> {
    return this.poll(() => this.named(name)[0], `埋点事件 ${name}`, timeout)
  }

  async waitForPageView(pageKey: string, timeout = 8000): Promise<TrackedItem> {
    return this.poll(() => this.pageViews(pageKey)[0], `页面浏览 ${pageKey}`, timeout)
  }

  /** 等待多个候选事件中任意一个，用于「同一操作可能落不同事件名」的场景 */
  async waitForAny(names: string[], timeout = 8000): Promise<TrackedItem> {
    return this.poll(
      () => this.items.find((i) => i.kind === 'event' && names.includes(i.payload.event_name)),
      `事件 ${names.join('|')} 中任意一个`,
      timeout
    )
  }

  /** 按 pageKey 正则等待，用于命名不完全确定时 */
  async waitForPageViewMatch(pattern: RegExp, timeout = 8000): Promise<TrackedItem> {
    return this.poll(
      () => this.items.find((i) => i.kind === 'page-view' && pattern.test(String(i.payload.pageKey))),
      `pageKey 匹配 ${pattern}`,
      timeout
    )
  }

  private async poll<T>(pick: () => T | undefined, label: string, timeout: number): Promise<T> {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      const hit = pick()
      if (hit) return hit
      await this.page.waitForTimeout(120)
    }
    throw new Error(`未捕获到${label}；已捕获：${this.summary()}`)
  }
}
