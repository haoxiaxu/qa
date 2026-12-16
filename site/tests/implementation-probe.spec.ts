import fs from 'node:fs'
import path from 'node:path'
import { test, type Response } from '@playwright/test'
import { installPolicyGuard } from '../../scripts/site/lib/policy-guard.mjs'
import { loadPolicy, entryToRegExp } from '../../scripts/site/lib/request-policy.mjs'
import { primeSiteSession, type SiteRole } from '../lib/session'

/**
 * WP5-D Lite 只读实现探测采集器。
 *
 * 与 inventory.spec.ts 同一定位：采集器，不断言产品对错。
 * 复用巡检的登录态注入与请求守卫（config/site/request-policy.json），
 * 不扩大写白名单；对同一查询接口用不同输入做只读查询并记录请求/响应事实，
 * 供实现核对判断「参数是否真正参与业务处理 / 是否固定返回」。
 *
 * 输入：IMPL_PROBE_SPEC 指向 JSON { outFile, role, pages:[{id,path,mainQuery,placeholders}], inputs:[] }
 * 输出：outFile（逐页基线 + 各输入观察），同目录 probe-decisions.json（守卫裁决留痕）。
 */

const SPEC_FILE = String(process.env.IMPL_PROBE_SPEC || '').trim()
const QUERY_WAIT = Number(process.env.IMPL_QUERY_WAIT_MS || 8_000)

function readJson(file: string, fallback: any = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

type Capture = {
  observed: boolean; status: number | null; code: number | null; recordCount: number | null
  total: number | null; signature: string; firstRow: string; postData: string; blocked: boolean
}

async function capture(response: Response | undefined, blocked: () => boolean): Promise<Capture> {
  const empty: Capture = { observed: false, status: null, code: null, recordCount: null, total: null, signature: '', firstRow: '', postData: '', blocked: false }
  if (!response) return { ...empty, blocked: blocked() }
  const postData = response.request().postData() || ''
  let text = ''
  try { text = (await response.text()).slice(0, 300_000) } catch { /* 响应体已不可读 */ }
  let parsed: any = null
  try { parsed = JSON.parse(text) } catch { /* 非 JSON 响应 */ }
  const records = Array.isArray(parsed?.data?.records) ? parsed.data.records : (Array.isArray(parsed?.data) ? parsed.data : [])
  const signature = JSON.stringify(records.slice(0, 10).map((row: any) => ({
    id: row?.id ?? null, title: row?.activityTitle ?? row?.title ?? row?.name ?? null,
  })))
  return {
    observed: true, status: response.status(), code: parsed?.code ?? null,
    recordCount: records.length, total: parsed?.data?.total ?? null,
    signature, firstRow: String(records[0]?.activityTitle ?? records[0]?.title ?? records[0]?.name ?? '').slice(0, 80),
    postData: postData.slice(0, 2000), blocked: false,
  }
}

test('@impl 只读实现探测', async ({ context }) => {
  test.setTimeout(10 * 60_000)
  if (!SPEC_FILE || !fs.existsSync(SPEC_FILE)) throw new Error('缺少 IMPL_PROBE_SPEC 探测清单')
  const spec = readJson(SPEC_FILE)
  if (!spec?.outFile || !Array.isArray(spec.pages) || !Array.isArray(spec.inputs)) throw new Error('IMPL_PROBE_SPEC 结构不完整')
  const baseUrl = String(process.env.BASE_URL || '')
  if (!baseUrl) throw new Error('.env 缺少 BASE_URL')
  const origin = new URL(baseUrl).origin
  const role = (spec.role || 'admin') as SiteRole
  const policy = loadPolicy(path.join(process.cwd(), 'config/site/request-policy.json'))
  await primeSiteSession(context, role)
  const guard = await installPolicyGuard(context, { policy, origin })
  if (context.serviceWorkers().length > 0) throw new Error('检测到 Service Worker：只读守卫无法覆盖，保持 serviceWorkers: "block"')

  const results: any[] = []
  for (const pageSpec of spec.pages) {
    const page = await context.newPage()
    const decisionStart = guard.decisions.length
    const pattern = entryToRegExp(String(pageSpec.mainQuery.url).split('?')[0])
    const method = String(pageSpec.mainQuery.method || 'GET').toUpperCase()
    const matches = (candidate: Response) => {
      try {
        return pattern.test(new URL(candidate.url()).pathname) && candidate.request().method().toUpperCase() === method
      } catch { return false }
    }
    const blockedNow = () => guard.decisions.slice(decisionStart).some((item: any) => {
      if (item.action !== 'block') return false
      try { return pattern.test(new URL(item.url).pathname) } catch { return false }
    })
    const record: any = { id: pageSpec.id, path: pageSpec.path, baseline: null, probes: [], error: '' }
    try {
      const target = new URL(pageSpec.path, origin).toString()
      let wait = page.waitForResponse(matches, { timeout: QUERY_WAIT }).catch(() => undefined)
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      record.baseline = await capture(await wait, blockedNow)
      await page.waitForTimeout(500)
      for (const input of spec.inputs) {
        const item: any = { input, observed: false, status: null, code: null, recordCount: null, signature: '', firstRow: '', requestContainsInput: false, identicalToBaseline: false, error: '' }
        try {
          let box = null as any
          for (const placeholder of pageSpec.placeholders || []) {
            const candidate = page.getByPlaceholder(placeholder).first()
            if (await candidate.isVisible().catch(() => false)) { box = candidate; break }
          }
          if (!box) box = page.locator('.searchForm input, .search-form input, form input[type="text"], form input:not([type])').first()
          await box.fill(String(input), { timeout: 8_000 })
          const button = page.getByRole('button', { name: /查\s*询|搜\s*索/ }).first()
          wait = page.waitForResponse(matches, { timeout: QUERY_WAIT }).catch(() => undefined)
          if (await button.isVisible().catch(() => false)) await button.click({ timeout: 8_000 })
          else await box.press('Enter')
          const response = await wait
          const observed = await capture(response, blockedNow)
          Object.assign(item, observed, {
            requestContainsInput: observed.postData.includes(String(input)),
            identicalToBaseline: Boolean(record.baseline?.observed && observed.observed &&
              observed.signature === record.baseline.signature && observed.recordCount === record.baseline.recordCount),
          })
        } catch (error: any) {
          item.error = String(error?.message || error).slice(0, 200)
        }
        record.probes.push(item)
      }
      try {
        record.visibleRows = await page.locator('.el-table__body-wrapper tbody tr, table tbody tr').count()
      } catch { record.visibleRows = null }
    } catch (error: any) {
      record.error = String(error?.message || error).slice(0, 300)
    } finally {
      await Promise.race([page.close().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 5000))])
    }
    record.blockedRequests = guard.decisions.slice(decisionStart).filter((item: any) => item.action === 'block')
      .map((item: any) => ({ method: item.method, url: item.url, reason: item.reason })).slice(0, 30)
    results.push(record)
    writeJson(spec.outFile, results)
    console.log(`[impl-probe] ${record.id} baseline=${record.baseline?.observed ? 'observed' : 'missing'} probes=${record.probes.length} ${record.error}`)
  }
  writeJson(spec.outFile, results)
  writeJson(path.join(path.dirname(spec.outFile), 'probe-decisions.json'), guard.decisions)
})