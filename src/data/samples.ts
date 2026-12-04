/**
 * 测试样本（spec 里那些「用哪个问题、找哪个成果」的常量）的**唯一事实源**。
 *
 * 为什么要有这个文件：
 *   旧代码把样本散在 spec 顶部，注释里写着「实测库里无匹配成果、只回表格…
 *   改用泛推荐问法：实测下发 outcome_cards」，见 r180-ai.spec.ts:21-27。
 *   问题不是注释写错，而是**样本失效的恢复方式是读注释**：
 *   库被清理后用例红了，只有改过这行的人知道该换哪句话。
 *
 *   现在样本集中在 src/data/samples.ts，每条带 `why`（为什么是这句）与
 *   `fallback`（这句失效时换什么）。库里样本一旦变动，改这一个文件即可，
 *   不必在 19 个 spec 里找。
 *
 * 纪律：
 *   - spec 里**不要再出现**中文业务问句字面量，一律从这里 import；
 *   - 新增样本必须写 why；fallback 可以是空串（表示「无替代，需要造数」），
 *     但空 fallback 的样本会被 scripts/check-data-coupling.mjs 记为待补，
 *     方便后续集中治理。
 */

export interface Sample<TObject = unknown> {
  /** 实际发送的值（问句文本 / 成果名称 / 指标码等） */
  value: string
  /** 为什么用这条：回答「换成别的为什么不行」 */
  why: string
  /** 本条失效时的替代值；空串表示需要人工造数 */
  fallback: string
}

/** AI 助手的固定指标查询样本（本轮统计问题，走 fixed_metric 或 query_table 都可能） */
export const AI_QUERY_SAMPLE: Sample = {
  value: '2026年11月省公司上架了多少成果',
  why: '实测可稳定触发省级上架数统计，返回行列齐全的表格；换成更开放的问法会落到自由提问分支',
  fallback: '查询本月省公司上架成果数'
}

/** AI 助手的推荐型提问样本：实测下发 outcome_cards（10 张、字段齐全） */
export const AI_RECOMMEND_SAMPLE: Sample = {
  value: '帮我推荐几个成果',
  why: '泛推荐问法，库内有匹配成果时会下发 outcome_cards；更具体的领域问法实测只回表格',
  fallback: '推荐几个智慧城市相关的成果'
}

/** 组织排名提问：模型侧路由有抖动，主问法拿不到 query_table 时换 fallback 重试一次 */
export const AI_RANK_SAMPLE: Sample = {
  value: '2026年11月各分公司上架成果数排名',
  why: '同义表述里最稳定的一句；仍会偶发落到 fixed_metric 而非 query_table',
  fallback: '按分公司统计2026年11月上架成果数并排名'
}

/** 转化漏斗分析提问（3.1.6 触发用；实测返回 QUERY_VALIDATION_FAILED，属缺陷 DEF-AI-QRY-01） */
export const AI_FUNNEL_SAMPLE: Sample = {
  value: '分析一下平台成果转化漏斗',
  why: '需求要求「对话输入即触发漏斗分析」，这句是最贴近原文的无参数问法',
  fallback: '统计成果从对接到成交各阶段的转化率'
}

/** 情感洞察提问（3.1.8 触发用；实测自述引用不存在字段，属缺陷 DEF-AI-FIELD-02） */
export const AI_SENTIMENT_SAMPLE: Sample = {
  value: '分析成果的评论情感倾向，给出好评中评差评占比',
  why: '把需求里的三档占比直接写进问句，避免模型只回泛化的情感描述',
  fallback: '成果评价的评价倾向分布是怎样的'
}

/** 行业简报提问（3.1.10 触发用；与 3.1.6 同源缺陷 DEF-AI-QRY-01） */
export const AI_INDUSTRY_SAMPLE: Sample = {
  value: '出一份5G行业市场简报，含技术发展趋势',
  why: '需求章节以 5G 为例，问句同时点名简报与趋势，便于判定是否真的产出简报',
  fallback: '生成5G行业趋势简报'
}

/** 需求 L44 首页引导语逐字文本（断言用，不是入参） */export const AI_WELCOME_CAPTION =
  '我是科小创，已支持成果查重、智能数据分析、文生图等能力，点击下方卡片直接体验，或直接描述您的需求'

/** 需求 L27 能力标签逐字文本（断言用） */
export const AI_SOURCE_LABEL = '📊 智能数据查询结果'
