/** 已确认可用的测试样本（内网恢复后如有变更，只改这一处） */
export const SAMPLES = {
  /** 画像/漏斗/ROI 主样本：online，画像综合分 55（D·培育） */
  main: { name: '新建研发项目333', id: '2121169382727864321' },
  /** 有效益登记样本：online，market_benefit 4 条 + other_benefit 3 条（用于 ROI/节约项） */
  benefit: { name: '测试专区展示1', id: '1985884493743886337' },
  /** 有 10 条有效评价（含 1 条已删除），用于情感三档复核 */
  rated: { name: '测试三首展示', id: '1983779096488710146' },
  /** 第二样本，用于「多成果对比」类能力 */
  second: { name: '验证采购清单关联22', id: '' },
  /** 无评价样本：与 main 同名同 ID，库中 sys_outcome_evaluation 无任何记录（0 条），用于降级分支 */
  noRating: { name: '新建研发项目333', id: '2121169382727864321' },
  /** 不存在的成果名，用于「未找到」提示 */
  absent: { name: '绝对不存在的成果名称XYZ', id: '' }
}

/** 详情/活动/列表的固定路由与 ID；换环境或换样本时只改这一处 */
export const FIXTURES = {
  outcomeId: '1983779096488710146',
  outcomeDetailPath: '/achievementfair/detail/1983779096488710146',
  /**
   * 分公司自主成果（软件类）且对外定价样本「【接口】服务定价+成果标签」。
   * 库内核对（2026-11-30，innovation_achievement_test）：
   *   sys_outcome_tag → sys_tag「分公司自主成果（软件类）」value=1（决定 crossCityChoice=true）
   *   sys_outcome.is_show_pricing=1 且 sys_outcome_pricing 有 2 条（决定「服务方式」区与「查看报价」）
   */
  crossCityOutcomeId: '2079757165487034370',
  crossCityDetailPath: '/achievementfair/detail/2079757165487034370',
  activityId: '2125113674813689856',
  activityDetailPath: '/promotionManage/detail?recordId=2125113674813689856&fromManage=1',
  marketCardTitle: '【0525】测试成果集市1'
}

export const PROMPTS = {
  portrait: (name: string) => `给《${name}》出一份价值画像（成熟度 / 需求热度 / 竞争力 / 综合评分）`,
  roi: (name: string) => `测算《${name}》的ROI、投资回收期与节约成本（含节约人工、提效）`,
  roiCompare: (a: string, b: string) => `对比《${a}》和《${b}》的经济效益`,
  potential: (name: string) => `《${name}》还能拓展到哪些新场景 / 新行业，潜力评级如何、依据是什么`,
  funnel: (name: string) => `诊断《${name}》的转化漏斗，瓶颈在哪一阶段、如何优化`,
  review: () => `复盘本期推广活动各渠道的曝光、点击、对接与ROI`,
  sentiment: (name: string) => `分析《${name}》的好评 / 中评 / 差评占比与差评关键词`,
  retention: () => `查看平台高价值用户画像与流失风险，给出留存建议`,
  brief: (topic: string) => `出一份${topic}市场简报：技术趋势、需求热点、在库竞品、政策影响`,
  report: () => `把刚才的分析生成报告并导出（PDF / Excel / Word），可套用模板并追加备注`,
  duplication: (name: string) => `把这份材料与在库成果做智能查重，给出相似度与相似片段报告。材料名称：《${name}》`,
  duplicationHistory: () => `查询本人（超管 / 运营管理员可查全平台）查重记录与通过率统计`,
  knowledgeDraft: () => `上传素材（图片 / 文档 / 视频），帮我解析并生成一条成果草稿`
}
