import { mustBeTruthy, shouldContainText } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

/**
 * ui.dialogGuard —— 弹窗必填拦截（判定表的「漏项」分支）。
 *
 * 专业用例里，每个提交型弹窗都有一组「不填就点确定」的负向用例：
 * 积分兑换不选权益、不选成果、积分不足；批量导入不选文件。
 * 这些分支的判据是两条同时成立：**弹窗不能关闭** + **必须给出提示**。
 *
 * 只验「弹窗还在」会被无提示的静默失败骗过；只验「有提示」会被误关的弹窗骗过。
 */
export async function dialogGuard(
  pages: UiOraclePages,
  spec: { page: string; entry: string; submitText: string; expectMessage: string[]; via?: string[]; path?: string },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  if ((spec as any).path) await target.gotoPath(String((spec as any).path))
  else await target.goto()

  if (spec.via?.length) {
    const walk = await target.followPath(spec.via)
    mustBeTruthy(
      walk.ok,
      `${meta.id} 第 ${spec.via.indexOf(walk.stoppedAt) + 1} 步「${walk.stoppedAt}」点不进去，无法到达「${spec.entry}」所在的页面` +
        (walk.candidates.length ? `（相近文案：${walk.candidates.join('、')}）` : '')
    )
  }

  const opened = await target.clickEntry(spec.entry)
  mustBeTruthy(opened, `${meta.id} 未找到入口「${spec.entry}」`)

  let dialog = await target.dialogInfo()
  for (let i = 0; i < 10 && !dialog.visible; i++) {
    await wait(300)
    dialog = await target.dialogInfo()
  }
  mustBeTruthy(dialog.visible, `${meta.id} 点击「${spec.entry}」后没有弹出弹窗`)

  const submitted = await target.clickInDialog(spec.submitText)
  mustBeTruthy(submitted, `${meta.id} 弹窗里没有「${spec.submitText}」按钮`)

  await wait(800)
  const after = await target.dialogInfo()
  mustBeTruthy(
    after.visible,
    `${meta.id} 必填项未填就点「${spec.submitText}」，弹窗却被关闭（漏了拦截）`
  )

  // 提示可能在弹窗内，也可能是全局 toast，两处都查
  const text = `${after.text}\n${await target.pageText()}`
  for (const message of spec.expectMessage) {
    shouldContainText(text, message, `${meta.id} 缺少「${message}」提示，用户不知道哪里没填`)
  }
}
