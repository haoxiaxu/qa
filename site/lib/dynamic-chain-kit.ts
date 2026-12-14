import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page, Response } from '@playwright/test'
import { parseJsonLossless, parseJsonLosslessOrNull } from '../../scripts/site/lib/chain-kit.mjs'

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

/**
 * 落盘错误文本前脱敏：Playwright/网络异常的 call log 可能回显请求头，
 * 审计与 chain.json 中不得保留 token / authorization。
 */
export function redactSensitiveText(text: unknown, secrets: string[] = []) {
  let out = String(text ?? '')
  for (const secret of secrets) {
    if (secret && secret.length >= 8) out = out.split(secret).join('***REDACTED***')
  }
  out = out
    .replace(/((?:x-)?token\s*["']?\s*[:=]\s*["']?)([^\s"',}\]]+)/gi, '$1***REDACTED***')
    .replace(/(authorization\s*["']?\s*[:=]\s*["']?)(?:bearer\s+)?[^\s"',}\]]+/gi, '$1***REDACTED***')
  return out.slice(0, 300)
}

export async function readJsonResponse(response: Response | undefined | null) {
  if (!response) return null
  try {
    // 无损解析：19 位 ID 即使被后端以数字下发也不能在 JSON.parse 阶段丢精度。
    return parseJsonLossless(await response.text())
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
export type MenuBootstrapResult = {
  attempted: boolean
  observed: boolean
  method: 'GET'
  url: string
  httpStatus: number | null
  code: number | null
  menuCount: number | null
  source: string
  /** success | http-error | biz-error | network-error */
  outcome: 'success' | 'http-error' | 'biz-error' | 'network-error'
  error?: string
}

export async function bootstrapRealMenu(
  context: BrowserContext,
  origin: string,
  token: string
): Promise<MenuBootstrapResult> {
  const url = `${origin}/api/auth/menu`
  const result: MenuBootstrapResult = {
    attempted: true,
    observed: false,
    method: 'GET',
    url,
    httpStatus: null,
    code: null,
    menuCount: null,
    source: 'GET /api/auth/menu',
    outcome: 'network-error',
    error: undefined
  }

  try {
    const response = await context.request.get(url, {
      headers: { token, Accept: 'application/json' },
      timeout: 10_000
    })
    result.httpStatus = response.status()
    // 同样走无损解析；菜单本身无长 ID，但保持采集路径一致。
    // 非 JSON 错误页不能覆盖已拿到的 HTTP 状态分类。
    const json = parseJsonLosslessOrNull(await response.text().catch(() => ''))
    result.code = json?.code ?? null
    const menuData = json?.data
    result.menuCount = Array.isArray(menuData) ? menuData.length : null

    if (result.httpStatus !== 200) {
      result.outcome = 'http-error'
      result.error = `菜单接口 HTTP ${result.httpStatus}`
    } else if (result.code !== 0) {
      result.outcome = 'biz-error'
      result.error = `菜单接口业务码 ${result.code}`
    } else {
      result.observed = true
      result.outcome = 'success'
    }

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
    result.outcome = 'network-error'
    result.error = redactSensitiveText((error as Error)?.message || error, [token])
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

export type LabeledControlState = {
  /** 控件当前值；控件不存在时为 ''，但必须结合 present 判断，不能直接当空值比较。 */
  values: Record<string, string>
  /** 对应 el-form-item 与可输入控件是否真实存在。 */
  present: Record<string, boolean>
  /** label 对应的表单项容器是否存在（与控件存在性分开记录，便于报告定位）。 */
  itemPresent: Record<string, boolean>
}

/**
 * 按表单 label 读取文本控件值（input/textarea），并记录控件是否存在。
 * 与 Day 3 相同：只覆盖稳定的基础输入框，下拉/日期/上传由调用方排除。
 *
 * 控件缺失（页面结构变化/未渲染）与“控件存在但值为空”是两种情况：
 * 前者 present=false，调用方必须判不通过而不是按空字符串比对出假 PASS。
 */
export async function readFormStateByLabels(
  page: Page,
  fields: readonly LabeledField[]
): Promise<LabeledControlState> {
  return page.evaluate((fieldList) => {
    const normalizeLabel = (text: string | null | undefined) =>
      String(text || '').replace(/[\s*:：]/g, '')
    const values: Record<string, string> = {}
    const present: Record<string, boolean> = {}
    const itemPresent: Record<string, boolean> = {}

    for (const field of fieldList) {
      const target = normalizeLabel(field.label)
      const items = Array.from(document.querySelectorAll<HTMLElement>('.el-form-item'))
      const item = items.find((element) => {
        const label = normalizeLabel(element.querySelector('.el-form-item__label')?.textContent)
        return label === target || label.includes(target)
      })
      const control = item?.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input')
      itemPresent[field.key] = Boolean(item)
      present[field.key] = Boolean(control)
      values[field.key] = control ? control.value : ''
    }
    return { values, present, itemPresent }
  }, fields)
}

/** 兼容旧调用：只返回值映射；新代码请使用 readFormStateByLabels 以区分控件缺失。 */
export async function readFormValuesByLabels(page: Page, fields: readonly LabeledField[]) {
  const { values } = await readFormStateByLabels(page, fields)
  return values
}

/**
 * 读取 el-descriptions 描述列表，按 label 返回文本，并记录描述项是否存在。
 * Element Plus 把每个描述项渲染成相邻的 label/content 两个 td。
 */
export async function readDescriptionStateByLabels(
  page: Page,
  fields: readonly LabeledField[]
): Promise<LabeledControlState> {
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
    const present: Record<string, boolean> = {}
    const itemPresent: Record<string, boolean> = {}
    for (const field of fieldList) {
      const target = normalizeLabel(field.label)
      if (Object.prototype.hasOwnProperty.call(pairs, target)) {
        values[field.key] = pairs[target]
        present[field.key] = true
        itemPresent[field.key] = true
        continue
      }
      const fuzzyKey = Object.keys(pairs).find((key) => key.includes(target))
      if (fuzzyKey) {
        values[field.key] = pairs[fuzzyKey]
        present[field.key] = true
        itemPresent[field.key] = true
      } else {
        values[field.key] = ''
        present[field.key] = false
        itemPresent[field.key] = false
      }
    }
    return { values, present, itemPresent }
  }, fields)
}

/** 兼容旧调用：只返回值映射；需要区分“描述项缺失”时用 readDescriptionStateByLabels。 */
export async function readDescriptionValues(page: Page, fields: readonly LabeledField[]) {
  const { values } = await readDescriptionStateByLabels(page, fields)
  return values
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
