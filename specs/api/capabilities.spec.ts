import { test, expect } from '../../src/fixtures/api'
import { SAMPLES } from '../../src/fixtures/samples'
import { expectNonEmpty, expectPositive, sectionValue } from '../../src/capabilities'

/**
 * 13 个附加能力（V1.8.1 3.1.2 ~ 3.1.14）
 * 每个能力一条核心用例：命中能力码 + 返回结构化 block + 关键字段非空
 *
 * 样本名统一取自 samples.ts（支持 SAMPLE_MAIN 环境变量覆盖），
 * 不在本文件里重复写死中文标题。
 */

const OUTCOME = SAMPLES.main.name

const cases: Array<{
  id: string
  name: string
  code: string
  prompt: string
  mustHaveSections?: string[]
  priority: 'P0' | 'P1'
}> = [
  {
    id: 'CAP-01',
    name: '可信知识底座与置信度',
    code: 'TRUSTED_KNOWLEDGE',
    prompt: '查询平台最新系统公告并总结要点',
    priority: 'P0'
  },
  {
    id: 'CAP-02',
    name: '成果价值画像卡',
    code: 'OUTCOME_PORTRAIT',
    prompt: `给《${OUTCOME}》出一份价值画像（成熟度 / 需求热度 / 竞争力 / 综合评分）`,
    mustHaveSections: ['综合价值评分', '技术成熟度', '市场需求热度', '市场竞争力', '经济效益'],
    priority: 'P0'
  },
  {
    id: 'CAP-03',
    name: '经济效益自动测算',
    code: 'ECONOMIC_BENEFIT',
    prompt: `测算《${OUTCOME}》的ROI、投资回收期与节约成本（含节约人工、提效）`,
    priority: 'P0'
  },
  {
    id: 'CAP-04',
    name: '潜力挖掘与迭代建议',
    code: 'POTENTIAL_MINING',
    prompt: `《${OUTCOME}》还能拓展到哪些新场景 / 新行业，潜力评级如何、依据是什么`,
    priority: 'P1'
  },
  {
    id: 'CAP-05',
    name: '转化漏斗诊断与优化',
    code: 'FUNNEL_DIAGNOSIS',
    prompt: `诊断《${OUTCOME}》的转化漏斗，瓶颈在哪一阶段、如何优化`,
    priority: 'P0'
  },
  {
    id: 'CAP-06',
    name: '推广效果复盘',
    code: 'PROMOTION_REVIEW',
    prompt: '复盘本期推广活动各渠道的曝光、点击、对接与ROI',
    priority: 'P1'
  },
  {
    id: 'CAP-07',
    name: '口碑情感洞察',
    code: 'SENTIMENT_INSIGHT',
    prompt: `分析《${OUTCOME}》的好评 / 中评 / 差评占比与差评关键词`,
    priority: 'P1'
  },
  {
    id: 'CAP-08',
    name: '用户行为与留存经营',
    code: 'USER_RETENTION',
    prompt: '查看平台高价值用户画像与流失风险，给出留存建议',
    priority: 'P1'
  },
  {
    id: 'CAP-09',
    name: '行业市场简报',
    code: 'INDUSTRY_BRIEF',
    prompt: '出一份5G专网市场简报：技术趋势、需求热点、在库竞品、政策影响',
    priority: 'P1'
  },
  {
    id: 'CAP-10',
    name: '分析报告与历史工作台',
    code: 'REPORT_WORKBENCH',
    prompt: '把刚才的分析生成报告并导出（PDF / Excel / Word），可套用模板并追加备注',
    priority: 'P0'
  },
  {
    id: 'CAP-11',
    name: '对话式智能查重',
    code: 'CONVERSATIONAL_DUPLICATION',
    prompt: '把这份材料与在库成果做智能查重，给出相似度与相似片段报告。材料正文：5G专网智能运维平台，支持边缘计算与数字孪生可视化。',
    priority: 'P0'
  },
  {
    id: 'CAP-12',
    name: '查重历史与通过统计',
    code: 'DUPLICATION_STATS',
    prompt: '查询本人（超管 / 运营管理员可查全平台）查重记录与通过率统计',
    priority: 'P0'
  }
]

test.describe('AI 附加能力命中与结构 @api @181', () => {
  for (const c of cases) {
    test(`${c.id} ${c.name} @${c.priority}`, async ({ api }) => {
      const run = await api.run(c.prompt)
      const block = api.expectCapability(run, c.code)

      expect(block.data.capabilityName, '缺少 capabilityName').toBeTruthy()
      api.expectStructured(block)
      expectPositive(run.answer.length, 'answer 文本长度')

      // 「本节必有的分项」：缺一个报一个，失败信息直接指出是哪个 label 没渲染。
      for (const label of c.mustHaveSections || []) {
        expectNonEmpty(sectionValue(block, label), `sections「${label}」`)
      }
    })
  }
})
