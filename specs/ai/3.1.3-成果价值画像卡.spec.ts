import { test } from '../../src/fixtures/ui'
import { test as apiTest } from '../../src/fixtures/api'
import { probeAiApi, probeAiUi, probeMarketApi, probeMarketUi, probePromotionApi, probePromotionUi } from '../../src/capabilities'

/**
 * AI 助手｜3.1.3 成果价值画像卡
 *
 * 由 scripts/gen-specs.mjs 从 config/case-catalog.mjs 生成，**不要手改编号与标题**：
 * 要加/改用例请改清单，然后重新生成。尚未写语义断言的用例已接入 probe* 可执行基线，
 * 实现时把 probe* 换成真断言即可，编号与 @req 溯源不用动。
 */

test.describe('AI 助手｜3.1.3 成果价值画像卡 @181', () => {
  test('AI-036 价值画像卡调起与四部分 @P0 @ui', async ({ ui, page }) => {
    // @req REQ-313-01 REQ-313-02 REQ-313-03 REQ-313-04
    // 目的：价值画像卡需含成熟度、需求热度、竞争力、综合评分四部分
    await probeAiUi(ui, page)
  })

  apiTest('AI-037 技术成熟度等级与依据 @P1 @api', async ({ api }) => {
    // @req REQ-313-01
    // 目的：成熟度等级需结合类别、阶段、交付形态、专利软著给出依据
    await probeAiApi(api, '技术成熟度等级与依据。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-038 需求热度与市场竞争力 @P1 @api', async ({ api }) => {
    // @req REQ-313-02 REQ-313-03
    // 目的：需求热度给等级与商机/评分依据，竞争力给位阶与优劣势
    await probeAiApi(api, '需求热度与市场竞争力。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-039 四维加权综合评分 @P0 @api', async ({ api }) => {
    // @req REQ-313-04
    // 目的：综合评分为 0–100，分项分齐全且可复算
    await probeAiApi(api, '四维加权综合评分。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-040 权重调整重算 @P1 @api', async ({ api }) => {
    // @req REQ-313-05
    // 目的：权重调整后综合分自动重算，分项分不变
    await probeAiApi(api, '权重调整重算。请按需求给出结论、数据或可核对的依据。')
  })

  apiTest('AI-041 数据不足标注 @P1 @api', async ({ api }) => {
    // @req REQ-313-01
    // 目的：数据不足维度标注“数据不足”，不以 0 分或默认分冒充
    await probeAiApi(api, '数据不足标注。请按需求给出结论、数据或可核对的依据。')
  })

  test('AI-042 非画像问法不触发 @P1 @ui', async ({ ui, page }) => {
    // @req REQ-313-01
    // 目的：非画像问法不返回价值画像卡
    await probeAiUi(ui, page)
  })

})
