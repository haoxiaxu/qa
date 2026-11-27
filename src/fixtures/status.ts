import { test } from '@playwright/test'

/**
 * 挂起/跳过必须有明确语义，避免把「产品未实现」「样本缺失」「定位器失效」混成一个 fixme。
 *
 * 约定：
 * - notImplemented：需求/版本范围明确不做，或本期已登记缺口 —— fixme，不再计入失败。
 * - missingSample：数据前置不满足 —— skip，换样本后应自动转为执行。
 * - envBlocked：环境/账号/权限阻塞 —— skip，条件具备后自动转为执行。
 * - locatorBroken：入口存在但定位器待修 —— fixme，属测试资产问题，需在下一轮修掉。
 * - knownDefect：已复现缺陷 —— test.fail，保留红并关联缺陷号与复查期限。
 *
 * 本期承诺存在、且不属于以上四类的入口，找不到时应直接断言失败，不得调用本文件。
 */
export const blocked = {
  outOfScope(reason: string, requirement?: string) {
    test.skip(true, `[版本范围外] ${reason}${requirement ? `（${requirement}）` : ''}`)
  },
  notImplemented(reason: string, requirement?: string) {
    test.fixme(true, `[未实现/范围外] ${reason}${requirement ? `（${requirement}）` : ''}`)
  },
  missingSample(reason: string) {
    test.skip(true, `[样本缺失] ${reason}`)
  },
  envBlocked(reason: string) {
    test.skip(true, `[环境阻塞] ${reason}`)
  },
  locatorBroken(reason: string) {
    test.fixme(true, `[定位器失效] ${reason}`)
  },
  knownDefect(id: string, reason: string, reviewBy = '下个版本评审') {
    test.fail(true, `[已知缺陷 ${id}] ${reason}；复查：${reviewBy}`)
  }
}
