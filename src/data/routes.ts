/**
 * 目标模块路由注册表 —— 分流类断言的**唯一事实源**。
 *
 * 为什么单独一份：旧实现把中文模块名直接拼成正则，再拿「完整 URL + 整页文字」去匹配，
 * 结果是「详情页提到了目标模块名」也算到达、「页面说明提到另一模块」也算误入。
 *
 * 2026-12-10 按测试环境实际结果确认：
 *   否（同地市）→ /detailsBusiness/2130862048793079809?opportunityType=1
 *     面包屑：成果转化 / 商机管理 / 详情
 *   是（跨地市）→ /detailsBusiness/2130862618111127554?opportunityType=2
 *     面包屑：成果转化 / 分公司自主成果转化 / 详情
 *
 * 关键事实：两者 **pathname 完全相同**，只有查询参数 opportunityType 与面包屑不同。
 * 因此判据必须「路径 + 查询参数 + 页面标题结构」三者一起看，单比路径无法区分是/否。
 */
export const TARGET_MODULES = {
  transfer: {
    path: /^\/detailsBusiness\/[^/]+$/,
    // 1=商机管理，2=分公司自主成果转化（接口 data.opportunityType 同值）
    search: { opportunityType: '2' },
    opportunityType: 2,
    // 已确认落地页有 breadcrumb（class 含 breadcrumb）；锚点命中后还要核对模块名
    anchor: '[class*="breadcrumb"]',
    title: '分公司自主成果转化'
  },
  opportunity: {
    path: /^\/detailsBusiness\/[^/]+$/,
    search: { opportunityType: '1' },
    opportunityType: 1,
    anchor: '[class*="breadcrumb"]',
    title: '商机管理'
  }
} as const

export type TargetModule = keyof typeof TARGET_MODULES

/** 历史用例里的中文模块名 → 枚举；用于兼容已审核的用例表。 */
const LEGACY_NAMES: Record<string, TargetModule> = {
  分公司自主成果转化: 'transfer',
  商机管理: 'opportunity'
}

/** 解析并校验目标模块；两种写法都没有时明确报错，不默认放行。 */
export function targetModuleOf(spec: { targetModule?: string; expectModule?: string }): TargetModule {
  const explicit = String(spec.targetModule || '').trim()
  if (explicit) {
    if (!(explicit in TARGET_MODULES)) {
      throw new Error(`targetModule="${explicit}" 未注册（可选：${Object.keys(TARGET_MODULES).join('/')}）`)
    }
    return explicit as TargetModule
  }
  const legacy = String(spec.expectModule || '').trim()
  const mapped = LEGACY_NAMES[legacy]
  if (!mapped) {
    throw new Error('ui.intentRoute 缺少 targetModule；历史写法 expectModule 只接受「分公司自主成果转化 / 商机管理」')
  }
  return mapped
}

/**
 * 完整 URL 是否属于目标模块。
 *
 * 只比 pathname 不够：是/否的 pathname 都是 /detailsBusiness/<id>，
 * 必须同时命中 opportunityType，才能证明「进对了模块」而不是「进了另一个模块的详情」。
 */
export function matchesTarget(url: string, module: TargetModule): boolean {
  let parsed: URL
  try { parsed = new URL(url) } catch { return false }
  const target = TARGET_MODULES[module]
  if (!target.path.test(parsed.pathname)) return false
  return Object.entries(target.search).every(([key, value]) => parsed.searchParams.get(key) === value)
}
