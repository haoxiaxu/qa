/**
 * 断言解释器的上下文契约。
 *
 * ══ 为什么单独定义（分层修复）══
 * 旧 versions 的 src/capabilities/case-oracle.ts 直接 `import type { UiBundle } from '../fixtures/ui'`，
 * 使「能力层 → 夹具层」形成反向依赖，与 index.ts 里声明的分层图（fixtures 在下、capabilities 在上）
 * 正好相反，后果是能力层无法被 fixture-free 的单测覆盖。
 *
 * 现在改为**结构化类型**：这里只声明「解释器需要哪些页面对象 / 客户端」，
 * 由 fixtures 在装配时传入。谁符合形状谁就能用，capabilities 不再认识 fixtures/base。
 */
import type { ActivityDetailPage, AiAssistantPage, MarketPage, OutcomeDetailPage, PromotionPage } from '../pages'

/**
 * 界面层断言可用的页面对象集合。
 * 只暴露解释器真正需要的页面：加减页面 = 改这一行 + 改 fixtures/ui.ts 的装配，两处不对称即编译失败。
 */
export interface UiOraclePages {
  assistant: AiAssistantPage
  detail: OutcomeDetailPage
  market: MarketPage
  promotion: PromotionPage
  activity: ActivityDetailPage
  /**
   * 打开一个「普通用户」身份的页面集合（VIEWER_TOKEN）。
   * 权限类断言需要同一页面在两种身份下的差异，懒加载避免每条用例都多开一个 context。
   */
  openViewer?(): Promise<UiOraclePages>
  /**
   * 业务角色身份（U3）：按用例声明的 businessRole 真正换账号执行。
   * 实现方必须核对真实登录用户；缺账号时抛错，不能回退管理员。
   */
  openBusinessRole?(key: string): Promise<UiOraclePages>
  /** 业务角色身份核对证据（账号/dataScope），由 runUiAssertion 挂到测试附件。 */
  businessRoleEvidence?: Record<string, unknown>
  /**
   * 接口客户端（U7 集合对账用）：页面集合与受控 API 来源必须在同一个夹具里比对。
   * 可选：只有 UI 夹具装配了 api fixture 时才存在，旧用例不依赖它。
   */
  api?: ApiOracleClient
}

/** 接口层断言需要的动作集合 */
export interface ApiOracleClient {
  /**
   * 成果集市检索 —— 直接对应 KecApiClient.market.search。
   * 参数口径依据 1.8.1 前端 achievementFair/index.ts 的 pagesearch。
   */
  readonly market: {
    search(params: {
      keywords?: string[]
      tagIds?: string[]
      sortRule?: number
      sortType?: 'asc' | 'desc'
      pageNumber?: number
      pageSize?: number
      [key: string]: any
    }): Promise<{ status: number; body: any }>
  }

  /**
   * 拉取商机确认邮件并返回正文（含【点击查看商机详情】链接）。
   * 环境没有邮箱通道时返回 null —— 由解释器抛出可归类的错误，而不是静默跳过。
   * 由 src/fixtures/mail.ts 提供实现（客户端本身不该知道邮件服务）。
   */
  opportunityMail?: (expect: { route: string; recordId?: string }) => Promise<string | null>
}

/** 解释器统一入参 */
export interface OracleContext<T> {
  /** 夹具名，用于失败信息（'ui.assistant' / 'api'） */
  platform: T
  /** 用例编号与标题，用于断言消息 */
  id: string
  title: string
}
