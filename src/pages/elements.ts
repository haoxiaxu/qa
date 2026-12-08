import type { Locator } from '@playwright/test'
import type { OutcomeDetailPage } from './outcome-detail.page'
import { UI_REFS, UI_ACTION_NAMES } from '../../config/ui-contract.mjs'

/**
 * 语义元素注册表 —— 声明式断言（`ui.expect`）的取数口径。
 *
 * 为什么需要它：具名解释器（ui.cardCount、ui.intentGuard…）每加一个场景就要写一个 TS 文件，
 * AI 生成的用例因此无法落地。这里把「页面上的哪个元素」抽成稳定的 ref，
 * 用例表只引用 ref + 谓词，不再依赖具体选择器；选择器仍然只出现在 pages 层。
 *
 * 约束：
 *   - ref 一律 `<区域>.<元素>` 小写驼峰，命名按业务含义，不按 CSS 类名；
 *   - 新增 ref 必须同时能被至少一条既有用例使用，避免注册表变成选择器垃圾场；
 *   - 元素读不到时返回空 Locator，由谓词给出可读失败信息，不在这里写 if 兜底。
 */

/** 断言可用的页面集合（结构化类型，避免 pages → capabilities 反向依赖） */
export interface ElementPages {
  detail: OutcomeDetailPage
}

export type ElementResolver = (pages: ElementPages) => Locator

export const UI_ELEMENTS: Record<string, ElementResolver> = {
  'dialog.root': (p) => p.detail.dialog,
  'dialog.title': (p) => p.detail.dialogTitle,
  'dialog.message': (p) => p.detail.dialogMessage,
  'dialog.buttons': (p) => p.detail.dialog.getByRole('button'),
  'dialog.radios': (p) => p.detail.dialog.getByRole('radio'),
  'detail.applyButton': (p) => p.detail.applyButton,
  'detail.quoteButton': (p) => p.detail.quoteButton,
  'detail.quoteSheet': (p) => p.detail.quoteSheet
}

/**
 * 前置动作注册表 —— 声明式用例的「怎么做」。
 *
 * 只放**语义动作**（打开哪个页面/点哪个业务按钮），不放「点第 3 个 div」。
 * 参数用 `args` 传，动作内部再决定要不要读取配置，避免用例表里出现路径与选择器。
 */
export type ActionContext = { pages: ElementPages }
export type ActionRunner = (ctx: ActionContext, args: Record<string, any>) => Promise<void>

export const UI_ACTIONS: Record<string, ActionRunner> = {
  'open.detail': async ({ pages }) => {
    await pages.detail.goto()
  },
  'open.crossCityDetail': async ({ pages }) => {
    await pages.detail.goto(pages.detail.crossCityPath)
  },
  'open.applyDialog': async ({ pages }) => {
    await pages.detail.openIntentDialog('normal', 'apply')
  },
  'open.applyDialog.crossCity': async ({ pages }) => {
    await pages.detail.openIntentDialog('crossCity', 'apply')
  },
  'open.quoteDialog': async ({ pages }) => {
    await pages.detail.openIntentDialog('normal', 'quote')
  },
  'choose.yes': async ({ pages }) => {
    await pages.detail.chooseCrossCity('yes')
  },
  'choose.no': async ({ pages }) => {
    await pages.detail.chooseCrossCity('no')
  },
  'click.confirm': async ({ pages }) => {
    await pages.detail.confirmApply()
  },
  'click.cancel': async ({ pages }) => {
    await pages.detail.cancelApply()
  },
  'click.close': async ({ pages }) => {
    await pages.detail.closeDialogByX()
  }
}

// A missing or surplus implementation is a contract error, including in collected tests.
for (const [declared, implemented, label] of [
  [UI_REFS, Object.keys(UI_ELEMENTS), '元素'],
  [UI_ACTION_NAMES, Object.keys(UI_ACTIONS), '动作']
] as const) {
  if ([...declared].sort().join('|') !== [...implemented].sort().join('|')) {
    throw new Error(`${label}注册表与 config/ui-contract.mjs 不一致`)
  }
}
