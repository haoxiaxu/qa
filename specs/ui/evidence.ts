import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'

const ROOT = path.resolve('reports/evidence')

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
