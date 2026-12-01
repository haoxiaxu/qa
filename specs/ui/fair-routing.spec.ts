import { test, expect } from '@playwright/test'
import { useLoggedInPage } from '../../src/fixtures/session'
import { Track } from '../../src/fixtures/analytics'
import { blocked } from '../../src/fixtures/status'
import { FIXTURES } from '../../src/fixtures/samples'
import { OutcomeDetailPage } from '../../src/pages'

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
 */
const OUTCOME_ID = FIXTURES.outcomeId

test.beforeEach(useLoggedInPage())

test.describe('我要应用分流 @routing @181', () => {
  test('FR-01 点击「我要应用」弹出意向确认弹窗 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    const dialog = await detail.openApplyDialog()

    await expect(dialog.locator('.view-quote-title'), '弹窗标题').toHaveText('提 示')
    await expect(dialog.locator('.view-quote-message'), '弹窗正文应说明申请结果').toContainText(/成果引入申请/)
    await expect(dialog.locator('.view-quote-message'), '弹窗正文应说明会生成商机').toContainText(/储备商机/)
    await expect(dialog.getByRole('button', { name: '取消' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '确定' })).toBeVisible()
  })

  test('FR-02 弹窗文案含意向去向与确认/取消操作 @P0', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    const dialog = await detail.openApplyDialog()

    // 需求 3.3.1 的「是/否」仅存在于自主软件成果的跨地市分支；本样本为普通成果，
    // 可验证的是「去向说明 + 确认/取消」这一层，已核到正文含「储备商机」且两个按钮齐备。
    await expect.soft(dialog.locator('.view-quote-message')).toContainText(/商机/)
    await expect.soft(dialog.getByRole('button', { name: /确\s*定/ })).toBeVisible()
    await expect.soft(dialog.getByRole('button', { name: /取\s*消/ })).toBeVisible()

    // 需求原句要求的「是 / 否」两选项在本样本不存在，记需求缺口，不在此条上放宽为“有弹窗即通过”
    const hasChoice = await dialog.locator('[role="radiogroup"]').count()
    test.info().annotations.push({
      type: '需求缺口',
      description: hasChoice === 0 ? '本样本无「是/否」跨地市选择分支（普通成果），需求 3.3.1 的选是/选否需换自主软件成果样本验证' : '存在选择分支'
    })
  })

  test('FR-03 选「是」进入分公司自主成果转化模块 @P0', async ({ page }) => {
    // 语义归位：这不是「范围外」。选「是」会真实创建商机（写操作），且缺 crossCityChoice=true 的样本。
    // 同一场景已由 MKT-03 在 @r180ui 写批次覆盖，故本条按 missingSample（skip）挂起；
    // 台账 known-skips-1.8.1.json 对应 category 同步为 "sample"。
    blocked.missingSample(
      '缺 crossCityChoice=true 的自主软件成果样本；且选「是」会真实创建商机（写操作），同场景由 MKT-03 在写批次覆盖（需求 3.3.1）'
    )
    // 校准后的断言口径（换样本后去掉 fixme 即可启用）：
    // const dialog = await detail.openApplyDialog()
    // await dialog.getByRole('radio', { name: /是 · 跨地市转化/ }).click()
    // const created = page.waitForResponse((r) => r.url().includes('/addBusinessOpportunity') && r.status() === 200)
    // await dialog.getByRole('button', { name: /确\s*定/ }).click()
    // expect((await (await created).json()).code, '创建商机接口应成功').toBe(0)
    // await expect(page).toHaveURL(/transform|autonomous|branch|subcompany/, { timeout: 10_000 })
    const detail = new OutcomeDetailPage(page)
    const dialog = await detail.openApplyDialog()
    await dialog.getByRole('radio', { name: /是/ }).click()
  })

  test('FR-04 选「否」进入商机管理模块 @P0', async ({ page }) => {
    // 同上：「否」分支同样要 POST 创建商机，属写操作 + 缺样本，不是范围外。
    blocked.missingSample(
      '「否」分支需 POST 创建商机（写操作），同场景由 MKT-04 在 @r180ui 写批次覆盖（需求 3.3.1）'
    )
    // 校准后：选「否 · 同地市/本地转化」→ 确定 → 断言创建成功 + 落地商机管理路由
    const detail = new OutcomeDetailPage(page)
    const dialog = await detail.openApplyDialog()
    await dialog.getByRole('radio', { name: /否/ }).click()
  })

  test('FR-05 取消后弹窗关闭且不跳转 @P1', async ({ page }) => {
    const detail = new OutcomeDetailPage(page)
    const dialog = await detail.openApplyDialog()
    await dialog.getByRole('button', { name: /取\s*消/ }).click()

    await expect(dialog, '取消后弹窗应关闭').toBeHidden({ timeout: 5_000 })
    expect(page.url(), '取消后不应离开详情页').toContain('/achievementfair/detail')
  })

  test('FR-06 点击「我要应用」与弹窗操作上报意向埋点 @P0', async ({ page }) => {
    const track = new Track(page)
    const detail = new OutcomeDetailPage(page)
    const dialog = await detail.openApplyDialog()

    // 1) 点击按钮即发 outcome_introduce_click，带 outcome_id / entry_name
    const click = await track.waitForEvent('outcome_introduce_click')
    const props = click.payload.properties ?? click.payload.extraInfo ?? {}
    expect(props.outcome_id, `埋点 outcome_id 与实际成果不一致：${JSON.stringify(props)}`).toBe(OUTCOME_ID)
    expect(props.entry_name, 'entry_name 应标记入口').toBe('detail_header')

    // 2) 弹窗内取消即发 outcome_intent_dialog_click，action=cancel
    await dialog.getByRole('button', { name: /取\s*消/ }).click()
    const decision = await track.waitForEvent('outcome_intent_dialog_click')
    const dprops = decision.payload.properties ?? decision.payload.extraInfo ?? {}
    expect(dprops.action, `action 应为 cancel：${JSON.stringify(dprops)}`).toBe('cancel')
    expect(dprops.outcome_id).toBe(OUTCOME_ID)
  })
})
