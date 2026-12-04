import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { resolveEvidenceRoot } from '../../scripts/lib/evidence-path.mjs'

/**
 * 用例内**手工**截图/文本证据（区别于 evidence-auto 的失败自动取证）。
 *
 * 归属：本文件原先在 specs/ui/ 下，只有 UI 用例能用；重组目录后接口用例也要留证据，
 * 而 specs/ 下放非 spec 文件会被 Playwright 当成用例收集，因此移到 fixtures 层。
 *
 * 批次隔离：跟着当前批次走，不再写到固定目录。
 * 旧实现写死 `reports/evidence/<caseId>`，同一用例多轮执行会互相覆盖，
 * 结果就是「附件数量对得上、内容早已不是这一轮的」。
 */
const RUN_ID = process.env.PW_RUN_ID?.trim() || 'local-unattributed'
const OFFICIAL = process.env.PW_RUN_ID_OFFICIAL === '1'
// 路径规则本体在 scripts/lib/evidence-path.mjs（与 evidence-auto 共用），这里不再复刻一份
const ROOT = path.resolve(resolveEvidenceRoot(RUN_ID, OFFICIAL ? '1' : ''))

function ensure(caseId: string) {
  const dir = path.join(ROOT, caseId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const slug = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40)

/** 整屏截图，记录执行步骤。
 * 截图属于证据，不应改变用例判定：字体/动画卡住导致 screenshot 超时时，
 * 降级为 allow 动画再试一次，仍失败只告警，不把一条已通过的业务用例判红。 */
export async function shot(page: Page, caseId: string, index: number, name: string) {
  const file = path.join(ensure(caseId), `${String(index).padStart(2, '0')}-${slug(name)}.png`)
  try {
    await page.screenshot({ path: file, animations: 'disabled', timeout: 10_000 })
  } catch (e) {
    console.warn(`[evidence] 截图超时，降级重试：${file}（${e instanceof Error ? e.message.split('\n')[0] : e}）`)
    // 卡住的是 page.screenshot 内部的「等待 document.fonts.ready」。
    // 截图期间强制本地无衬线字体，绕开永远等不到的外部字体，同时不动页面本身。
    await page
      .screenshot({
        path: file,
        animations: 'allow',
        timeout: 8_000,
        style: '*, *::before, *::after { font-family: Arial, "Microsoft YaHei", sans-serif !important; }'
      })
      .catch((e2) => {
        console.warn(
          `[evidence] 截图最终失败（不影响用例判定）：${file}（${e2 instanceof Error ? e2.message.split('\n')[0] : e2}）`
        )
      })
  }
  return file
}

/** 元素截图，聚焦断言对象 */
export async function shotOf(locator: Locator, caseId: string, index: number, name: string) {
  const file = path.join(ensure(caseId), `${String(index).padStart(2, '0')}-${slug(name)}.png`)
  await locator
    .screenshot({ path: file, animations: 'disabled', timeout: 10_000 })
    .catch(async () => {
      await locator
        .page()
        .screenshot({ path: file, animations: 'allow', timeout: 5_000 })
        .catch((e) =>
          console.warn(
            `[evidence] 元素/页面截图失败（不影响用例判定）：${file}（${e instanceof Error ? e.message.split('\n')[0] : e}）`
          )
        )
    })
  return file
}

/** 保存当前页面可见文本，作为可读证据 */
export async function saveBody(page: Page, caseId: string, name: string) {
  const text = await page.locator('body').innerText().catch(() => '')
  const file = path.join(ensure(caseId), `${slug(name)}.txt`)
  fs.writeFileSync(file, text, 'utf8')
  return file
}
