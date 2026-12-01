import { test, expect } from '../../src/fixtures/api'
import { blocked } from '../../src/fixtures/status'
import { expectApiOk, expectArray, expectFieldsDefined, expectPositive, expectTruthy } from '../../src/capabilities'

/**
 * 三页面增量接口契约 @api @181
 *
 * 为什么补这一组：本文件的 5 个接口此前在整个工程里**完全没有覆盖**
 * （specs 与 src 均无引用），来自 kec-e2e 的独有覆盖，移植时按本工程的口径重写：
 *   - 统一走 src/fixtures/api.ts 的 api fixture（角色、context 创建与释放由框架负责），
 *     不再自带 token 管理与 fetch 封装；
 *   - 断言口径统一为「HTTP 200 + code=0 + data 结构可用 + 必需字段类型正确」，
 *     与 kec-e2e 的 C/N/F 口径一致，但不弱化（原文件的「已知疑点只打日志」已改为显式缺陷登记）。
 *
 * 判定口径说明：本组只校验**接口契约**（可用性与结构），不做业务内容正确性判断，
 * 内容级正确性由 AIA / CAP / MKT 等既有用例覆盖，避免同一事实两处断言、两处漂移。
 *
 * 断言写法（2026-12-01）：`expect(r.status).toBe(200)` + `expect(r.body.code).toBe(0)` 这两行
 * 在本文件里出现 10 次，已收敛为 expectApiOk（一次带出 HTTP 码、业务码与 msg）。
 * 结构断言走 capabilities/assertions.ts 的通用集合类函数，不再逐个手写。
 */

test.describe('三页面增量接口契约 @api @181', () => {
  test('NAV-01 活动导航树结构完整（主题 → 活动） @P0', async ({ api }) => {
    const r = await api.promotion.navigationTree()
    expectApiOk(r, '导航树')

    const themes = expectArray(r.body.data, 'data')
    expectPositive(themes.length, '主题数')

    for (const theme of themes) {
      expectFieldsDefined(theme, ['themeId', 'themeName', 'activities'], `主题 ${theme?.themeId ?? '?'}`)
      expect(Array.isArray(theme?.activities), `主题 ${theme?.themeId} 的 activities 应为数组`).toBe(true)
    }
  })

  test('BNR-01 推广顶部 banner 列表字段完整 @P1', async ({ api }) => {
    const r = await api.promotion.banners()
    expectApiOk(r, 'banner 列表')

    const banners = expectArray(r.body.data, 'data')
    // banner 列表允许为空（当期无活动），非空时才校验字段
    if (banners.length > 0) {
      expectFieldsDefined(banners[0], ['activityId', 'activityTitle', 'banner'], 'banner')
    }
  })

  test('CONV-01 AI 助手会话列表接口可用 @P1', async ({ api }) => {
    const r = await api.conversation.list()
    expectApiOk(r, '会话列表')

    const groups = expectArray(r.body.data, '数据项')
    // 有会话时，每条分组必须同时带 conversations 与 date，否则前端分组渲染会异常
    for (const group of groups) {
      expectFieldsDefined(group, ['conversations', 'date'], '会话分组')
      expect(Array.isArray(group?.conversations), '会话分组缺少 conversations 数组').toBe(true)
    }
  })

  test('NEWS-01 AI 助手首页最新资讯字段完整 @P2', async ({ api }) => {
    const r = await api.news.aiAssistantLatest()
    expectApiOk(r, '最新资讯')

    const list = expectArray(r.body.data, 'data')
    if (list.length > 0) {
      expectFieldsDefined(list[0], ['newsId', 'newsTitle', 'newsIntro'], '资讯')
    }
  })

  test('MKT-09 集市热门成果接口可用 @P1', async ({ api }) => {
    // 已知缺陷 DEF-002 之外的独立缺陷：/api/sys/market/top 当前返回 code=-1「系统内部异常」。
    // kec-e2e 对它的处理是「打日志 + 照常断言」，结果是必然红且无法归因；
    // 这里按本工程约定登记为已知缺陷，断言保持不变（缺陷修复后本用例会转为「意外通过」并被门禁提示）。
    blocked.knownDefect(
      'DEF-003',
      '/api/sys/market/top 返回 code=-1「系统内部异常，请联系管理员」，热门成果数据无法获取',
      '下个版本评审'
    )

    const r = await api.market.top()
    expectApiOk(r, '热门成果')
    expectTruthy(r.body.data, '热门成果 data 不应为空')
  })
})
