import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'

/**
 * 多候选定位：依次尝试，命中即返回；命中备用项必须留痕。
 *
 * 为什么不是「自愈」：
 *   候选表只能降低改版导致的误红，不能掩盖漂移。命中非首选时写
 *   reports/fallback-hits.jsonl 并 warn 一次，周报里收敛为稳定属性
 *   （data-testid / getByRole）；否则备用选择器会长期顶着，没人再修首个。
 *
 * 只用于「同一语义有多个可接受 DOM 形态」的场景；新增定位仍应首选
 * data-testid 或 getByRole，class/文案只作兜底。
 */

export type Candidate = string | Locator | (() => Locator)

const HIT_LOG = path.resolve('reports', 'fallback-hits.jsonl')
const warned = new Set<string>()

export function recordFallbackHit(name: string, index: number, candidate: string): void {
  const entry = {
    at: new Date().toISOString(),
    name,
    index,
    candidate: candidate.slice(0, 200),
    project: process.env.PW_PROJECT || '',
    runId: process.env.PW_RUN_ID || ''
  }
  try {
    fs.mkdirSync(path.dirname(HIT_LOG), { recursive: true })
    fs.appendFileSync(HIT_LOG, `${JSON.stringify(entry)}\n`, 'utf8')
  } catch {
    /* 留痕失败不影响用例 */
  }
  if (!warned.has(name)) {
    warned.add(name)
    console.warn(`[定位降级] ${name} 命中备用候选 #${index}：${entry.candidate}`)
  }
}

function resolve(page: Page, c: Candidate): Locator {
  if (typeof c === 'string') return page.locator(c).first()
  if (typeof c === 'function') return c().first()
  return c.first()
}

function describeCandidate(c: Candidate): string {
  if (typeof c === 'string') return c
  if (typeof c === 'function') return 'fn'
  return 'locator'
}

export async function firstHit(
  page: Page,
  name: string,
  candidates: Candidate[],
  timeout = 3_000
): Promise<Locator> {
  const deadline = Date.now() + timeout
  let lastError: unknown

  for (let i = 0; i < candidates.length; i++) {
    const loc = resolve(page, candidates[i])
    const remain = Math.max(200, deadline - Date.now())
    try {
      await loc.waitFor({ state: 'visible', timeout: remain })
      if (i > 0) recordFallbackHit(name, i, describeCandidate(candidates[i]))
      return loc
    } catch (e) {
      lastError = e
    }
  }

  throw new Error(
    `定位失败：${name}；${candidates.length} 个候选均未在 ${timeout}ms 内可见` +
      (lastError ? `；最后错误：${String(lastError).split('\n')[0]}` : '')
  )
}
