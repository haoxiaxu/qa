import fs from 'node:fs'
import path from 'node:path'
import { test as base, expect, type Page, type TestInfo } from '@playwright/test'
import { caseIdOfTitle } from '../../scripts/lib/case-id.mjs'
import { resolveEvidenceRoot } from '../../scripts/lib/evidence-path.mjs'
import type { ApiTraceEntry } from '../clients/api-client'

/**
 * 失败自动取证（拆成两半，2026-12-03）。
 *
 * 为什么拆：原来一个 auto fixture 声明了 `page`，Playwright 只要看到声明就会为该用例
 * 创建浏览器上下文——于是 97 条接口用例每条都拉起一个 headless chromium（实测
 * DEBUG=pw:browser 可见），接口层不再是纯 HTTP：
 *   - 没装浏览器的机器跑不了 API；
 *   - 每条多一次冷启动，97 条累计可观；
 *   - 与「接口层只验契约」的定位不符。
 *
 * 现在分成：
 *   captureCore（本文件，无 page）：99-error.txt / 99-failure.json / 99-network.json，
 *       数据来自 API 客户端的请求记录（apiTrace fixture）。
 *   capturePage（本文件导出，由 src/fixtures/ui.ts 的 auto fixture 调用）：
 *       截图 / 页面文本 / 页面源码 / 控制台 / 网络，仅页面用例需要。
 *
 * 命名与旧版保持一致：人工 shot() 从 1 起编号，自动取证固定 99 前缀，互不覆盖。
 * 取证过程整体 try/catch：取证失败绝不改变用例判定（这是取证工具，不是断言）。
 *
 * 注意：本文件必须在 playwright.config.ts 的 `testMatch` 之外（不在 specs/ 下），
 * 否则会被当成用例文件收集。也不要在 playwright.config.ts 里 import 本文件——
 * config 的加载上下文里扩写 base test 会污染 CLI 自身的 test 注册。
 */

const RUN_ID = process.env.PW_RUN_ID?.trim() || 'local-unattributed'
const OFFICIAL = process.env.PW_RUN_ID_OFFICIAL === '1'
// 只有「官方标记 + 合法批次号」才进 reports/runs/，否则一律 reports/local/
// （规则本体在 scripts/lib/evidence-path.mjs，单测见 scripts/evidence-unit.mjs）
const ROOT = path.resolve(resolveEvidenceRoot(RUN_ID, OFFICIAL ? '1' : ''))

/** 环形缓冲上限：长会话下 console/network 可能上万条，只保留最后一段现场 */
const CONSOLE_LIMIT = 200
const NETWORK_LIMIT = 200

/** 附件里的 URL 会进报告与缺陷单，token/口令类查询参数必须脱敏 */
export function redactUrl(raw: string): string {
  return raw.replace(/([?&](?:token|access_token|password|passwd|secret|code)=)[^&#]*/gi, '$1***')
}

export type NetworkEntry = { method: string; url: string; status: number | string; ms: number }

function caseDir(caseId: string) {
  const dir = path.join(ROOT, caseId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * 从用例标题里取用例编号（框架主键：<PREFIX>-<2位>[小写后缀]），取不到就按标题哈希兜底。
 *
 * 规则本体只有一份，在 scripts/lib/case-id.mjs 的 caseIdOfTitle：本文件直接 import，
 * 不再自己写第二份正则。这里只负责「取不到编号时」的兜底命名，属于证据目录的私有约定。
 */
export function caseIdOf(title: string): string {
  const id = caseIdOfTitle(title)
  return id || `unattributed-${Buffer.from(String(title || '')).toString('hex').slice(0, 8)}`
}

/** 用例是否「失败」——含 test.fail 的已知缺陷意外通过（errors 非空但 status=passed） */
function isFailed(info: TestInfo): boolean {
  const failed = info.status === 'failed' || info.status === 'timedOut' || info.status === 'interrupted'
  const unexpectedPass = info.status === 'passed' && info.errors.length > 0
  return failed || unexpectedPass
}

/** 错误对象 → 可读摘要；只取前 6 行栈，避免把整份 trace 塞进 json */
function summarizeErrors(info: TestInfo): string {
  return info.errors
    .map((e) => `${e.message || ''}${e.stack ? `\n${e.stack.split('\n').slice(0, 6).join('\n')}` : ''}`)
    .join('\n\n---\n\n')
}

async function attach(info: TestInfo, dir: string, entries: Array<[string, string, string]>) {
  for (const [name, file, contentType] of entries) {
    const full = path.join(dir, file)
    if (!fs.existsSync(full)) continue
    try {
      await info.attach(name, { path: full, contentType })
    } catch {
      /* ignore */
    }
  }
}

/**
 * API / 无页面用例的核心取证：不需要浏览器，只落文本与结构化上下文。
 *
 * 与页面取证共用文件名；页面取证在本 fixture 之前结束（UI 用例的 auto fixture 声明更靠后，
 * teardown 逆序），因此这里只在文件不存在时写入，避免用「没有 page」的版本覆盖更完整的现场。
 */
export async function captureCore(info: TestInfo, trace: ApiTraceEntry[] = []) {
  if (!isFailed(info)) return

  const caseId = caseIdOf(info.title)
  let dir: string
  try {
    dir = caseDir(caseId)
  } catch {
    return
  }

  const wrote: Array<[string, string, string]> = []

  try {
    const text = [
      `status: ${info.status}`,
      `expected: ${info.expectedStatus}`,
      `retry: ${info.retry}`,
      `duration: ${info.duration}ms`,
      '',
      summarizeErrors(info)
    ].join('\n')
    fs.writeFileSync(path.join(dir, '99-error.txt'), text, 'utf8')
    wrote.push(['自动取证（错误摘要）', '99-error.txt', 'text/plain'])
  } catch {
    /* ignore */
  }

  const jsonPath = path.join(dir, '99-failure.json')
  if (!fs.existsSync(jsonPath)) {
    const record = {
      caseId,
      title: info.title,
      project: info.project.name,
      status: info.status,
      expectedStatus: info.expectedStatus,
      retry: info.retry,
      durationMs: info.duration,
      url: null,
      errorSummary: summarizeErrors(info).slice(0, 4_000),
      apiTraceTail: trace.slice(-50),
      capturedAt: new Date().toISOString()
    }
    try {
      fs.writeFileSync(jsonPath, JSON.stringify(record, null, 2), 'utf8')
      wrote.push(['自动取证（失败上下文）', '99-failure.json', 'application/json'])
    } catch {
      /* ignore */
    }
  }

  const netPath = path.join(dir, '99-network.json')
  if (trace.length && !fs.existsSync(netPath)) {
    try {
      fs.writeFileSync(netPath, JSON.stringify(trace.slice(-NETWORK_LIMIT), null, 2), 'utf8')
      wrote.push(['自动取证（接口记录）', '99-network.json', 'application/json'])
    } catch {
      /* ignore */
    }
  }

  await attach(info, dir, wrote)
}

/**
 * 页面取证：截图、可见文本、页面源码、控制台、网络。
 * 只在页面用例（src/fixtures/ui.ts）里挂载，接口用例不再触发浏览器。
 */
export async function capturePage(
  page: Page,
  info: TestInfo,
  extra: { console: string[]; network: NetworkEntry[] }
) {
  if (!isFailed(info)) return
  if (page.isClosed()) return

  const caseId = caseIdOf(info.title)
  let dir: string
  try {
    dir = caseDir(caseId)
  } catch {
    return
  }

  const wrote: Array<[string, string, string]> = []

  try {
    await page.screenshot({
      path: path.join(dir, '99-failure.png'),
      animations: 'disabled',
      fullPage: false,
      timeout: 10_000
    })
  } catch {
    /* 页面可能已崩溃，截图失败不影响后续文本取证 */
  }

  try {
    const body = await page.locator('body').innerText({ timeout: 5_000 })
    fs.writeFileSync(path.join(dir, '99-failure-body.txt'), body, 'utf8')
  } catch {
    /* ignore */
  }

  // 参考项目 AllureHelper 的附件清单：截图之外还要有页面源码、控制台、网络，
  // 否则「元素没出现」只能靠猜——是接口 500、前端报错，还是根本没发请求。
  try {
    const html = await page.content()
    fs.writeFileSync(path.join(dir, '99-page.html'), html.slice(0, 800_000), 'utf8')
  } catch {
    /* ignore */
  }

  if (extra.console.length) {
    try {
      fs.writeFileSync(path.join(dir, '99-console.txt'), extra.console.join('\n'), 'utf8')
    } catch {
      /* ignore */
    }
  }

  if (extra.network.length) {
    try {
      fs.writeFileSync(path.join(dir, '99-network.json'), JSON.stringify(extra.network, null, 2), 'utf8')
    } catch {
      /* ignore */
    }
  }

  const record = {
    caseId,
    title: info.title,
    project: info.project.name,
    status: info.status,
    expectedStatus: info.expectedStatus,
    retry: info.retry,
    durationMs: info.duration,
    url: page.url(),
    errorSummary: summarizeErrors(info).slice(0, 4_000),
    consoleTail: extra.console.slice(-50),
    networkTail: extra.network.slice(-50),
    capturedAt: new Date().toISOString()
  }
  try {
    fs.writeFileSync(path.join(dir, '99-failure.json'), JSON.stringify(record, null, 2), 'utf8')
  } catch {
    /* ignore */
  }

  await attach(info, dir, [
    ['自动取证（失败截图）', '99-failure.png', 'image/png'],
    ['自动取证（页面文本）', '99-failure-body.txt', 'text/plain'],
    ['自动取证（页面源码）', '99-page.html', 'text/html'],
    ['自动取证（控制台）', '99-console.txt', 'text/plain'],
    ['自动取证（网络）', '99-network.json', 'application/json'],
    ['自动取证（失败上下文）', '99-failure.json', 'application/json']
  ])
}

/**
 * 带失败自动取证的 test（不含页面）：
 *   - `apiTrace`：本次用例的接口调用记录，由 src/clients/api-client 写入；
 *   - `_autoEvidence`：用例结束后落核心证据。
 * 页面取证在 src/fixtures/ui.ts 里另外挂载，避免接口用例被拖进浏览器。
 */
export const test = base.extend<{ apiTrace: ApiTraceEntry[]; _autoEvidence: void }>({
  apiTrace: async ({}, use) => {
    await use([])
  },
  _autoEvidence: [
    async ({ apiTrace }, use, info) => {
      await use()
      await captureCore(info, apiTrace)
    },
    { auto: true }
  ]
})

export { expect }
