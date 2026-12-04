import { test } from '../../src/fixtures/ui'
import { useLoggedInPage } from '../../src/fixtures/session'
import { Track } from '../../src/fixtures/analytics'
import { blocked } from '../../src/fixtures/status'
import { FIXTURES } from '../../src/fixtures/samples'
import { OutcomeDetailPage } from '../../src/pages'
import {
  expectIntentDialog,
  expectIntentDialogClosed,
  expectSameValue,
  expectUrlContains
} from '../../src/capabilities'

/**
 * 「我要应用」意向确认与分流（需求 3.3.1）
 *
 * 需求原文：点击【我要应用】，弹出意向确认弹窗，若选择是则进入分公司自主成果转化模块，
 * 若为否则进入商机管理模块。
 *
 * 校准结论（2026-11-27，实跑 DOM 采集，见 reports/fr-dialog-facts.json）：
 * 1) 弹窗组件为 `.view-quote-dialog`（自定义 Teleport 组件），标题「提 示」，
 *    不是 el-dialog / el-message-box，原脚本用 `.el-dialog` 定位必然落空。
 * 2) 两条分支由 `crossCityChoice`（前端 isSoftwareBranchOutcome）决定：
 *    - 普通成果：文案「…成果引入申请，系统将自动生成意向“储备商机”…」，按钮 取消/确定，无 是/否；
 *    - 自主软件成果：问题「本商机是否为跨地市转化？」，radio 选项
 *      「否 · 同地市/本地转化」「是 · 跨地市转化，需跨地市分润」，选中后点 确定 才提交。
 *    因此 FR-03/FR-04 必须用自主软件成果样本，本样本（测试三首展示）不满足前置条件。
 * 3) 确定不是跳转，而是先 POST 创建商机（addBusinessOpportunityByAchievement），
 *    成功后按返回类型 push 到对应路由；FR-03/04 需断言“接口成功 + 落地路由”，且属写操作。
 * 4) 埋点为两条：outcome_introduce_click（点击按钮）、outcome_intent_dialog_click（弹窗内确认/取消）。
 *
 * 结构（2026-12-03 重构）：弹窗内容契约改由 capabilities 的 expectIntentDialog 判断；
 * 原先挂起用例后面还留着一段「换样本后启用」的注释代码（其中 4 处裸定位器），已删除，
 * 避免死代码继续污染 M1 与后续维护。
 */
const OUTCOME_ID = FIXTURES.outcomeId

test.beforeEach(useLoggedInPage())

test.describe('我要应用分流 @routing @181', () => {
  test('FR-01 点击「我要应用」弹出意向确认弹窗 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    await detail.openApplyDialog()

    await expectIntentDialog(detail.dialogParts, 'normal', '意向确认弹窗')
  })

  test('FR-02 弹窗文案含意向去向与确认/取消操作 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    await detail.openApplyDialog()

    // 需求 3.3.1 的「是/否」仅存在于自主软件成果的跨地市分支；本样本为普通成果，
    // 可验证的是「去向说明 + 确认/取消」这一层。
    await expectIntentDialog(detail.dialogParts, 'normal', '意向确认弹窗')

    // 需求原句要求的「是 / 否」两选项在本样本不存在，记需求缺口，不在此条上放宽为“有弹窗即通过”
    const hasChoice = await detail.hasCrossCityChoice()
    test.info().annotations.push({
      type: '需求缺口',
      description: hasChoice
        ? '存在选择分支'
        : '本样本无「是/否」跨地市选择分支（普通成果），需求 3.3.1 的选是/选否需换自主软件成果样本验证'
    })
  })

  test('FR-03 选「是」进入分公司自主成果转化模块 @P0', async ({ page }) => {
    // 语义归位：这不是「范围外」。选「是」会真实创建商机（写操作），且缺 crossCityChoice=true 的样本。
    // 同一场景已由 MKT-03 在 @r180ui 写批次覆盖，故本条按 missingSample（skip）挂起；
    // 台账 known-skips-1.8.1.json 对应 category 同步为 "sample"。
    blocked.missingSample(
      '缺 crossCityChoice=true 的自主软件成果样本；且选「是」会真实创建商机（写操作），同场景由 MKT-03 在写批次覆盖（需求 3.3.1）'
    )
  })

  test('FR-04 选「否」进入商机管理模块 @P0', async ({ page }) => {
    // 同上：「否」分支同样要 POST 创建商机，属写操作 + 缺样本，不是范围外。
    blocked.missingSample(
      '「否」分支需 POST 创建商机（写操作），同场景由 MKT-04 在 @r180ui 写批次覆盖（需求 3.3.1）'
    )
  })

  test('FR-05 取消后弹窗关闭且不跳转 @P1', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    await detail.openApplyDialog()
    await detail.cancelApply()

    await expectIntentDialogClosed(detail.dialogParts)
    expectUrlContains(page.url(), '/achievementfair/detail', '取消后应留在详情页')
  })

  test('FR-06 点击「我要应用」与弹窗操作上报意向埋点 @P0', async ({ page }) => {
    const track = new Track(page)
    const detail = new OutcomeDetailPage(page)
    await detail.openApplyDialog()

    // 1) 点击按钮即发 outcome_introduce_click，带 outcome_id / entry_name
    const click = await track.waitForEvent('outcome_introduce_click')
    const props = click.payload.properties ?? click.payload.extraInfo ?? {}
    expectSameValue(props.outcome_id, OUTCOME_ID, '埋点 outcome_id', '样本成果ID')
    expectSameValue(props.entry_name, 'detail_header', '埋点 entry_name', '需求约定入口名')

    // 2) 弹窗内取消即发 outcome_intent_dialog_click，action=cancel
    await detail.cancelApply()
    const decision = await track.waitForEvent('outcome_intent_dialog_click')
    const dprops = decision.payload.properties ?? decision.payload.extraInfo ?? {}
    expectSameValue(dprops.action, 'cancel', '埋点 action', '需求约定动作')
    expectSameValue(dprops.outcome_id, OUTCOME_ID, '埋点 outcome_id', '样本成果ID')
  })
})
