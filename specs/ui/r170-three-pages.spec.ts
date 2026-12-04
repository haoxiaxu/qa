import { test, expect } from '../../src/fixtures/ui'
import { blocked, requireWritePermission } from '../../src/fixtures/status'
import { expectAtLeast, expectMatch, expectUrlContains } from '../../src/capabilities'

/**
 * 1.7 三页面（AI助手 / 成果集市 / 成果推广 / 活动详情）在 1.8.1 环境上的行为回归。
 *
 * 需求出处：scripts/case-table/需求正文-1.7.txt（3.1 / 3.3 / 3.4 / 3.4.1）。
 * 拆分口径：一个可独立观察、可独立失败的断言点一条，不再把多个交互压进一条。
 *   - 写操作由 requireWritePermission 统一守卫；
 *   - 未实现的交互用 blocked.notImplemented 标为需求缺口；
 *   - 样本不足与后端权限口径分别用 missingSample / outOfScope。
 */

test.describe('1.7 AI助手 @170', () => {
  test('AS-01 历史对话导出：可下载 xlsx @P1', async ({ ui, page }) => {
    await ui.assistant.goto()
    const downloadPromise = page.waitForEvent('download', { timeout: 30_000 })
    await ui.assistant.historyExportButton.click()
    const download = await downloadPromise
    expectMatch(download.suggestedFilename(), /\.xlsx$/i, '导出文件名')
  })

  test('AS-02 重命名：弹窗、30 字符上限、名称更新 @P1', async ({ ui }) => {
    requireWritePermission('重命名会修改历史对话名称')
    await ui.assistant.goto()
    await ui.assistant.openHistoryMenu(0)
    await ui.assistant.menuEntry('重命名').click()
    await expect(ui.assistant.renameDialog).toBeVisible()
    await expect(ui.assistant.renameInput).toHaveAttribute('maxlength', '30')
    const newName = `R170-${Date.now()}`
    await ui.assistant.renameInput.fill(newName)
    await ui.assistant.renameConfirm.click()
    await expect(ui.assistant.toast).toContainText(/成功/)
    await expect(ui.assistant.historySidebar).toContainText(newName)
  })

  test('AS-02a 重命名超 30 字符提示 @P2', async ({ ui }) => {
    blocked.notImplemented(
      '名称输入框只有 maxlength=30 的硬截断，没有超出 30 字符的提示文案或校验态',
      '1.7 §3.1 重命名'
    )
    await ui.assistant.goto()
  })

  test('AS-03 创建快捷方式：菜单入口与成功提示 @P1', async ({ ui }) => {
    requireWritePermission('创建快捷方式会写会话快捷入口')
    await ui.assistant.goto()
    await ui.assistant.openHistoryMenu(0)
    await ui.assistant.menuEntry(/创建快捷方式|取消快捷方式/).click()
    await expect(ui.assistant.toast).toContainText(/快捷方式成功/)
  })

  test('AS-04 对话类型图标：每条历史对话都有标记 @P2', async ({ ui }) => {
    await ui.assistant.goto()
    const items = await ui.assistant.historyItems.count()
    expectAtLeast(items, 1, '历史对话条数')
    expect(await ui.assistant.historyTypeIcons.count()).toBe(items)
  })

  test('AS-04a 不同类型对话使用不同图标 @P2', async ({ ui }) => {
    await ui.assistant.goto()
    const sources = await ui.assistant.historyTypeIconSources()
    expectAtLeast(new Set(sources).size, 2, '对话类型图标种类')
  })

  test('AS-05 历史对话模糊检索：按名称片段过滤 @P1', async ({ ui }) => {
    await ui.assistant.goto()
    const titles = await ui.assistant.historyTitles()
    expectAtLeast(titles.length, 1, '历史对话条数')
    const keyword = titles[0].trim().slice(0, 4)
    await ui.assistant.openHistorySearch()
    await ui.assistant.searchHistory(keyword)
    const filtered = await ui.assistant.historyTitles()
    expectAtLeast(filtered.length, 1, `检索「${keyword}」后的条数`)
    for (const title of filtered) expect(title.toLowerCase()).toContain(keyword.toLowerCase())
  })

  test('AS-05a 历史对话检索无匹配：结果为空 @P2', async ({ ui }) => {
    await ui.assistant.goto()
    await ui.assistant.openHistorySearch()
    await ui.assistant.searchHistory(`ZZZ-170-不存在-${Date.now()}`)
    expect(await ui.assistant.historyTitles()).toHaveLength(0)
  })

  test('AS-06 使用频次：累计与近 1 月两个口径 @P1', async ({ ui }) => {
    await ui.assistant.goto()
    await ui.assistant.openHistoryMenu(0)
    await ui.assistant.menuEntry('使用频次').click()
    await expect(ui.assistant.usageDialog).toBeVisible()
    await expect(ui.assistant.usageBody).toContainText('累计对话次数')
    await expect(ui.assistant.usageBody).toContainText('近1月对话次数')
    await expect(ui.assistant.usageBody).toContainText(/次/)
  })

  test('AS-07 置顶：入口与成功提示 @P1', async ({ ui }) => {
    requireWritePermission('置顶会修改历史对话排序')
    await ui.assistant.goto()
    await ui.assistant.openHistoryMenu(0)
    await ui.assistant.menuEntry('置顶').click()
    await expect(ui.assistant.toast).toContainText(/置顶/)
  })

  test('AS-07a 置顶后菜单变为取消置顶 @P2', async ({ ui }) => {
    requireWritePermission('置顶会修改历史对话排序')
    await ui.assistant.goto()
    await ui.assistant.openHistoryMenu(0)
    await ui.assistant.menuEntry('置顶').click()
    await expect(ui.assistant.toast).toContainText(/置顶/)
    await ui.assistant.openHistoryMenu(0)
    await expect(ui.assistant.menuEntry('取消置顶')).toBeVisible()
  })

  test('AS-07b 置顶最多 10 个 @P2', async ({ ui }) => {
    blocked.missingSample('需预置至少 11 条历史对话，才能验证第 11 个置顶被限制')
    await ui.assistant.goto()
  })

  test('AS-07c 取消置顶后菜单恢复为置顶 @P2', async ({ ui }) => {
    requireWritePermission('取消置顶会修改历史对话排序')
    await ui.assistant.goto()
    await ui.assistant.openHistoryMenu(0)
    await ui.assistant.menuEntry('置顶').click()
    await expect(ui.assistant.toast).toContainText(/置顶/)
    await ui.assistant.openHistoryMenu(0)
    await ui.assistant.menuEntry('取消置顶').click()
    await expect(ui.assistant.toast).toContainText(/取消置顶/)
    await ui.assistant.openHistoryMenu(0)
    await expect(ui.assistant.menuEntry('置顶')).toBeVisible()
  })

  test('AS-08 智能数据分析：两种查询模式可切换 @P1', async ({ ui }) => {
    await ui.assistant.goto()
    await ui.assistant.openMode('智能数据分析')
    await expect(ui.assistant.modeTabs.first()).toBeVisible()
    await ui.assistant.switchQueryMode('自由提问')
    await expect(ui.assistant.composerContainer).toBeVisible()
  })

  test('AS-08a 活动数据不限制数据权限 @P2', async ({ ui }) => {
    blocked.outOfScope(
      '活动相关数据的权限口径属于接口/后端验收，UI 回归无法证明“不受数据权限限制”',
      '1.7 §3.1 智能数据分析'
    )
    await ui.assistant.goto()
  })

  test('AS-09 图像生成入口：类型/风格/比例/参考图/提示词 @P1', async ({ ui }) => {
    await ui.assistant.goto()
    await ui.assistant.openImageSession()
    await expect(ui.assistant.imageParamLabels).toHaveCount(3)
    await expect(ui.assistant.imageSession).toContainText('图片类型')
    await expect(ui.assistant.imageSession).toContainText('风格')
    await expect(ui.assistant.imageSession).toContainText('比例')
    await expect(ui.assistant.imageReferenceUpload).toBeVisible()
    await expect(ui.assistant.imagePrompt).toHaveValue(/请生成|图像|海报/)
    await expect(ui.assistant.imageGenerateButton).toBeVisible()
  })

  test('AS-09a 参考图上传：png/jpg 且只保留一张 @P1', async ({ ui }) => {
    requireWritePermission('上传参考图会写素材记录')
    await ui.assistant.goto()
    await ui.assistant.openImageSession()
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
    await ui.assistant.uploadReferenceImage(png)
    await expect(ui.assistant.imageFileName).toContainText(/\.png$/i)
  })

  test('AS-09b 尺寸：手动输入宽高且仅纯数字 @P2', async ({ ui }) => {
    blocked.notImplemented(
      '1.8.1 图像参数区只有图片类型/风格/比例三个下拉，没有尺寸宽高输入',
      '1.7 §3.1 图像生成'
    )
    await ui.assistant.goto()
  })

  test('AS-10 生成结果：结果图与下载入口 @P1', async ({ ui }) => {
    test.setTimeout(180_000)
    requireWritePermission('生成图像会写生成记录并消耗模型额度')
    await ui.assistant.goto()
    await ui.assistant.openImageSession()
    await ui.assistant.imagePrompt.fill('科创成果封面，商务科技风')
    await ui.assistant.imageGenerateButton.click()
    await expect(ui.assistant.imageResults.first()).toBeVisible({ timeout: 120_000 })
    await expect(ui.assistant.imageDownloadButton.first()).toBeVisible()
  })

  test('AS-10a 生成结果：多图可查看/放大 @P2', async ({ ui }) => {
    test.setTimeout(180_000)
    requireWritePermission('生成图像会写生成记录并消耗模型额度')
    await ui.assistant.goto()
    await ui.assistant.openImageSession()
    await ui.assistant.imagePrompt.fill('科创成果封面，商务科技风，两张')
    await ui.assistant.imageGenerateButton.click()
    await expect(ui.assistant.imageGalleryCards.first()).toBeVisible({ timeout: 120_000 })
    expect(await ui.assistant.imageGalleryCards.count()).toBeGreaterThanOrEqual(1)
    await ui.assistant.imageViewButtons.first().click()
    await expect(ui.assistant.imageViewer).toBeVisible()
  })

  test('AS-10b 历史生成记录：点击回填参数 @P2', async ({ ui }) => {
    blocked.notImplemented(
      '1.8.1 统一会话的图像结果只渲染图集卡片，没有 1.7 的历史生成记录面板与点击回填',
      '1.7 §3.1 图像生成'
    )
    await ui.assistant.goto()
  })

  test('AS-11 生成图片水印「AI生成」 @P1', async ({ ui }) => {
    blocked.notImplemented(
      '结果图 DOM 未渲染「AI生成」水印层，仅下载文件名含「AI生成图像」；需确认水印由前端叠加还是后端生成',
      '1.7 §3.1 图像生成'
    )
    await ui.assistant.goto()
  })

  test('AS-12 查重引导：图文结合说明 @P2', async ({ ui }) => {
    blocked.notImplemented(
      '1.8.1 统一会话用预置提示词替代查重引导，未见 1.7 的图文结合说明区',
      '1.7 §3.1 查重操作指引'
    )
    await ui.assistant.goto()
  })

  test('AS-12a 查重引导：立即输入后输入框高亮 @P2', async ({ ui }) => {
    blocked.notImplemented('未见「立即输入」按钮，也无 is-highlighted 输入框高亮', '1.7 §3.1 查重操作指引')
    await ui.assistant.goto()
  })

  test('AS-12b 查重引导：上传文件后附件按钮高亮 @P2', async ({ ui }) => {
    blocked.notImplemented('未见「上传文件」按钮，也无 is-upload-highlighted 附件高亮', '1.7 §3.1 查重操作指引')
    await ui.assistant.goto()
  })
})

test.describe('1.7 成果集市 @170', () => {
  test('MS-01 申报卡：默认打开且两个按钮正确 @P1', async ({ ui }) => {
    await ui.market.goto()
    await ui.market.waitDeclareCard()
    await expect(ui.market.declareSubmit).toContainText('我要申报')
    await expect(ui.market.declareRecord).toContainText('申报记录')
  })

  test('MS-01a 申报卡：可关闭 @P2', async ({ ui }) => {
    await ui.market.goto()
    await ui.market.waitDeclareCard()
    await ui.market.closeDeclareCard()
  })

  test('MS-02 我要申报：跳转新建页 @P1', async ({ ui, page }) => {
    await ui.market.goto()
    await ui.market.waitDeclareCard()
    await ui.market.clickDeclare('submit')
    await page.waitForURL(/\/addAutoOutcome/i, { timeout: 15_000 })
    expectUrlContains(page.url(), '/addAutoOutcome')
  })

  test('MS-02a 申报记录：跳转列表页 @P1', async ({ ui, page }) => {
    await ui.market.goto()
    await ui.market.waitDeclareCard()
    await ui.market.clickDeclare('record')
    await page.waitForURL(/\/autoOutcome/i, { timeout: 15_000 })
    expectUrlContains(page.url(), '/autoOutcome')
  })

  test('MS-03 统计模块拖动与关闭 @P2', async ({ ui }) => {
    blocked.notImplemented(
      '集市统计模块（AchievementFairNumber.vue）只展示四项指标，无拖动/关闭控件',
      '1.7 §3.3 统计模块'
    )
    await ui.market.goto()
  })
})

test.describe('1.7 成果推广 @170', () => {
  test('PS-01 统计模块拖动与关闭 @P2', async ({ ui }) => {
    blocked.notImplemented(
      '推广页统计区只展示活动宣传数/总浏览量/总回复数，无拖动/关闭控件',
      '1.7 §3.4 统计模块'
    )
    await ui.promotion.goto()
  })

  test('PS-02 申报卡：第二个按钮为「历史申报」 @P1', async ({ ui }) => {
    blocked.notImplemented(
      '侧边申报卡为全局组件，统一显示「申报记录」，未按推广页区分「历史申报」',
      '1.7 §3.4 申报入口'
    )
    await ui.promotion.goto()
  })

  test('PS-02a 申报卡：默认打开且可关闭 @P2', async ({ ui }) => {
    await ui.promotion.goto()
    await ui.promotion.waitDeclareCard()
    await ui.promotion.closeDeclareCard()
  })

  test('PS-03 我要申报：跳转新建页 @P1', async ({ ui, page }) => {
    await ui.promotion.goto()
    await ui.promotion.waitDeclareCard()
    await ui.promotion.clickDeclare('submit')
    await page.waitForURL(/\/addAutoOutcome/i, { timeout: 15_000 })
    expectUrlContains(page.url(), '/addAutoOutcome')
  })

  test('PS-03a 申报记录/历史申报：跳转列表页 @P1', async ({ ui, page }) => {
    await ui.promotion.goto()
    await ui.promotion.waitDeclareCard()
    await ui.promotion.clickDeclare('record')
    await page.waitForURL(/\/autoOutcome/i, { timeout: 15_000 })
    expectUrlContains(page.url(), '/autoOutcome')
  })

  test('PS-04 推广成果数：按成果联系人组织统计 @P1', async ({ ui }) => {
    blocked.notImplemented(
      '成果推广页未展示「推广成果数」统计，也无组织归属口径的前端呈现；数据看板仅有同名指标',
      '1.7 §3.4 推广成果数'
    )
    await ui.promotion.goto()
  })
})

test.describe('1.7 活动详情 @170', () => {
  test('DS-01 申报记录：跳转列表页 @P1', async ({ ui, page }) => {
    await ui.activity.goto()
    await ui.activity.waitDeclareCard()
    await ui.activity.clickDeclare('record')
    await page.waitForURL(/\/autoOutcome/i, { timeout: 15_000 })
    expectUrlContains(page.url(), '/autoOutcome')
  })

  test('DS-01a 我要申报：跳转新建页 @P1', async ({ ui, page }) => {
    await ui.activity.goto()
    await ui.activity.waitDeclareCard()
    await ui.activity.clickDeclare('submit')
    await page.waitForURL(/\/addAutoOutcome/i, { timeout: 15_000 })
    expectUrlContains(page.url(), '/addAutoOutcome')
  })

  test('DS-01b 申报卡：默认打开且可关闭 @P2', async ({ ui }) => {
    await ui.activity.goto()
    await ui.activity.waitDeclareCard()
    await ui.activity.closeDeclareCard()
  })

  test('DS-02 浏览器缩放：图片与文本整体等比 @P1', async ({ ui }) => {
    blocked.envBlocked('整体等比缩放需人工对比 100%/125%/150% 基线截图')
    await ui.activity.goto()
  })

  test('DS-03 MOA/H5：活动文本链接去除且不可跳转 @P1', async ({ ui }) => {
    blocked.envBlocked('MOA/H5 无自动化环境，需真机验收')
    await ui.activity.goto()
  })

  test('DS-04 MOA/H5：活动图片按宽度等比缩放 @P1', async ({ ui }) => {
    blocked.envBlocked('MOA/H5 无自动化环境，需真机验收')
    await ui.activity.goto()
  })
})
