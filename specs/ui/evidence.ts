import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'

/**
 * 手工截图/文本证据：跟着当前批次走，不再写到固定目录。
 * 旧实现写死 `reports/evidence/<caseId>`，同一用例多轮执行会互相覆盖，
 * 结果就是「附件数量对得上、内容早已不是这一轮的」。
 */
const RUN_ID = process.env.PW_RUN_ID?.trim() || 'local-unattributed'
const OFFICIAL = process.env.PW_RUN_ID_OFFICIAL === '1'
const ROOT = path.resolve(
  OFFICIAL ? `reports/runs/${RUN_ID}/evidence` : `reports/local/${RUN_ID}/evidence`
)

function ensure(caseId: string) {
  const dir = path.join(ROOT, caseId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const slug = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40)

/** 整屏截图，记录执行步骤 */
export async function shot(page: Page, caseId: string, index: number, name: string) {
  const file = path.join(ensure(caseId), `${String(index).padStart(2, '0')}-${slug(name)}.png`)
  await page.screenshot({ path: file, animations: 'disabled' })
  return file
}

/** 元素截图，聚焦断言对象 */
export async function shotOf(locator: Locator, caseId: string, index: number, name: string) {
  const file = path.join(ensure(caseId), `${String(index).padStart(2, '0')}-${slug(name)}.png`)
  await locator.screenshot({ path: file, animations: 'disabled' }).catch(async () => {
    await locator.page().screenshot({ path: file, animations: 'disabled' })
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
