import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page, Response } from '@playwright/test'

/**
 * 动态业务链浏览器执行器共用的“采集原语”（Day 4 从 activity-edit-chain 沉淀）。
 *
 * 只包含与具体业务无关、且在真实浏览器里被验证过的小动作：
 * 读 JSON、判断守卫拦截、截图、注入真实菜单、提取路由 ID、按标签读控件、
 * 汇总写请求。模块的阶段编排（先详情还是先编辑、是否需要搜索浮出数据）
 * 不在这里，避免变成配置驱动的通用流程引擎。
 */

export type GuardDecision = {
  at?: string
  method: string
  url: string
  action: string
  reason: string
  write?: boolean
}

export type GuardLike = {
  decisions: GuardDecision[]
  blockedUrls?: Set<string> | string[]
}

export async function readJsonResponse(response: Response | undefined | null) {
  if (!response) return null
  try {
    return JSON.parse(await response.text())
  } catch {
    return null
  }
}

/** 判断从 decisionStart 之后是否出现过被守卫 block 且满足条件的决策。 */
export function blockedSince(
  guard: GuardLike,
  decisionStart: number,
  matcher: (item: GuardDecision) => boolean
) {
  return guard.decisions.slice(decisionStart).some(
    (item) => item.action === 'block' && matcher(item)
  )
}

export async function captureScreenshot(page: Page, reportDir: string, name: string) {
  try {
    const shotDir = path.join(reportDir, 'shots')
    fs.mkdirSync(shotDir, { recursive: true })
    const file = path.join(shotDir, name)
    await page.screenshot({ path: file, fullPage: false, timeout: 10_000 })
    return path.relative(reportDir, file).split(path.sep).join('/')
  } catch {
    return ''
  }
}

/**
 * 拉取当前 token 的真实菜单并在页面脚本执行前写入 sessionStorage。
 * 不构造任何权限码；按钮是否渲染完全由 /api/auth/menu 的真实结果决定。
 */
export async function bootstrapRealMenu(context: BrowserContext, origin: string, token: string) {
  const result = {
    observed: false,
    httpStatus: null as number | null,
    code: null as number | null,
    menuCount: null as number | null,
    source: 'GET /api/auth/menu',
    error: undefined as string | undefined
  }

  try {
    const response = await context.request.get(`${origin}/api/auth/menu`, {
      headers: { token, Accept: 'application/json' },
      timeout: 10_000
    })
    result.httpStatus = response.status()
    const json = await response.json().catch(() => null)
    result.code = json?.code ?? null
    const menuData = json?.data
    result.menuCount = Array.isArray(menuData) ? menuData.length : null
    result.observed = response.status() === 200 && json?.code === 0

    if (result.observed) {
      await context.addInitScript((menu) => {
        try {
          sessionStorage.setItem('menuList', JSON.stringify(menu))
        } catch {
          /* about:blank 下 sessionStorage 不可用时忽略 */
        }
      }, menuData)
    }
  } catch (error) {
    result.error = String((error as Error)?.message || error).slice(0, 300)
  }

  return result
}

/** 从形如 /patentManage/detail/123?x=1 的路由中提取指定段后的动态 ID。 */
export function extractRouteId(url: string, segment: string) {
  const escaped = segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = String(url || '').match(new RegExp(`/${escaped}/([^/?#]+)`))
  return match ? decodeURIComponent(match[1]) : ''
}

export function deadlineRemaining(started: number, timeoutMs: number) {
  return Math.max(0, timeoutMs - (Date.now() - started))
}

/** 等待表格 loading 遮罩消失；遮罩不存在时不报错。 */
export async function waitForTableSettled(page: Page, timeout = 8_000) {
  await page.locator('.el-loading-mask').first().waitFor({ state: 'hidden', timeout }).catch(() => undefined)
}

type LabeledField = { key: string; label: string }

/**
 * 按表单 label 读取文本控件值（input/textarea）。
 * 与 Day 3 相同：只覆盖稳定的基础输入框，下拉/日期/上传由调用方排除。
 */
export async function readFormValuesByLabels(page: Page, fields: readonly LabeledField[]) {
  return page.evaluate((fieldList) => {
    const normalizeLabel = (text: string | null | undefined) =>
      String(text || '').replace(/[\s*:：]/g, '')
    const values: Record<string, string> = {}

    for (const field of fieldList) {
      const target = normalizeLabel(field.label)
      const items = Array.from(document.querySelectorAll<HTMLElement>('.el-form-item'))
      const item = items.find((element) => {
        const label = normalizeLabel(element.querySelector('.el-form-item__label')?.textContent)
        return label === target || label.includes(target)
      })
      const control = item?.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input')
      values[field.key] = control ? control.value : ''
    }
    return values
  }, fields)
}

/**
 * 读取 el-descriptions 描述列表，按 label 返回文本。
 * Element Plus 把每个描述项渲染成相邻的 label/content 两个 td。
 */
export async function readDescriptionValues(page: Page, fields: readonly LabeledField[]) {
  return page.evaluate((fieldList) => {
    const normalizeLabel = (text: string | null | undefined) =>
      String(text || '').replace(/[\s*:：]/g, '')
    const pairs: Record<string, string> = {}

    document.querySelectorAll('.el-descriptions__body .el-descriptions__table').forEach((table) => {
      table.querySelectorAll<HTMLElement>('.el-descriptions__label').forEach((labelCell) => {
        const label = normalizeLabel(labelCell.textContent)
        const contentCell = labelCell.nextElementSibling as HTMLElement | null
        // 注意：值只能折叠连续空白，不能像 label 那样删除全部空白，
        // 否则 "xin, test" 会被误判成与接口不一致。
        const value = String(contentCell?.textContent || '').replace(/\s+/g, ' ').trim()
        if (label) pairs[label] = value
      })
    })

    const values: Record<string, string> = {}
    for (const field of fieldList) {
      const target = normalizeLabel(field.label)
      if (Object.prototype.hasOwnProperty.call(pairs, target)) {
        values[field.key] = pairs[target]
        continue
      }
      const fuzzyKey = Object.keys(pairs).find((key) => key.includes(target))
      values[field.key] = fuzzyKey ? pairs[fuzzyKey] : ''
    }
    return values
  }, fields)
}

/** 汇总决策中的业务写请求；isWrite 由各模块按自己的写接口路径判定。 */
export function summarizeWriteDecisions(
  guard: GuardLike,
  decisionStart: number,
  isWrite: (pathname: string, method: string) => boolean
) {
  const decisions = guard.decisions.slice(decisionStart)
  const writeRequests: GuardDecision[] = []
  let nonGetRequestCount = 0

  for (const item of decisions) {
    const method = String(item.method || '').toUpperCase()
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) nonGetRequestCount += 1
    let pathname = ''
    try {
      pathname = new URL(item.url).pathname
    } catch {
      pathname = ''
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && isWrite(pathname, method)) {
      writeRequests.push(item)
    }
  }

  return {
    nonGetRequestCount,
    writeCount: writeRequests.length,
    allowedWriteCount: writeRequests.filter((item) => item.action === 'allow').length,
    blockedWriteCount: writeRequests.filter((item) => item.action === 'block').length,
    writeRequests: writeRequests.slice(0, 30).map((item) => ({
      method: item.method,
      url: item.url,
      action: item.action,
      reason: item.reason
    }))
  }
}

/** 等待满足条件的响应；超时返回 undefined，由裁决层区分“未观察到”。 */
export function waitForApiResponse(
  page: Page,
  predicate: (response: Response) => boolean | Promise<boolean>,
  timeoutMs: number
) {
  return page.waitForResponse(predicate, { timeout: timeoutMs }).catch(() => undefined)
}
