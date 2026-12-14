import { expect as pwExpect } from '@playwright/test'
import { EXPECT_PREDICATES, PAGE_REF } from '../../../../config/expects.mjs'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta, OracleTestInfo } from '../index'
import { UI_ACTIONS, UI_ELEMENTS } from '../../../pages/elements'

/**
 * ui.expect —— 声明式界面断言。
 *
 * 用例表里长这样（AI 生成的长尾场景走这条，不再为每个场景写一个 TS 解释器）：
 *
 *   "assert": {
 *     "type": "ui.expect",
 *     "setup": [{ "action": "open.applyDialog" }, { "action": "click.cancel" }],
 *     "checks": [
 *       { "ref": "dialog.root", "pred": "hidden" },
 *       { "ref": "@page", "pred": "urlContains", "value": "/achievementfair/detail/" }
 *     ]
 *   }
 *
 * 设计取舍：
 *   - 只支持**语义 ref + 谓词**，不支持 CSS、XPath、nth-child；选择器只允许在 pages 层；
 *   - 每条 check 独立断言，失败信息带 ref/谓词/期望值/实际值，评审不用回看脚本；
 *   - 谓词实现必须「强」：文本比对忽略空白但不忽略字符，计数用轮询等渲染稳定，
 *     避免「元素还没渲染就判 hidden」这类假绿。
 */

type Check = { ref: string; pred: string; value?: any }
type Setup = { action: string; args?: Record<string, any> }

export async function expect(
  pages: UiOraclePages,
  spec: { setup?: Setup[]; checks?: Check[] },
  meta: OracleMeta,
  testInfo?: OracleTestInfo
): Promise<void> {
  const ctx = { pages: { detail: pages.detail } }

  for (const [i, step] of (spec.setup || []).entries()) {
    const run = UI_ACTIONS[step.action]
    if (!run) {
      throw new Error(
        `${meta.id} 的前置动作 "${step.action}" 未注册。可用动作：${Object.keys(UI_ACTIONS).join('、')}。` +
          '修法：在 src/pages/elements.ts 的 UI_ACTIONS 增加语义动作（不要在这里写选择器）。'
      )
    }
    try {
      await run(ctx, step.args || {})
    } catch (e: any) {
      throw new Error(`${meta.id} 前置动作第 ${i + 1} 步 "${step.action}" 失败：${e?.message || e}`)
    }
  }

  const checks = spec.checks || []
  if (!checks.length) {
    throw new Error(
      `${meta.id} 的 ui.expect 没有任何 checks。只跑链路不验语义的用例不允许进表；` +
        '修法：补 checks，或换用具名解释器。'
    )
  }

  const actuals: Array<{ expectedId: string; expected: any; actual: any; passed: boolean }> = []
  for (const [i, check] of checks.entries()) {
    // config 是 .mjs，类型推断拿不到索引签名；这里按运行时契约取值，并用 selftest 兜住口径漂移
    const rules = EXPECT_PREDICATES as Record<string, { value: boolean | 'object'; summary: string }>
    const rule = rules[check.pred]
    if (!rule) {
      throw new Error(
        `${meta.id} 的谓词 "${check.pred}" 未注册。可用谓词：${Object.keys(EXPECT_PREDICATES).join('、')}。` +
          '修法：在 config/expects.mjs 增加口径，并在 expect.ts 增加同名实现。'
      )
    }
    if (rule.value && check.value === undefined) {
      throw new Error(`${meta.id} 的谓词 "${check.pred}" 需要 value（${rule.summary}）`)
    }
    if (!rule.value && check.value !== undefined) {
      throw new Error(`${meta.id} 的谓词 "${check.pred}" 不接受 value（${rule.summary}），多余取值会被忽略，先删掉`)
    }
    try {
      await runCheck(pages, check, meta)
      actuals.push(await recordActual(pages, check, i, true, meta))
    } catch (error) {
      actuals.push(await recordActual(pages, check, i, false, meta))
      await attachActuals(testInfo, actuals)
      throw error
    }
  }
  await attachActuals(testInfo, actuals)
}

/** 实际值附件：只读观测，不改变断言的通过/失败。 */
async function attachActuals(testInfo: OracleTestInfo | undefined, actuals: any[]): Promise<void> {
  if (!testInfo?.attach) return
  try {
    await testInfo.attach('actual-values', { body: JSON.stringify(actuals), contentType: 'application/json' })
  } catch {
    // 附件失败不能反过来把一条本来通过的断言判失败；缺实际值时 Excel 会显示「未记录实际值」。
  }
}

function expectedOf(check: Check): any {
  if (check.value !== undefined) return check.value
  if (check.pred === 'visible' || check.pred === 'enabled') return true
  if (check.pred === 'hidden' || check.pred === 'disabled') return false
  if (check.pred === 'textNonEmpty') return '非空'
  return null
}

async function recordActual(
  pages: UiOraclePages,
  check: Check,
  index: number,
  passed: boolean,
  meta?: OracleMeta
): Promise<{ expectedId: string; expected: any; actual: any; passed: boolean }> {
  // 优先用用例的真实预期编号；只有旧用例没有 expected 时才退回 E{n}，不能依赖编号顺序永远一致。
  const expectedId = meta?.expectedIds?.[index] || `E${index + 1}`
  const record = { expectedId, expected: expectedOf(check), actual: null as any, passed }
  try {
    record.actual = await readActual(pages, check)
  } catch {
    record.actual = null
  }
  return record
}

/** 逐条谓词的真实观测值。读不到时返回 null，绝不编造。 */
async function readActual(pages: UiOraclePages, check: Check): Promise<any> {
  if (check.ref === PAGE_REF) {
    if (!['urlContains', 'urlEquals'].includes(check.pred)) return null
    return new URL(pages.detail.url()).pathname
  }
  const resolve = UI_ELEMENTS[check.ref]
  if (!resolve) return null
  const locator = resolve({ detail: pages.detail })
  const first = locator.first()
  if (check.pred === 'count' || check.pred === 'countGte') return await locator.count()
  if (check.pred === 'hasText') return await locator.filter({ hasText: String(check.value) }).count()
  if (check.pred === 'visible') {
    try { return await first.isVisible() } catch { return false }
  }
  if (check.pred === 'hidden') {
    try { return !(await first.isVisible()) } catch { return true }
  }
  if (check.pred === 'enabled') {
    try { return await first.isEnabled() } catch { return false }
  }
  if (check.pred === 'disabled') {
    try { return !(await first.isEnabled()) } catch { return true }
  }
  if (check.pred === 'valueEquals') {
    try { return await first.inputValue() } catch { return null }
  }
  if (check.pred === 'attrEquals') {
    const name = String((check.value as any)?.name || '')
    if (!name) return null
    try { return await first.getAttribute(name) } catch { return null }
  }
  try { return (await first.innerText()).trim() } catch { return null }
}

async function runCheck(pages: UiOraclePages, check: Check, meta: OracleMeta): Promise<void> {
  const at = `${meta.id}｜${check.ref} ${check.pred}`
  const value = check.value

  // URL 类：ref 固定 @page，比较 pathname，避免环境域名差异造成假红
  if (check.ref === PAGE_REF) {
    if (!['urlContains', 'urlEquals'].includes(check.pred)) {
      throw new Error(`${at}：ref=@page 只支持 urlContains / urlEquals`)
    }
    const pathname = () => new URL(pages.detail.url()).pathname
    if (check.pred === 'urlContains') {
      await pwExpect.poll(pathname, { message: `${at}：期望地址包含 ${value}` }).toContain(String(value))
    } else {
      await pwExpect.poll(pathname, { message: `${at}：期望地址等于 ${value}` }).toBe(String(value))
    }
    return
  }

  const resolve = UI_ELEMENTS[check.ref]
  if (!resolve) {
    throw new Error(
      `${at}：元素 ref 未注册。可用 ref：${Object.keys(UI_ELEMENTS).join('、')}。` +
        '修法：在 src/pages/elements.ts 注册语义 ref，或改用已有 ref。'
    )
  }
  const locator = resolve({ detail: pages.detail })
  const first = locator.first()

  switch (check.pred) {
    case 'visible':
      await pwExpect(first, `${at}：元素应可见`).toBeVisible()
      break
    case 'hidden':
      await pwExpect(first, `${at}：元素不应可见`).toBeHidden()
      break
    case 'textEquals':
      await pwExpect
        .poll(async () => norm(await innerTextSafe(first)), { message: `${at}：文本应等于「${value}」` })
        .toBe(norm(String(value)))
      break
    case 'textContains':
      await pwExpect
        .poll(async () => norm(await innerTextSafe(first)), { message: `${at}：文本应包含「${value}」` })
        .toContain(norm(String(value)))
      break
    case 'hasText':
      await pwExpect(locator.filter({ hasText: String(value) }), `${at}：应存在包含「${value}」的元素`).not.toHaveCount(0)
      break
    case 'textNonEmpty':
      await pwExpect
        .poll(async () => (await innerTextSafe(first)).trim(), { message: `${at}：文本不应为空` })
        .not.toBe('')
      break
    case 'count':
      await pwExpect.poll(() => locator.count(), { message: `${at}：数量应等于 ${value}` }).toBe(Number(value))
      break
    case 'countGte':
      await pwExpect.poll(() => locator.count(), { message: `${at}：数量应 ≥ ${value}` }).toBeGreaterThanOrEqual(Number(value))
      break
    case 'enabled':
      await pwExpect(first, `${at}：应可点击`).toBeEnabled()
      break
    case 'disabled':
      await pwExpect(first, `${at}：应禁用`).toBeDisabled()
      break
    case 'attrEquals': {
      const name = String(value?.name || '')
      const want = String(value?.value ?? '')
      if (!name) throw new Error(`${at}：attrEquals 需要 value.name`)
      await pwExpect
        .poll(async () => ((await first.getAttribute(name)) ?? '').trim(), {
          message: `${at}：属性 ${name} 应等于「${want}」`
        })
        .toBe(want)
      break
    }
    default:
      throw new Error(`${at}：谓词未实现（config 与 expect.ts 不一致）`)
  }
}

function norm(s: string): string {
  return s.replace(/\s+/g, '')
}

async function innerTextSafe(locator: { innerText(): Promise<string> }): Promise<string> {
  try {
    return await locator.innerText()
  } catch {
    return ''
  }
}