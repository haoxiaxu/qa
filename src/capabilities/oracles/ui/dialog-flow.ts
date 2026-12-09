import { mustBeTruthy, shouldContainAll, shouldContainText } from '../../assert-strength'
import type { UiOraclePages } from '../../oracle-context'
import type { OracleMeta } from '../index'

const targetOf = (pages: UiOraclePages, key: string) =>
  key === 'promotion' ? pages.promotion
    : key === 'assistant' ? pages.assistant
    : key === 'detail' ? pages.detail
    : key === 'activity' ? pages.activity
    : pages.market

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * ui.dialogFlow —— 入口 → 弹窗契约（1.6-3.1.1 已订阅报表弹窗、1.6-3.3 积分权益兑换弹窗）。
 *
 * 需求口径：点击入口后必须弹出弹窗，弹窗里要有指定文案、按钮、单选组；
 * 点取消要能关掉且页面状态不变。
 *
 * 断言的是「弹窗里有什么」，不是「弹窗长得像什么」：文案与控件都来自用例的
 * expectMessage / expectButtons，解释器不写死任何业务词。
 */
export async function dialogFlow(
  pages: UiOraclePages,
  spec: {
    page: string
    entry: string
    expectMessage: string[]
    expectButtons?: string[]
    expectRadioGroup?: string
    cancelText?: string
    /** 进入第一个弹窗后再点这个按钮，断言第二个弹窗（如「取消订阅」的二次确认） */
    thenClick?: string
      /** 进入该入口前要先点的路径（如 成果推广 →「进入活动」） */
      via?: string[]
    /** 直接指定路由（如 /newsSection），用于需求指向的页面不在模块首页时 */
    path?: string
  },
  meta: OracleMeta
): Promise<void> {
  const target = targetOf(pages, spec.page)
  if ((spec as any).path) await target.gotoPath(String((spec as any).path))
  else await target.goto()

  const clicked = await target.clickEntry(spec.entry)
  mustBeTruthy(clicked, `${meta.id} 未找到入口「${spec.entry}」，无法打开弹窗`)

  // 弹窗有过渡动画，轮询等它真正可见，而不是固定 sleep 后赌一次
  let dialog = await target.dialogInfo()
  for (let i = 0; i < 10 && !dialog.visible; i++) {
    await wait(300)
    dialog = await target.dialogInfo()
  }
  mustBeTruthy(dialog.visible, `${meta.id} 点击「${spec.entry}」后没有弹出任何弹窗`)

  // 二次确认类需求：先点弹窗里的操作项，再断言第二个弹窗
  if (spec.thenClick) {
    const opened = await target.clickInDialog(spec.thenClick)
    mustBeTruthy(opened, `${meta.id} 第一个弹窗里没有「${spec.thenClick}」可点`)
    let second = await target.dialogInfo()
    for (let i = 0; i < 10 && !second.text.includes(spec.expectMessage[0]); i++) {
      await wait(300)
      second = await target.dialogInfo()
    }
    mustBeTruthy(second.visible, `${meta.id} 点击「${spec.thenClick}」后没有弹出二次确认`)
    dialog = second
  }

  for (const text of spec.expectMessage) {
    shouldContainText(dialog.text, text, `${meta.id} 弹窗缺少文案「${text}」`)
  }

  if (spec.expectButtons?.length) {
    shouldContainAll(dialog.buttons, spec.expectButtons, `${meta.id} 弹窗缺少按钮`)
  }

  if (spec.expectRadioGroup) {
    mustBeTruthy(
      dialog.radios.length > 0 || dialog.text.includes(spec.expectRadioGroup),
      `${meta.id} 弹窗缺少单选组「${spec.expectRadioGroup}」（取到单选 ${dialog.radios.length} 个）`
    )
  }

  // 取消必须能关掉：关不掉说明弹窗是死胡同
  const cancelText = spec.cancelText || '取消'
  const closed = await target.clickInDialog(cancelText)
  mustBeTruthy(closed, `${meta.id} 弹窗没有「${cancelText}」按钮，无法退出`)
  await wait(500)
  const after = await target.dialogInfo()
  mustBeTruthy(!after.visible, `${meta.id} 点击「${cancelText}」后弹窗仍未关闭`)
}
