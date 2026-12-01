/**
 * 测试样本注册表 —— **换环境只改这里或 .env，不改 spec**。
 *
 * 为什么重写（原实现的复用问题）：
 *   原来样本以字面量写死在本文件，注释写着「换环境只改这一处」，但这只是愿望：
 *     - `新建研发项目333` 在 capabilities / matcher / data-consistency 三个 spec 里各写了一遍；
 *     - 样本是 19 位业务主键，换个库、重灌数据、ID 变了，相关用例会集体变红，
 *       而红的原因是「找不到样本」，不是产品缺陷——排查成本极高；
 *     - 无法在不改代码的前提下把一个用例集复用到另一个环境。
 *
 * 现在的规则（优先级从高到低）：
 *   1) 环境变量 `SAMPLE_<KEY>`（key 为下面 SAMPLES 的键名大写，如 SAMPLE_MAIN）
 *      与 `SAMPLE_<KEY>_ID`，用于在**别的环境**覆盖样本，无需改代码；
 *   2) 文件内的默认值（即当前测试库 2026-11-30 核对过的样本）。
 *
 * 环境变量格式：
 *   SAMPLE_MAIN=某成果名称            # 只覆盖名称（按名称检索的场景）
 *   SAMPLE_MAIN_ID=2121169382727864321 # 同时覆盖 ID（按 ID 直达详情的场景）
 *
 * 迁移一个新环境的最小步骤：
 *   在 .env 里把 SAMPLES 涉及的键逐个覆盖即可；未覆盖的键沿用默认值，
 *   相关用例会因样本不存在而失败——这是**显式的**前置缺失，不是静默跳过。
 */

/** 单个样本：name 用于「按名称检索」，id 用于「按 ID 直达」，二者可独立覆盖 */
export interface Sample {
  name: string
  id: string
}

function env(key: string): string {
  const v = process.env[key]
  return v === undefined ? '' : v.trim()
}

/** 取「环境变量优先，否则默认值」的样本 */
function sample(key: keyof typeof DEFAULTS, defaults: Sample): Sample {
  const k = String(key).replace(/([A-Z])/g, '_$1').toUpperCase()
  const name = env(`SAMPLE_${k}`) || env(`SAMPLE_${k}_NAME`) || defaults.name
  const id = env(`SAMPLE_${k}_ID`) || defaults.id
  return { name, id }
}

/** 默认样本（当前测试库核对日期：2026-11-30） */
const DEFAULTS = {
  /** 画像/漏斗/ROI 主样本：online，画像综合分 55（D·培育） */
  main: { name: '新建研发项目333', id: '2121169382727864321' },
  /** 有效益登记样本：online，market_benefit 4 条 + other_benefit 3 条（用于 ROI/节约项） */
  benefit: { name: '测试专区展示1', id: '1985884493743886337' },
  /** 有 10 条有效评价（含 1 条已删除），用于情感三档复核 */
  rated: { name: '测试三首展示', id: '1983779096488710146' },
  /** 第二样本，用于「多成果对比」类能力；无 ID，仅按名称检索 */
  second: { name: '验证采购清单关联22', id: '' },
  /** 无评价样本：与 main 同名同 ID，库中 sys_outcome_evaluation 无任何记录（0 条），用于降级分支 */
  noRating: { name: '新建研发项目333', id: '2121169382727864321' },
  /** 不存在的成果名，用于「未找到」提示。刻意构造，通常不需要按环境覆盖 */
  absent: { name: '绝对不存在的成果名称XYZ', id: '' }
} satisfies Record<string, Sample>

/**
 * 已确认可用的测试样本。
 * 注意：这是**函数式读取**，每次访问都会重新读环境变量，
 * 因此测试运行器在不同 project 里设置不同环境变量时也能正确生效。
 */
export const SAMPLES = {
  get main() {
    return sample('main', DEFAULTS.main)
  },
  get benefit() {
    return sample('benefit', DEFAULTS.benefit)
  },
  get rated() {
    return sample('rated', DEFAULTS.rated)
  },
  get second() {
    return sample('second', DEFAULTS.second)
  },
  get noRating() {
    return sample('noRating', DEFAULTS.noRating)
  },
  get absent() {
    return sample('absent', DEFAULTS.absent)
  }
}

/** 路由/详情页固定样本；换环境或换样本时同样支持环境变量覆盖 */
const FIXTURE_DEFAULTS = {
  /** 普通成果（弹窗只有取消/确定） */
  outcomeId: '1983779096488710146',
  /** 分公司自主成果（软件类）且对外定价样本「【接口】服务定价+成果标签」 */
  crossCityOutcomeId: '2079757165487034370',
  /** 推广活动 ID */
  activityId: '2125113674813689856',
  /** 集市首张卡片标题 */
  marketCardTitle: '【0525】测试成果集市1'
}

const fixture = (key: keyof typeof FIXTURE_DEFAULTS): string => {
  const k = String(key).replace(/([A-Z])/g, '_$1').toUpperCase()
  return env(`FIXTURE_${k}`) || FIXTURE_DEFAULTS[key]
}

/** 详情/活动/列表的固定路由与 ID；路径由 ID 推导，避免两处同时写错 */
export const FIXTURES = {
  get outcomeId() {
    return fixture('outcomeId')
  },
  get outcomeDetailPath() {
    return `/achievementfair/detail/${fixture('outcomeId')}`
  },
  get crossCityOutcomeId() {
    return fixture('crossCityOutcomeId')
  },
  get crossCityDetailPath() {
    return `/achievementfair/detail/${fixture('crossCityOutcomeId')}`
  },
  get activityId() {
    return fixture('activityId')
  },
  get activityDetailPath() {
    return `/promotionManage/detail?recordId=${fixture('activityId')}&fromManage=1`
  },
  get marketCardTitle() {
    return fixture('marketCardTitle')
  }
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
