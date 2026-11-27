import 'dotenv/config'
import { chromium } from 'playwright'

const token = process.env.TOKEN || ''
const userInfo = JSON.stringify({
  id: '1',
  account: 'admin',
  nickName: '超管123',
  roles: [{ id: '1', roleName: '超级管理员' }],
  whetherAdmin: true
})
const BASE = process.env.BASE_URL

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } })
await ctx.addInitScript(
  ({ token, userInfo }) => {
    try {
      sessionStorage.setItem('token', token)
      sessionStorage.setItem('userInfo', userInfo)
    } catch {}
  },
  { token, userInfo }
)
const page = await ctx.newPage()

await page.goto(`${BASE}/achievementfair/detail/1983779096488710146`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
const detailText = await page.locator('body').innerText()
console.log('[详情] 含「收藏」:', /收藏/.test(detailText), '| 含「已收藏」:', /已收藏/.test(detailText))
console.log('[详情] 精确「收藏」按钮:', await page.getByRole('button', { name: /^收藏$|^已收藏$/ }).count())
console.log('[详情] 查看联系人:', await page.getByText(/查看联系人|联系电话|联系方式/).count())
console.log('[详情] 下载:', await page.getByText(/下载/).count())

await page.goto(`${BASE}/promotionManage/detail?recordId=2125113674813689856&fromManage=1`, {
  waitUntil: 'domcontentloaded'
})
await page.waitForTimeout(4000)
const actText = await page.locator('body').innerText()
console.log('[活动] .refresh-btn:', await page.locator('.refresh-btn').count(), '| 「换一批」文本:', await page.getByText('换一批').count())
console.log('[活动] 点赞:', await page.getByText(/^点赞/).count(), '| 点踩:', await page.getByText(/^点踩/).count())
console.log('[活动] textarea:', await page.locator('textarea').count())
console.log('[活动] 正文前 200 字:', actText.replace(/\s+/g, ' ').slice(0, 200))

await browser.close()
